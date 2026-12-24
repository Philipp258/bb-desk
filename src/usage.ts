// Which chats and jobs used how many tokens. Not from bb: it keeps only the last count per chat, and that restarts
// with every new session. Claude Code's
// own session files hold every model call with the tokens the API reported; bb records which session belongs to which
// chat. Nothing here is estimated; what can't be counted is said.
import { spawn } from "node:child_process";
import type { Store } from "./store.js";

const DAY = 86_400_000;
export type UsageRow = { key: string; kind: "chat" | "job" | "other"; chat: string | null; title: string; archived: boolean; runs: number; calls: number; fresh: number; reread: number; written: number; total: number };
export type UsageView = { since: number; rows: UsageRow[]; total: number; uncounted: number; unread: number; readAt: number | null; reading: boolean; leftBytes: number; error: string | null };

export class Usage {
  private running: Promise<void> | null = null;
  private error: string | null = null;
  constructor(private store: Store, private opts: () => { root: string; script: string }, private now: () => number = Date.now) {}
  private get db() {
    return this.store.db;
  }
  private meta(k: string): string | null {
    return (this.db.prepare(`SELECT value FROM chat_meta WHERE key = ?`).get(k) as { value: string } | undefined)?.value ?? null;
  }
  private setMeta(k: string, v: string) {
    this.db.prepare(`INSERT INTO chat_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(k, v);
  }
  /** Read what is new, in parts of 200 MB, until nothing is left (one reader at a time). */
  read(): Promise<void> {
    this.running ??= (async () => {
      try {
        for (;;) {
          const left = await this.part();
          this.setMeta("usage_left", String(left));
          if (!left) break;
        }
        this.setMeta("usage_at", String(this.now()));
        this.error = null;
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        throw e;
      }
    })().finally(() => (this.running = null));
    return this.running;
  }
  private async part(): Promise<number> {
    const { root, script } = this.opts();
    const offsets = Object.fromEntries((this.db.prepare(`SELECT path, bytes FROM usage_files`).all() as { path: string; bytes: number }[]).map((f) => [f.path, f.bytes]));
    const r = await run(script, JSON.stringify({ root, since: this.now() - 8 * DAY, offsets, maxBytes: 200 << 20 }));
    const add = this.db.prepare(`INSERT INTO usage_calls (id, session, at, fresh, reread, cached, written) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET fresh=excluded.fresh, reread=excluded.reread, cached=excluded.cached, written=excluded.written`);
    const file = this.db.prepare(`INSERT INTO usage_files (path, bytes) VALUES (?,?) ON CONFLICT(path) DO UPDATE SET bytes=excluded.bytes`);
    this.db.transaction(() => {
      for (const x of r.rows) add.run(...x);
      for (const [p, b] of Object.entries(r.offsets)) file.run(p, b);
      this.db.prepare(`DELETE FROM usage_calls WHERE at < ?`).run(this.now() - 9 * DAY);
    })();
    return r.leftBytes;
  }
  view(days: 0 | 7): UsageView {
    const d = new Date(this.now());
    const since = days === 0 ? new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() : this.now() - days * DAY;
    const rows = this.db
      .prepare(
        `SELECT CASE WHEN c.id IS NULL THEN 'other' WHEN c.job IS NOT NULL THEN 'job:' || c.job ELSE c.id END AS key, c.id AS chat, c.title, c.job, c.job_name, c.archived_at, COUNT(DISTINCT c.id) AS runs, COUNT(*) AS calls,
          SUM(u.fresh + u.cached) AS fresh, SUM(u.reread) AS reread, SUM(u.written) AS written, SUM(u.fresh + u.cached + u.reread + u.written) AS total, MAX(u.at)
         FROM usage_calls u LEFT JOIN chat_sessions s ON s.session = u.session LEFT JOIN chat_index c ON c.id = s.chat WHERE u.at >= ? GROUP BY 1 ORDER BY total DESC`,
      )
      .all(since) as { key: string; chat: string | null; title: string | null; job: string | null; job_name: string | null; archived_at: number | null; runs: number; calls: number; fresh: number; reread: number; written: number; total: number }[];
    // Worked in this time, but no session file of it here (another machine, another kind of agent).
    const uncounted = (this.db.prepare(`SELECT COUNT(*) AS n FROM chat_index c WHERE c.turn_at >= ? AND NOT EXISTS (SELECT 1 FROM chat_sessions s JOIN usage_calls u ON u.session = s.session WHERE s.chat = c.id)`).get(since) as { n: number }).n;
    const unread = (this.db.prepare(`SELECT COUNT(*) AS n FROM chat_index WHERE dirty = 1 AND scanned_at IS NULL AND updated_at >= ?`).get(since) as { n: number }).n;
    const at = this.meta("usage_at");
    return {
      since,
      rows: rows.map((r) => ({ key: r.key, kind: r.key === "other" ? "other" : r.job ? "job" : "chat", chat: r.chat, title: r.key === "other" ? "Not from a chat" : (r.job_name ?? r.title ?? "Chat"), archived: !!r.archived_at, runs: r.runs, calls: r.calls, fresh: r.fresh, reread: r.reread, written: r.written, total: r.total })),
      total: rows.reduce((s, r) => s + r.total, 0),
      uncounted, unread, readAt: at ? Number(at) : null, reading: !!this.running, leftBytes: Number(this.meta("usage_left") ?? 0), error: this.error,
    };
  }
}

type Part = { rows: [string, string, number, number, number, number, number][]; offsets: Record<string, number>; leftBytes: number };
function run(script: string, input: string): Promise<Part> {
  return new Promise((ok, no) => {
    const p = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    const t = setTimeout(() => (p.kill("SIGKILL"), no(new Error("reading Claude Code's session files took longer than 10 minutes"))), 600_000);
    p.stdout.on("data", (b: Buffer) => out.push(b));
    p.stderr.on("data", (b: Buffer) => (err += b.toString().slice(0, 2000)));
    p.stdin.on("error", () => undefined); // the exit below says why
    p.on("error", (e) => (clearTimeout(t), no(e)));
    p.on("close", (code) => {
      clearTimeout(t);
      if (code !== 0) return no(new Error(`reading Claude Code's session files failed (${code}): ${err.trim().slice(0, 600) || "no reason given"}`));
      try {
        ok(JSON.parse(Buffer.concat(out).toString("utf8")) as Part);
      } catch (e) {
        no(e instanceof Error ? e : new Error(String(e)));
      }
    });
    p.stdin.end(input);
  });
}
