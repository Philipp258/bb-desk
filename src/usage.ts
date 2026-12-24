// Where the tokens went: which chats, tasks and jobs used how much, of every provider Desk can read, and how full the
// providers say their limits are. Tokens are counted, never estimated: Claude Code and Grok Build keep files of every
// call with the numbers the provider reported; bb records which session belongs to which chat. (Not from bb's own token
// events: it keeps only the last count per chat, and that restarts with every session.) The share of a chat is weighed
// (src/usage-weight.ts). What can't be read is said on the page, never shown as zero.
import { spawn } from "node:child_process";
import type { Store } from "./store.js";
import { VERSION, weigh, type Call } from "./usage-weight.js";
import { NotAsked, SOURCES, type LimitRead, type ServiceView, type Source } from "./usage-sources.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Claude Code deletes its session files after about 30 days; Desk keeps the calls longer. */
const KEEP = 100 * DAY;
const FIRST = 32 * DAY;
/** Rows per list; the rest is given as one sum. */
const LIST = 60;

export const RANGES = ["window", "today", "7", "30"] as const;
export type Range = (typeof RANGES)[number];
export type Tokens = { calls: number; fresh: number; reread: number; written: number; total: number; weight: number };
export type UsageRow = Tokens & {
  key: string;
  kind: "chat" | "job" | "task" | "none" | "outside" | "chief";
  title: string;
  /** What to open: a chat or a task. */
  chat: string | null;
  task: string | null;
  runs: number;
  /** Of the weight: helpers a chat started inside its own session (Claude Code's agents). */
  helpers: number;
  models: { model: string; weight: number; total: number }[];
  /** In a task or a job: its chats, most first. */
  chats: { id: string; title: string; weight: number; total: number }[];
};
export type LimitView = { kind: string; label: string; used: number | null; resets: number | null; at: number; ended: boolean };
export type FullView = { kind: string; label: string; from: number; at: number; resets: number };
export type SourceView = { id: Source; name: string; limits: LimitView[]; limitError: string | null; limitNote: string | null; readError: string | null; readAt: number | null; /** Any call known. */ used: boolean };
export type UsageView = {
  now: number;
  sources: SourceView[];
  source: Source;
  range: Range;
  /** The whole range, and what the lists are about (the same, or a part the user tapped). */
  from: number; to: number;
  part: { from: number; to: number } | null;
  /** The first call Desk knows of; before it nothing is known. */
  known: number | null;
  buckets: { from: number; to: number; total: number; weight: number }[];
  full: FullView[];
  total: Tokens;
  helpers: number;
  tasks: UsageRow[]; chats: UsageRow[]; jobs: UsageRow[];
  /** What each list leaves out: its smallest rows, together. */
  more: Record<"tasks" | "chats" | "jobs", { rows: number; weight: number }>;
  /** Chats that worked in this time with no session file here; models without a known price. */
  uncounted: number; unpriced: { model: string; total: number }[];
  counting: boolean;
  services: ServiceView[];
};
const LABEL: Record<string, string> = { five_hour: "5 hours", seven_day: "Week", weekly: "Week", monthly: "Month", daily: "Day" };
export const limitLabel = (kind: string) => LABEL[kind] ?? kind.replace(/_/g, " ").replace(/^seven day (.*)$/, "Week, $1").replace(/^./, (c) => c.toUpperCase());
const WINDOW: Record<string, number> = { five_hour: 5 * HOUR, seven_day: 7 * DAY, weekly: 7 * DAY };

export type UsageOpts = { root: string; /** The folder may be missing: Claude Code isn't used here. */ optional?: boolean; script: string; readers: (seenAt: (s: Source) => number | null) => Partial<Record<Source, () => Promise<LimitRead>>>; services: () => Promise<ServiceView[]>; grokCalls: (since: number) => Promise<StoredCall[]> };
export type StoredCall = Call & { id: string; source: Source; session: string; at: number; helper: number; weight?: number | null; /** The folder it ran in. */ place?: string };

export class Usage {
  private running: Promise<void> | null = null;
  private errors = new Map<string, string>();
  /** Limits Desk was not allowed to ask for: said on the page, not an error. */
  private notes = new Map<Source, string>();
  private serviceViews: ServiceView[] = [];
  private servicesAt = 0;
  private triedAt = new Map<Source, number>();
  constructor(private store: Store, private opts: () => UsageOpts, private now: () => number = Date.now) {}
  private get db() {
    return this.store.db;
  }
  private meta(k: string): string | null {
    return (this.db.prepare(`SELECT value FROM chat_meta WHERE key = ?`).get(k) as { value: string } | undefined)?.value ?? null;
  }
  private setMeta(k: string, v: string) {
    this.db.prepare(`INSERT INTO chat_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(k, v);
  }

  // ---------------------------------------------------------------- reading
  /** Everything there is to read, each source on its own: one that fails never hides another. Resolves with what
   *  failed (key → reason). */
  read(): Promise<void> {
    this.running ??= (async () => {
      const step = async (key: string, f: () => Promise<void>) => {
        try {
          await f();
          this.errors.delete(key);
        } catch (e) {
          this.errors.set(key, e instanceof Error ? e.message : String(e));
        }
      };
      // The newest files first; a long first reading goes on after the limits, so those never wait for it.
      let more = false;
      await step("claude", async () => { more = await this.readClaude(); });
      await step("grok", async () => {
        const calls = await this.opts().grokCalls(this.now() - FIRST);
        this.add(calls);
        this.setMeta("usage_at:grok", String(this.now()));
      });
      const PACE: Record<Source, number> = { claude: 5 * 60_000, grok: 20 * 60_000 }; // the page asks for a reading each minute it is open
      const readers = this.opts().readers((s) => (this.db.prepare(`SELECT MAX(at) AS at FROM usage_log WHERE source = ?`).get(s) as { at: number | null }).at);
      for (const [s, f] of Object.entries(readers) as [Source, () => Promise<LimitRead>][]) {
        const last = (this.db.prepare(`SELECT MAX(at) AS at FROM usage_limits WHERE source = ?`).get(s) as { at: number | null }).at;
        const used = (this.db.prepare(`SELECT MAX(at) AS at FROM usage_log WHERE source = ?`).get(s) as { at: number | null }).at;
        // Asked only after work since the last answer: asking an idle Claude would itself start a new 5-hour window.
        if (used === null || (last !== null && used <= last)) {
          if (last !== null) this.errors.delete(`limit:${s}`);
          continue;
        }
        if (s === "claude" && last === null && this.now() - used > HOUR) continue; // opening Grok starts nothing
        if (this.now() - (this.triedAt.get(s) ?? last ?? 0) < PACE[s]) continue;
        this.triedAt.set(s, this.now());
        await step(`limit:${s}`, async () => {
          this.notes.delete(s);
          try {
            this.addLimits(s, await f());
          } catch (e) {
            if (!(e instanceof NotAsked)) throw e;
            this.notes.set(s, e.message);
          }
        });
      }
      if (this.now() - this.servicesAt > HOUR) {
        await step("services", async () => {
          this.serviceViews = await this.opts().services();
          this.servicesAt = this.now();
        });
      }
      await step("claude", async () => {
        while (more) more = await this.readClaude();
        if (this.errors.has("claude")) throw new Error(this.errors.get("claude"));
      });
      this.db.prepare(`DELETE FROM usage_log WHERE at < ?`).run(this.now() - KEEP);
    })().finally(() => (this.running = null));
    return this.running;
  }
  /** What couldn't be read last time, for Problems. */
  failed(): Map<string, string> {
    return new Map(this.errors);
  }
  addLimits(source: Source, r: LimitRead) {
    const add = this.db.prepare(`INSERT OR REPLACE INTO usage_limits (source, kind, at, used, resets) VALUES (?,?,?,?,?)`);
    this.db.transaction(() => {
      for (const w of r) add.run(source, w.kind, w.at, w.used, w.resets);
    })();
  }
  add(calls: StoredCall[]) {
    const add = this.db.prepare(
      `INSERT INTO usage_log (id, source, session, at, model, helper, fresh, reread, cached5m, cached1h, written, weight, place) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET fresh=excluded.fresh, reread=excluded.reread, cached5m=excluded.cached5m, cached1h=excluded.cached1h, written=excluded.written, weight=excluded.weight WHERE excluded.written >= usage_log.written`,
    );
    this.db.transaction(() => {
      for (const c of calls) add.run(c.id, c.source, c.session, c.at, c.model, c.helper, c.fresh, c.reread, c.cached5m, c.cached1h, c.written, c.weight === undefined ? weigh(c) : c.weight, c.place ?? null);
    })();
  }
  /** Claude Code's files, what is new in them, newest first, at most 200 MB at once. True: there is more. */
  private async readClaude(): Promise<boolean> {
    if (this.meta("usage_weights") !== String(VERSION)) {
      const all = this.db.prepare(`SELECT id, model, fresh, reread, cached5m, cached1h, written FROM usage_log WHERE source = 'claude'`).all() as (Call & { id: string })[];
      const set = this.db.prepare(`UPDATE usage_log SET weight = ? WHERE id = ?`);
      this.db.transaction(() => all.forEach((c) => set.run(weigh(c), c.id)))();
      this.setMeta("usage_weights", String(VERSION));
    }
    const { root, optional, script } = this.opts();
    const offsets = Object.fromEntries((this.db.prepare(`SELECT path, bytes FROM usage_read`).all() as { path: string; bytes: number }[]).map((f) => [f.path, f.bytes]));
    const r = await run(script, JSON.stringify({ root, optional: !!optional, since: this.now() - FIRST, offsets, maxBytes: 200 << 20 }));
    this.add(r.rows.map(([id, session, at, model, helper, fresh, reread, cached5m, cached1h, written, place]) => ({ id, source: "claude", session, at, model, helper, fresh, reread, cached5m, cached1h, written, place })));
    const file = this.db.prepare(`INSERT INTO usage_read (path, bytes) VALUES (?,?) ON CONFLICT(path) DO UPDATE SET bytes=excluded.bytes`);
    const full = this.db.prepare(`INSERT INTO usage_full (source, kind, resets, at) VALUES ('claude',?,?,?) ON CONFLICT(source, kind, resets) DO UPDATE SET at = MIN(at, excluded.at)`);
    this.db.transaction(() => {
      for (const [kind, resets, at] of r.full) full.run(kind, resets, at);
      for (const [p, b] of Object.entries(r.offsets)) file.run(p, b);
    })();
    this.setMeta("usage_left:claude", String(r.leftBytes));
    if (r.leftBytes) return true;
    this.setMeta("usage_at:claude", String(this.now()));
    return false;
  }

  // ---------------------------------------------------------------- the page
  view(q: { source?: Source; range: Range; part?: { from: number; to: number } | null }): UsageView {
    const now = this.now();
    const midnight = (daysAgo: number) => {
      const d = new Date(now);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysAgo).getTime();
    };
    const sources = SOURCES.map((s) => this.sourceView(s, now)).filter((s) => s.used || s.readError || s.limits.length);
    const source = sources.find((s) => s.id === q.source)?.id ?? sources[0]?.id ?? "claude";
    const range: Range = q.range === "window" && !SOURCES.find((s) => s.id === source)!.window ? "today" : q.range;

    let from = range === "today" ? midnight(0) : range === "7" ? midnight(6) : midnight(29);
    let to = now;
    if (range === "window") {
      const w = sources.find((s) => s.id === source)?.limits.find((l) => l.kind === "five_hour");
      // No window known to be running: the last five hours.
      from = w?.resets && !w.ended ? w.resets - 5 * HOUR : now - 5 * HOUR;
      to = w?.resets && !w.ended ? Math.min(now, w.resets) : now;
    }
    const step = range === "window" ? HOUR / 2 : range === "today" ? HOUR : 0;
    const buckets: UsageView["buckets"] = [];
    const end = range === "window" ? from + 5 * HOUR : range === "today" ? midnight(-1) : now;
    if (step) for (let t = from; t < end; t += step) buckets.push({ from: t, to: Math.min(t + step, end), total: 0, weight: 0 });
    else for (let i = range === "7" ? 6 : 29; i >= 0; i--) buckets.push({ from: midnight(i), to: midnight(i - 1), total: 0, weight: 0 });
    const per = this.db.prepare(`SELECT SUM(fresh + reread + cached5m + cached1h + written) AS total, SUM(COALESCE(weight, 0)) AS weight FROM usage_log WHERE source = ? AND at >= ? AND at < ?`);
    for (const b of buckets) {
      const r = per.get(source, b.from, b.to) as { total: number | null; weight: number | null };
      b.total = r.total ?? 0;
      b.weight = r.weight ?? 0;
    }

    const part = q.part && q.part.to > q.part.from ? q.part : null;
    const a = part?.from ?? from, z = part?.to ?? to + 1;
    const calls = this.db
      .prepare(
        `SELECT session, model, helper, MIN(place) AS place, COUNT(*) AS calls, SUM(fresh + cached5m + cached1h) AS fresh, SUM(reread) AS reread, SUM(written) AS written, SUM(COALESCE(weight, 0)) AS weight, SUM(weight IS NULL) AS unpriced
         FROM usage_log WHERE source = ? AND at >= ? AND at < ? GROUP BY session, model, helper`,
      )
      .all(source, a, z) as { session: string; model: string; helper: number; place: string | null; calls: number; fresh: number; reread: number; written: number; weight: number; unpriced: number }[];

    const chatOf = new Map((this.db.prepare(`SELECT session, chat FROM chat_sessions`).all() as { session: string; chat: string }[]).map((r) => [r.session, r.chat]));
    type Chat = { id: string; title: string | null; parent: string | null; job: string | null; job_name: string | null };
    const chats = new Map((this.db.prepare(`SELECT id, title, parent, job, job_name FROM chat_index`).all() as Chat[]).map((c) => [c.id, c]));
    const taskOf = new Map((this.db.prepare(`SELECT thread_id, task_id FROM chats WHERE how <> 'inherit'`).all() as { thread_id: string; task_id: string }[]).map((r) => [r.thread_id, r.task_id]));
    const jobTask = new Map((this.db.prepare(`SELECT automation_id, task_id FROM task_jobs`).all() as { automation_id: string; task_id: string }[]).map((r) => [r.automation_id, r.task_id]));
    const taskTitle = new Map((this.db.prepare(`SELECT id, title FROM tasks`).all() as { id: string; title: string }[]).map((r) => [r.id, r.title]));
    const chief = this.chief();
    /** The chat's task: its own link, its job's, else that of the nearest chat above it (never the chief's: whatever
     *  the chief is linked to when it starts a chat says nothing about that chat, so inherited links are left out). */
    const findTask = (id: string): string | null => {
      for (let c: Chat | undefined = chats.get(id), n = 0; c && c.id !== chief && n < 12; c = c.parent ? chats.get(c.parent) : undefined, n++) {
        const t = taskOf.get(c.id) ?? (c.job ? jobTask.get(c.job) : undefined);
        if (t) return t;
      }
      return null;
    };
    const lists = { tasks: new Map<string, Building>(), chats: new Map<string, Building>(), jobs: new Map<string, Building>() };
    const total: Tokens = { calls: 0, fresh: 0, reread: 0, written: 0, total: 0, weight: 0 };
    let helpers = 0;
    const unpriced = new Map<string, number>();
    for (const r of calls) {
      const tokens = r.fresh + r.reread + r.written;
      const add = (o: Tokens) => {
        o.calls += r.calls; o.fresh += r.fresh; o.reread += r.reread; o.written += r.written; o.total += tokens; o.weight += r.weight;
      };
      add(total);
      if (r.helper) helpers += r.weight;
      if (r.unpriced) unpriced.set(r.model, (unpriced.get(r.model) ?? 0) + tokens);
      const id = chatOf.get(r.session) ?? null;
      const c = id ? chats.get(id) : undefined;
      const put = (m: Map<string, Building>, key: string, head: Pick<UsageRow, "kind" | "title" | "chat" | "task">) => {
        const row = m.get(key) ?? { key, ...head, calls: 0, fresh: 0, reread: 0, written: 0, total: 0, weight: 0, helpers: 0, models: new Map(), chats: new Map() };
        m.set(key, row);
        add(row);
        if (r.helper) row.helpers += r.weight;
        const mm = row.models.get(r.model) ?? { weight: 0, total: 0 };
        mm.weight += r.weight; mm.total += tokens;
        row.models.set(r.model, mm);
        // Outside the chats there is no title: the folder says what it was (a script's own calls, a test).
        const which = id ?? placeName(r.place);
        const cc = row.chats.get(which) ?? { title: id ? (c?.title ?? "Chat") : which, weight: 0, total: 0 };
        cc.weight += r.weight; cc.total += tokens;
        row.chats.set(which, cc);
      };
      const outside = { kind: "outside" as const, title: "Outside your chats", chat: null, task: null };
      if (!id) {
        put(lists.tasks, "outside", outside);
        put(lists.chats, "outside", outside);
        continue;
      }
      if (c?.job) put(lists.jobs, `job:${c.job}`, { kind: "job", title: c.job_name ?? c.title ?? "A job", chat: null, task: findTask(id) });
      else put(lists.chats, id, { kind: id === chief ? "chief" : "chat", title: c?.title ?? "Chat", chat: id, task: findTask(id) });
      const t = id === chief ? null : findTask(id);
      if (id === chief) put(lists.tasks, id, { kind: "chief", title: c?.title ?? "Chat", chat: id, task: null });
      else if (t) put(lists.tasks, t, { kind: "task", title: taskTitle.get(t) ?? "A task", chat: null, task: t });
      else put(lists.tasks, "none", { kind: "none", title: "Chats without a task", chat: null, task: null });
    }
    const more = {} as UsageView["more"];
    const cut = (k: keyof UsageView["more"], rows: UsageRow[]) => {
      const left = rows.slice(LIST);
      more[k] = { rows: left.length, weight: left.reduce((n, r) => n + r.weight, 0) };
      return rows.slice(0, LIST);
    };
    const finish = (m: Map<string, Building>): UsageRow[] =>
      [...m.values()]
        .map((r) => ({
          ...r,
          runs: r.chats.size,
          models: [...r.models].map(([model, v]) => ({ model, ...v })).sort((x, y) => y.weight - x.weight || y.total - x.total),
          chats: r.kind === "chat" || r.kind === "chief" ? [] : [...r.chats].map(([id, v]) => ({ id, ...v })).sort((x, y) => y.weight - x.weight).slice(0, 12),
        }))
        .sort((x, y) => y.weight - x.weight || y.total - x.total);

    const shown = (this.db.prepare(`SELECT kind, resets, at FROM usage_full WHERE source = ? AND at >= ? AND at < ? ORDER BY at`).all(source, from, now + 1) as { kind: string; resets: number; at: number }[]);
    // A chat whose file was read and holds no call used nothing (refused while a limit was full); one without a file is unknown.
    let uncounted = 0;
    if (source === "claude") {
      const silent = this.db.prepare(`SELECT c.id, (SELECT group_concat(session) FROM chat_sessions s WHERE s.chat = c.id) AS sessions FROM chat_index c WHERE c.turn_at >= ? AND c.turn_at < ? AND NOT EXISTS (SELECT 1 FROM chat_sessions s JOIN usage_log u ON u.session = s.session WHERE s.chat = c.id)`).all(a, z) as { id: string; sessions: string | null }[];
      if (silent.length) {
        const read = new Set((this.db.prepare(`SELECT path FROM usage_read`).all() as { path: string }[]).map((f) => f.path.slice(f.path.lastIndexOf("/") + 1, -".jsonl".length)));
        uncounted = silent.filter((c) => !(c.sessions ?? "").split(",").some((x) => read.has(x))).length;
      }
    }
    return {
      now, sources, source, range, from, to, part,
      known: (this.db.prepare(`SELECT MIN(at) AS at FROM usage_log WHERE source = ?`).get(source) as { at: number | null }).at,
      buckets,
      full: shown.map((f) => ({ kind: f.kind, label: limitLabel(f.kind), from: f.resets - (WINDOW[f.kind] ?? 5 * HOUR), at: f.at, resets: f.resets })),
      total, helpers, tasks: cut("tasks", finish(lists.tasks)), chats: cut("chats", finish(lists.chats)), jobs: cut("jobs", finish(lists.jobs)), more,
      uncounted, unpriced: [...unpriced].map(([model, t]) => ({ model, total: t })),
      counting: source === "claude" && (Number(this.meta("usage_left:claude") ?? 0) > 0 || (!this.meta("usage_at:claude") && !this.errors.has("claude"))),
      services: this.serviceViews,
    };
  }
  /** Who the chief is: set by the server, so a row of its own stands for it. */
  chief: () => string | null = () => null;
  /** When the files were last read through, or null. */
  readAt(): number | null {
    const at = this.meta("usage_at:claude");
    return at ? Number(at) : null;
  }
  private sourceView(s: (typeof SOURCES)[number], now: number): SourceView {
    const used = !!this.db.prepare(`SELECT 1 FROM usage_log WHERE source = ? LIMIT 1`).get(s.id);
    const rows = this.db.prepare(`SELECT kind, at, used, resets FROM usage_limits l WHERE source = ? AND at = (SELECT MAX(at) FROM usage_limits WHERE source = l.source AND kind = l.kind)`).all(s.id) as { kind: string; at: number; used: number; resets: number | null }[];
    // A refused call is the provider's own word that the limit is used up, and newer than the last reading.
    for (const f of this.db.prepare(`SELECT kind, resets, at FROM usage_full WHERE source = ? AND resets > ?`).all(s.id, now) as { kind: string; resets: number; at: number }[]) {
      const r = rows.find((x) => x.kind === f.kind);
      if (!r) rows.push({ ...f, used: 1 });
      else if (f.at > r.at) Object.assign(r, { at: f.at, used: 1, resets: f.resets });
    }
    const order = ["five_hour", "daily", "seven_day", "weekly"];
    const rank = (k: string) => (order.indexOf(k) + 1 || 9);
    const at = this.meta(`usage_at:${s.id}`);
    return {
      id: s.id, name: s.name, used,
      limits: rows.sort((x, y) => rank(x.kind) - rank(y.kind)).map((r) => {
        const ended = r.resets !== null && r.resets <= now;
        return { kind: r.kind, label: limitLabel(r.kind), used: ended ? null : r.used, resets: r.resets, at: r.at, ended };
      }),
      limitError: this.errors.get(`limit:${s.id}`) ?? null,
      limitNote: this.notes.get(s.id) ?? (rows.length ? null : used ? "not read yet: Desk asks when the next chat works" : null),
      readError: this.errors.get(s.id) ?? null,
      readAt: at ? Number(at) : null,
    };
  }
}
/** A folder's own name; the many nameless temporary ones are one. */
export function placeName(p: string | null): string {
  const parts = (p ?? "").split("/").filter(Boolean);
  if (parts[0] === "tmp" && parts.length <= 2) return "temporary folders";
  return parts[parts.length - 1] ?? "unknown folder";
}
type Building = Omit<UsageRow, "runs" | "models" | "chats"> & { models: Map<string, { weight: number; total: number }>; chats: Map<string, { title: string; weight: number; total: number }> };

type Part = { rows: [string, string, number, string, number, number, number, number, number, number, string][]; full: [string, number, number][]; offsets: Record<string, number>; leftBytes: number };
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
