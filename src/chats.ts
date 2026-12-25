// What Desk knows about each chat: when the user last wrote in it (and what), when it last had something for them, which
// provider sessions it ran in. bb's thread list doesn't say who wrote, so Desk reads each chat's own events once
// (who sent each message is recorded there) and then only what is new. The Chat tab reads this table, never events.
import { createHash } from "node:crypto";
import type { Store } from "./store.js";
import { jobKey, jobName } from "./jobname.js";

const DAY = 86_400_000;
/** The three limits the user hasn't decided: changed in one place, Desk's settings in bb (server.ts). */
export type ChatRules = { recentDays: number; helperHours: number; quietDays: number };
export const CHAT_RULES: ChatRules = { recentDays: 3, helperHours: 12, quietDays: 30 };

export type BbThread = { id: string; title: string | null; titleFallback: string | null; parentThreadId: string | null; originPluginId: string | null; visibility: string; status: string; createdAt: number; updatedAt: number; archivedAt: number | null; deletedAt: number | null; hasPendingInteraction: boolean; queuedWork: string | null; background: number };
export type BbEvent = { seq: number; type: string; createdAt: number; data: Record<string, unknown> };
export type ChatsBb = {
  /** One page of bb's threads, archived or not. */
  list(archived: boolean, offset: number): Promise<BbThread[]>;
  byIds(ids: string[]): Promise<BbThread[]>;
  events(threadId: string, afterSeq: number): Promise<BbEvent[]>;
};
/** A message waiting in bb's queue. */
export type Queued = { id: string; threadId: string; sendAt: number | null; texts: string[] };
const hash = (s: string) => createHash("sha256").update(s.trim()).digest("hex");
export const PAGE = 200;
export const EVENT_PAGE = 100;

export type ChatRow = {
  id: string; title: string | null; parent: string | null; job: string | null; job_name: string | null; hidden: number;
  created_at: number; updated_at: number; archived_at: number | null; deleted_at: number | null;
  wrote_at: number | null; wrote_text: string | null; wrote_n: number; replied_at: number | null; turn_at: number | null;
  unclear_n: number; unclear_at: number | null; reader: number;
  seq: number; scanned_at: number | null; dirty: number; error: string | null;
};

// ------------------------------------------------------------------ who wrote a message
/** What the user's voice app adds: "[voice app: call]" or "[voice app: dictated]" in front, "[hands-free] [via link]" behind before. */
const VOICE_MARKS = /\[(?:request:[^\]]*|voice app:[^\]]*|hands-free|via link)\]/g;
/** Raised when `sender` changes: every chat read by an older reader is read again from its first message. */
export const READER = 2;
export type Sender = { who: "user" | "other" | "unclear"; text: string | null };
/**
 * Who sent this message? bb records the sender, but a message an agent schedules (`bb thread tell … --send-at`) or a
 * script sends outside a chat is recorded exactly like one the user types: "user", no sending chat. So three answers:
 * - other: bb names another sender (an agent, bb, a job), it is the brief a chat was started with, or a tap on a card.
 *   The first message of a chat the user started themselves in Desk is the user's (`own`), though bb records it like a brief.
 * - unclear: sent as "user", but the text opens like the notes scripts and agents leave, or another plugin sent it, or bb
 *   gave no sender at all. Never shown as the user's words, and never a reason to call the chat a helper the user didn't write in.
 * - the user: everything else sent as "user" by hand, and what the user types on a card or a task in Desk.
 */
export function sender(data: Record<string, unknown>, own = false): Sender {
  const is = (who: Sender["who"], text: string | null = null): Sender => ({ who, text });
  if (data.senderThreadId || (data.source === "spawn" && !own) || data.originPluginId === "automations") return is("other");
  if (data.initiator !== "user") return is(data.initiator ? "other" : "unclear");
  const input = Array.isArray(data.input) ? (data.input as { type?: string; text?: string }[]) : [];
  let t = input.map((i) => i.text ?? "").join(" ").trim();
  if (data.originPluginId === "desk") {
    const desk = /(?:^|\n---\n)\[Desk\] ([\s\S]*)$/.exec(t);
    if (desk) {
      if (desk.index === 0 || /^(Tapped on|Rows marked on|Dismissed|Sent from the page)/.test(desk[1]!)) return is("other");
      t = t.slice(0, desk.index);
    }
  } else if (data.originPluginId || /^(\[(?!request:|voice app:|hands-free\]|via link\])|Reminder \(self\)|Scheduled check by yourself|Continue \(self-queued\))/.test(t)) return is("unclear");
  t = t.replace(VOICE_MARKS, " ").replace(/@thread:thr_\w+(#msg=\d+)?/g, " ").replace(/\s+/g, " ").trim();
  if (!t && !input.some((i) => i.type && i.type !== "text")) return is("unclear");
  // "Yes", "continue": the user wrote, but it doesn't say what the chat is about, so the line keeps their last fuller words.
  return is("user", t.split(" ").length >= 4 ? t.slice(0, 240) : null);
}

export class Chats {
  private pumping: Promise<void> | null = null;
  constructor(private store: Store, private bb: ChatsBb, private changed: () => void, private rules: () => ChatRules, private now: () => number = Date.now) {}
  private get db() {
    return this.store.db;
  }
  row(id: string): ChatRow | undefined {
    return this.db.prepare(`SELECT * FROM chat_index WHERE id = ?`).get(id) as ChatRow | undefined;
  }

  // ---------------------------------------------------------------- keeping it current
  upsert(t: BbThread) {
    const job = t.originPluginId === "automations";
    const old = this.row(t.id);
    // Job runs are only read for the usage of the last days; what the user writes in one still makes it dirty later.
    const dirty = !old ? (job && t.createdAt < this.now() - 8 * DAY ? 0 : 1) : t.updatedAt > old.updated_at ? 1 : old.dirty;
    this.db
      .prepare(
        `INSERT INTO chat_index (id, title, parent, job, job_name, hidden, created_at, updated_at, archived_at, deleted_at, dirty, failed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, parent=excluded.parent, job=excluded.job, job_name=excluded.job_name, hidden=excluded.hidden, updated_at=excluded.updated_at, archived_at=excluded.archived_at, deleted_at=excluded.deleted_at, dirty=excluded.dirty, failed=excluded.failed`,
      )
      .run(t.id, t.title ?? t.titleFallback, t.parentThreadId, job ? jobKey(t) : null, job ? jobName(t) : null, t.visibility === "hidden" ? 1 : 0, t.createdAt, t.updatedAt, t.archivedAt, t.deletedAt, dirty, t.status === "error" ? 1 : 0);
  }
  touch(id: string) {
    this.db.prepare(`UPDATE chat_index SET dirty = 1 WHERE id = ?`).run(id);
  }
  /** Which waiting messages have a send time: once such a message arrives, bb records it like one the user typed just then. */
  noteScheduled(queue: Queued[]) {
    const put = this.db.prepare(`INSERT INTO scheduled_messages (id, chat, hash, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET hash = excluded.hash WHERE request IS NULL`);
    this.db.transaction(() => {
      for (const q of queue) if (q.sendAt !== null) q.texts.forEach((t, i) => t.trim() && put.run(`${q.id}/${i}`, q.threadId, hash(t), this.now()));
    })();
  }
  /** sender(), but a message that waited with a send time is unclear: an agent's reminder and the user's own look the same. */
  private from(chat: string, e: BbEvent): Sender {
    const own = e.data.source === "spawn" && this.store.isOwnChat(chat);
    const s = sender(e.data, own);
    if (own) return s;
    const request = typeof e.data.requestId === "string" ? e.data.requestId : null;
    if (s.who !== "user" || !request) return s;
    const parts = (Array.isArray(e.data.input) ? e.data.input : []) as { type?: string; text?: string }[];
    const known = () => this.db.prepare(`SELECT hash FROM scheduled_messages WHERE request = ?`).all(request) as { hash: string | null }[];
    let rows = known();
    if (!rows.length) {
      // One waiting message is one arrival: the same words typed by the user later stay theirs.
      const take = this.db.prepare(`UPDATE scheduled_messages SET request = ? WHERE id = (SELECT id FROM scheduled_messages WHERE chat = ? AND hash = ? AND request IS NULL AND seen_at <= ? ORDER BY seen_at LIMIT 1)`);
      for (const p of parts) if (p.text?.trim()) take.run(request, chat, hash(p.text), e.createdAt);
      rows = known();
    }
    if (!rows.length) return s;
    const rest = rows.some((r) => r.hash === null) ? [] : parts.filter((p) => !(p.text?.trim() && rows.some((r) => r.hash === hash(p.text!))));
    // Several waiting messages can arrive as one: what the user wrote among them stays their.
    return rest.some((p) => p.text?.trim() || (p.type && p.type !== "text")) ? sender({ ...e.data, input: rest }) : { who: "unclear", text: null };
  }
  /** Read what is new in one chat; everything again when an older reader read it (saved only once complete). */
  async scan(id: string): Promise<void> {
    const c = this.row(id);
    if (!c) return;
    const again = c.reader < READER;
    let { wrote_at, wrote_text, wrote_n, unclear_n, unclear_at, replied_at, turn_at, seq } = again ? { ...c, wrote_at: null, wrote_text: null, wrote_n: 0, unclear_n: 0, unclear_at: null, replied_at: null, turn_at: null, seq: 0 } : c;
    for (;;) {
      const from = seq;
      const page = await this.bb.events(id, from);
      const done = page.length < EVENT_PAGE;
      this.db.transaction(() => {
        for (const e of page) {
          seq = Math.max(seq, e.seq);
          if (e.type === "turn/completed") {
            turn_at = e.createdAt;
            // The end of the work the user set off with their last message: its answer to them.
            if (wrote_at && (!replied_at || replied_at < wrote_at)) replied_at = e.createdAt;
          } else if (e.type === "client/turn/requested") {
            const s = this.from(id, e);
            if (s.who === "user") {
              wrote_at = e.createdAt;
              wrote_n++;
              if (s.text) wrote_text = s.text;
            } else if (s.who === "unclear") {
              unclear_at = e.createdAt;
              unclear_n++;
            }
          } else if (e.type === "thread/identity" && typeof e.data.providerThreadId === "string")
            this.db.prepare(`INSERT INTO chat_sessions (session, chat) VALUES (?, ?) ON CONFLICT(session) DO NOTHING`).run(e.data.providerThreadId, id);
        }
        if (again && !done) return;
        this.db
          .prepare(`UPDATE chat_index SET wrote_at=?, wrote_text=?, wrote_n=?, unclear_n=?, unclear_at=?, replied_at=?, turn_at=?, seq=?, reader=?, scanned_at=?, dirty=?, error=NULL WHERE id=?`)
          .run(wrote_at, wrote_text, wrote_n, unclear_n, unclear_at, replied_at, turn_at, seq, READER, this.now(), done ? 0 : 1, id);
      })();
      if (done) break;
      if (seq <= from) throw new Error("bb gave the same messages again, so this chat isn't read to its end");
    }
    if (wrote_at !== c.wrote_at || replied_at !== c.replied_at) this.changed();
  }
  /** Read chats with something new, one after the other, newest first, for at most `ms`. */
  pump(ms = 45_000): Promise<void> {
    this.pumping ??= (async () => {
      const end = this.now() + ms;
      const failed = new Set<string>();
      while (this.now() < end) {
        const next = (this.db.prepare(`SELECT id FROM chat_index WHERE (dirty = 1 OR (reader < ? AND scanned_at IS NOT NULL)) AND deleted_at IS NULL ORDER BY dirty = 0, archived_at IS NOT NULL, updated_at DESC LIMIT 50`).all(READER) as { id: string }[]).find((r) => !failed.has(r.id));
        if (!next) break;
        try {
          await this.scan(next.id);
        } catch (e) {
          if (/Thread not found/i.test(String(e))) {
            // bb no longer has it (deleted): nothing to read, and it must not hold up the others.
            this.db.prepare(`UPDATE chat_index SET deleted_at = ?, error = NULL WHERE id = ?`).run(this.now(), next.id);
            continue;
          }
          failed.add(next.id);
          this.db.prepare(`UPDATE chat_index SET error = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), next.id);
          if (failed.size >= 5) break; // bb itself is struggling: the next minute tries again
        }
      }
    })().finally(() => (this.pumping = null));
    return this.pumping;
  }
  /** Which chats exist, from bb: the active ones always; the archived ones in full once, then what left the active list. */
  async syncList(checkGone: boolean): Promise<void> {
    const active: BbThread[] = [];
    for (let o = 0; ; o += PAGE) {
      const p = await this.bb.list(false, o);
      active.push(...p);
      if (p.length < PAGE) break;
    }
    this.db.transaction(() => active.forEach((t) => this.upsert(t)))();
    if (checkGone) {
      const seen = new Set(active.map((t) => t.id));
      const gone = (this.db.prepare(`SELECT id FROM chat_index WHERE archived_at IS NULL AND deleted_at IS NULL`).all() as { id: string }[]).map((r) => r.id).filter((id) => !seen.has(id));
      for (let i = 0; i < gone.length; i += PAGE) {
        const ids = gone.slice(i, i + PAGE);
        const found = await this.bb.byIds(ids);
        const has = new Set(found.map((t) => t.id));
        this.db.transaction(() => {
          found.forEach((t) => this.upsert(t));
          for (const id of ids) if (!has.has(id)) this.db.prepare(`UPDATE chat_index SET deleted_at = ? WHERE id = ?`).run(this.now(), id);
        })();
      }
    }
    if (!this.meta("archived_read")) {
      for (let o = Number(this.meta("archived_offset") ?? 0); ; o += PAGE) {
        const p = await this.bb.list(true, o);
        this.db.transaction(() => p.forEach((t) => this.upsert(t)))();
        this.setMeta("archived_offset", String(o));
        if (p.length < PAGE) break;
      }
      this.setMeta("archived_read", String(this.now()));
    }
  }
  meta(k: string): string | null {
    return (this.db.prepare(`SELECT value FROM chat_meta WHERE key = ?`).get(k) as { value: string } | undefined)?.value ?? null;
  }
  setMeta(k: string, v: string) {
    this.db.prepare(`INSERT INTO chat_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(k, v);
  }
  /** What is still missing from the index, so the app can say so instead of looking complete. */
  state() {
    const r = this.db.prepare(`SELECT COUNT(*) AS n, SUM(scanned_at IS NULL AND dirty = 1) AS unread, SUM(error IS NOT NULL) AS failed, MAX(error) AS error FROM chat_index WHERE deleted_at IS NULL`).get() as { n: number; unread: number | null; failed: number | null; error: string | null };
    return { known: r.n, unread: r.unread ?? 0, failed: r.failed ?? 0, error: r.error, listed: !!this.meta("archived_read") };
  }

  // ---------------------------------------------------------------- the Chat tab's list
  private static readonly BASE = `
    WITH made AS (SELECT by AS id, MAX(at) AS at, title FROM (
        SELECT created_by AS by, created_at AS at, title FROM cards WHERE source = 'agent' AND created_by LIKE 'thr_%'
        UNION ALL SELECT by, at, text AS title FROM results WHERE by LIKE 'thr_%') GROUP BY by),
      base AS (SELECT c.*, made.at AS made_at, made.title AS made_title, p.title AS parent_title,
        (SELECT t.title FROM chats l JOIN tasks t ON t.id = l.task_id WHERE l.thread_id = c.id LIMIT 1) AS task_title,
        MAX(COALESCE(c.wrote_at,0), COALESCE(c.replied_at,0), COALESCE(made.at,0)) AS recent_at
        FROM chat_index c LEFT JOIN made ON made.id = c.id LEFT JOIN chat_index p ON p.id = c.parent WHERE c.deleted_at IS NULL AND c.hidden = 0),
      listed AS (SELECT *, CASE WHEN recent_at > 0 THEN recent_at ELSE COALESCE(turn_at, created_at) END AS k FROM base)`;
  private view(r: Joined, chief: string): ChatView {
    const same = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
    // What it is about, only from something real: the newest of the user's own words and the last card or result it made;
    // else its task when that says more than the title; else nothing.
    const mine = r.wrote_text && r.wrote_at ? { kind: "you" as const, text: r.wrote_text, at: r.wrote_at } : null;
    const made = r.made_title && r.made_at ? { kind: "card" as const, text: r.made_title.replace(/\s+/g, " ").slice(0, 240), at: r.made_at } : null;
    const newest = mine && made ? (mine.at >= made.at ? mine : made) : (mine ?? made);
    const about = newest ? { kind: newest.kind, text: newest.text } : r.task_title && !same(r.task_title, r.title) ? { kind: "task" as const, text: r.task_title } : null;
    return { id: r.id, title: r.job_name ?? r.title ?? "Chat", at: r.k, about, parent: r.parent && r.parent !== chief && r.parent_title ? { id: r.parent, title: r.parent_title } : null, archived: !!r.archived_at, job: !!r.job };
  }
  list(chief: string, before?: { at: number; id: string }, limit = 40): ChatListView {
    const cut = this.now() - this.rules().recentDays * DAY;
    const all = (sql: string, ...a: unknown[]) => (this.db.prepare(`${Chats.BASE} SELECT * FROM listed WHERE ${sql}`).all(...a) as Joined[]).map((r) => this.view(r, chief));
    // Older: everything else, newest first. Archived helper chats the user never wrote in are left to the search.
    const older = all(`job IS NULL AND id != ? AND recent_at < ? AND (archived_at IS NULL OR recent_at > 0) AND (k < ? OR (k = ? AND id < ?)) ORDER BY k DESC, id DESC LIMIT ?`, chief, cut, before?.at ?? 9e15, before?.at ?? 9e15, before?.id ?? "", limit + 1);
    const more = older.length > limit;
    if (more) older.pop();
    if (before) return { chief: null, recent: [], older, more, state: this.state(), recentDays: this.rules().recentDays };
    return { chief: all(`id = ?`, chief)[0] ?? null, recent: all(`job IS NULL AND id != ? AND recent_at >= ? ORDER BY k DESC, id DESC`, chief, cut), older, more, state: this.state(), recentDays: this.rules().recentDays };
  }
  byIds(ids: string[], chief: string): ChatView[] {
    if (!ids.length) return [];
    return (this.db.prepare(`${Chats.BASE} SELECT * FROM listed WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as Joined[]).map((r) => this.view(r, chief));
  }
  /** The runs of the regular jobs in the last 7 days, newest first; most are archived soon after they finish. */
  runs(): JobRun[] {
    return this.db.prepare(`SELECT id, job, job_name AS name, created_at AS at, failed FROM chat_index WHERE job IS NOT NULL AND deleted_at IS NULL AND created_at > ? ORDER BY created_at DESC`).all(this.now() - 7 * DAY) as JobRun[];
  }
  /** Titles, the user's words, tasks and results; archived chats and job runs too. */
  search(q: string, chief: string): ChatView[] {
    const words = q.trim().split(/\s+/).slice(0, 8).map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
    const one = `(COALESCE(title,'') || ' ' || COALESCE(wrote_text,'') || ' ' || COALESCE(task_title,'') || ' ' || COALESCE(made_title,'')) LIKE ? ESCAPE '\\'`;
    // What the chat is itself about first: its own title, or being the one responsible for a task of that name. Finished helpers after the
    // others, job runs last; within each, newest first.
    const like = (x: string) => words.map(() => `COALESCE(${x},'') LIKE ? ESCAPE '\\'`).join(" AND ");
    return (
      this.db
        .prepare(
          `${Chats.BASE} SELECT *, (archived_at IS NOT NULL AND wrote_n = 0) AS helper_done,
             ((${like("title")}) OR EXISTS (SELECT 1 FROM tasks t WHERE t.responsible = listed.id AND ${like("t.title")})) AS itself
           FROM listed WHERE ${words.map(() => one).join(" AND ")} ORDER BY job IS NOT NULL, helper_done, itself DESC, k DESC LIMIT 60`,
        )
        .all(...words, ...words, ...words) as Joined[]
    ).map((r) => this.view(r, chief));
  }

  // ---------------------------------------------------------------- what the cleanup may archive
  /**
   * The chats bb has open now, each with "archive" or the reason to keep it. Read fresh from bb first; a chat that
   * couldn't be read is kept. The heartbeat still does the checks Desk can't (workspace in use, its never-archive list).
   */
  async old(chief: string, keep: string[]): Promise<{ rules: ChatRules; archive: OldChat[]; keep: OldChat[] }> {
    const live: BbThread[] = [];
    for (let o = 0; ; o += PAGE) {
      const p = await this.bb.list(false, o);
      live.push(...p);
      if (p.length < PAGE) break;
    }
    const unread = new Map<string, string>();
    for (const t of live) {
      this.upsert(t);
      try {
        await this.scan(t.id);
      } catch (e) {
        unread.set(t.id, e instanceof Error ? e.message : String(e));
      }
    }
    const { helperHours, quietDays } = this.rules();
    const now = this.now();
    const why = new Map<string, string | null>();
    // "unclear": nothing in it is surely the user's, but something may be, so it stays as long as one of their would.
    const kindOf = (r: ChatRow) => (r.wrote_n > 0 || (!r.parent && !r.job) ? "the user's" : r.unclear_n > 0 ? "unclear" : r.job ? "job" : "helper");
    const span = (ms: number) => (ms < 2 * DAY ? `${Math.floor(ms / 3600_000)} h` : `${Math.floor(ms / DAY)} d`);
    for (const t of live) {
      const r = this.row(t.id)!;
      const kind = kindOf(r);
      const last = Math.max(r.turn_at ?? 0, r.wrote_at ?? 0, r.unclear_at ?? 0, r.replied_at ?? 0, r.created_at);
      const reason = (): string | null => {
        if (t.id === chief) return "the chief";
        if (keep.includes(t.id)) return "open in Desk or the improvement chat";
        if (unread.has(t.id)) return `couldn't be read: ${unread.get(t.id)}`;
        if (!["idle", "error"].includes(t.status)) return `status ${t.status}`;
        if (t.hasPendingInteraction) return "asks something";
        if (t.queuedWork && t.queuedWork !== "none") return `has queued messages (${t.queuedWork})`;
        if (t.background) return `${t.background} thing${t.background === 1 ? "" : "s"} still running in the background`;
        const cards = this.db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE state IN ('open','sending') AND (created_by = ? OR responsible = ?)`).get(t.id, t.id) as { n: number };
        if (cards.n) return `${cards.n} open card${cards.n === 1 ? "" : "s"} of it`;
        const task = this.db.prepare(`SELECT title FROM tasks WHERE state = 'open' AND responsible = ? LIMIT 1`).get(t.id) as { title: string } | undefined;
        if (task) return `responsible for the open task “${task.title}”`;
        if (kind === "unclear" && now - last < quietDays * DAY) return `can't tell who sent ${r.unclear_n} of its messages (bb names no sender), so it stays like one the user wrote in; quiet for ${span(now - last)} of ${quietDays} d`;
        if (kind === "the user's" && now - last < quietDays * DAY) return `${r.wrote_n ? "the user wrote in it" : "no chat started it, so it counts as their"}; quiet for ${span(now - last)} of ${quietDays} d`;
        if (kind === "helper" && now - last < helperHours * 3600_000) return `finished ${span(now - last)} ago, kept ${helperHours} h`;
        return null;
      };
      why.set(t.id, reason());
    }
    // bb archives (or lets go of) the chats below an archived one, so a chat stays as long as one below it stays.
    for (const t of live) {
      if (why.get(t.id) === null) continue;
      const seen = new Set<string>([t.id]);
      for (let p = this.row(t.id)?.parent; p && !seen.has(p); p = this.row(p)?.parent) {
        seen.add(p);
        if (why.get(p) === null) why.set(p, `a chat below it stays (“${this.row(t.id)?.title ?? t.id}”)`);
      }
    }
    const item = (t: BbThread): OldChat => {
      const r = this.row(t.id)!;
      return { id: t.id, title: r.title ?? "", kind: kindOf(r), failed: t.status === "error", lastActive: new Date(Math.max(r.turn_at ?? 0, r.wrote_at ?? 0, r.created_at)).toISOString(), hisLastMessage: r.wrote_at ? new Date(r.wrote_at).toISOString() : null, ...(why.get(t.id) ? { why: why.get(t.id)! } : {}) };
    };
    return { rules: this.rules(), archive: live.filter((t) => why.get(t.id) === null).map(item), keep: live.filter((t) => why.get(t.id) !== null).map(item) };
  }
}
type Joined = ChatRow & { made_at: number | null; made_title: string | null; parent_title: string | null; task_title: string | null; recent_at: number; k: number };
/** `failed`: 1, 0, or null when bb was not asked since. */
export type JobRun = { id: string; job: string; name: string | null; at: number; failed: number | null };
export type OldChat = { id: string; title: string; kind: string; failed: boolean; lastActive: string; hisLastMessage: string | null; why?: string };
export type ChatView = { id: string; title: string; at: number; about: { kind: "you" | "card" | "task"; text: string } | null; parent: { id: string; title: string } | null; archived: boolean; job: boolean };
export type ChatListView = { chief: ChatView | null; recent: ChatView[]; older: ChatView[]; more: boolean; recentDays: number; state: ReturnType<Chats["state"]> };
