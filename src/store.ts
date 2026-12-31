// Desk's own data: topics, tasks (nesting), the chats linked to tasks, cards (with questions asked on them),
// results, a log of what happened, and problems (failures shown in the app). One SQLite database owned by the
// plugin. Chats themselves stay in bb; a chat is linked by its thread id (the task on the chat: `chats`, the
// responsible chat on the task: `tasks.responsible`). Pure logic: no bb calls here, so it is testable on its own.
import { ImageError, takeImages, type TakenImage } from "./images.js";
import type BetterSqlite3 from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { MAX_CLOSE_NOTE, MAX_TITLE, MAX_WHY, MAX_WRITTEN } from "./limits.js";

export type Db = BetterSqlite3.Database;
export type Migrate = (db: Db, statements: string[]) => void;

/** Append-only: never edit or reorder shipped statements (bb.storage.migrate uses the index as the id). */
export const MIGRATIONS: string[] = [
  `CREATE TABLE topics (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    topic_id TEXT REFERENCES topics(id),
    parent_id TEXT REFERENCES tasks(id),
    owner TEXT NOT NULL DEFAULT 'agent',
    priority TEXT NOT NULL DEFAULT 'soon',
    due TEXT,
    back_on TEXT,
    stands TEXT,
    stands_at INTEGER,
    stands_by TEXT,
    confirmed_at INTEGER,
    next_step TEXT,
    next_by TEXT,
    waiting_for TEXT,
    description TEXT,
    responsible TEXT,
    state TEXT NOT NULL DEFAULT 'open',
    closed_at INTEGER,
    closed_by TEXT,
    close_note TEXT,
    due_carded TEXT,
    back_carded TEXT,
    created_at INTEGER NOT NULL,
    created_by TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX tasks_parent ON tasks(parent_id)`,
  `CREATE INDEX tasks_topic ON tasks(topic_id)`,
  `CREATE TABLE chats (
    thread_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    how TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )`,
  `CREATE INDEX chats_task ON chats(task_id)`,
  `CREATE TABLE results (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    text TEXT NOT NULL,
    url TEXT,
    at INTEGER NOT NULL,
    by TEXT
  )`,
  `CREATE TABLE cards (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    title TEXT NOT NULL,
    body TEXT,
    options TEXT NOT NULL DEFAULT '[]',
    items TEXT NOT NULL DEFAULT '[]',
    page TEXT,
    responsible TEXT,
    source TEXT NOT NULL DEFAULT 'agent',
    created_at INTEGER NOT NULL,
    created_by TEXT,
    state TEXT NOT NULL DEFAULT 'open',
    sending_at INTEGER,
    answer TEXT,
    answer_kind TEXT,
    answered_at INTEGER,
    answer_to TEXT,
    answer_delivery TEXT,
    send_error TEXT,
    closed_note TEXT,
    job_run TEXT
  )`,
  `CREATE INDEX cards_task ON cards(task_id)`,
  `CREATE INDEX cards_state ON cards(state)`,
  `CREATE TABLE asks (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES cards(id),
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    thread_id TEXT,
    status TEXT NOT NULL,
    delivery TEXT,
    error TEXT,
    answer TEXT,
    answered_at INTEGER,
    seen_at INTEGER
  )`,
  `CREATE INDEX asks_card ON asks(card_id)`,
  `CREATE TABLE page_state (
    card_id TEXT PRIMARY KEY REFERENCES cards(id),
    sent TEXT NOT NULL DEFAULT '[]',
    saved TEXT
  )`,
  `CREATE TABLE task_jobs (
    automation_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id)
  )`,
  `CREATE TABLE job_runs (
    run_id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL,
    status TEXT NOT NULL,
    card_id TEXT,
    at INTEGER NOT NULL
  )`,
  `CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    task_id TEXT,
    card_id TEXT,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    by TEXT
  )`,
  `CREATE INDEX events_task ON events(task_id, at)`,
  `CREATE TABLE problems (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    what TEXT NOT NULL,
    detail TEXT,
    resolved_at INTEGER
  )`,
  `ALTER TABLE cards ADD COLUMN draft TEXT`,
  `ALTER TABLE cards ADD COLUMN ref TEXT`,
  `CREATE INDEX cards_ref ON cards(ref)`,
  `ALTER TABLE cards ADD COLUMN closed_at INTEGER`,
  `ALTER TABLE cards ADD COLUMN arrived_at INTEGER`,
  // One answer per card: each send is an attempt; an answer bb didn't confirm is "unsure" until the user says.
  `ALTER TABLE cards ADD COLUMN attempt TEXT`,
  `ALTER TABLE cards ADD COLUMN pending_answer TEXT`,
  `ALTER TABLE cards ADD COLUMN pending_kind TEXT`,
  `ALTER TABLE cards ADD COLUMN pending_to TEXT`,
  `ALTER TABLE cards ADD COLUMN unsure_at INTEGER`,
  // A message to a chat about an answer Desk handled itself, still to be delivered (retried every minute).
  `ALTER TABLE cards ADD COLUMN notify_to TEXT`,
  `ALTER TABLE cards ADD COLUMN notify_text TEXT`,
  // Asks: when the send began, to recover one that never finished.
  `ALTER TABLE asks ADD COLUMN sending_at INTEGER`,
  // The user's taps carry a request id from the page, so a retry after a lost reply never sends twice.
  `CREATE TABLE requests (id TEXT PRIMARY KEY, method TEXT NOT NULL, ref TEXT, state TEXT NOT NULL, result TEXT, error TEXT, at INTEGER NOT NULL, done_at INTEGER)`,
  // The card's face as HTML its agent wrote (drawn in a sandbox with Desk's parts), next to or instead of the body.
  `ALTER TABLE cards ADD COLUMN html TEXT`,
  // What the card is about and why it is in front of the user now: the first thing on the card.
  `ALTER TABLE cards ADD COLUMN context TEXT`,
  // Self-improvement: findings a job collects, cases made from them with them, and a changelog
  // of what was applied. Nothing in these tables changes anything by itself.
  `CREATE TABLE findings (
    id TEXT PRIMARY KEY,
    mark TEXT NOT NULL,
    title TEXT NOT NULL,
    what TEXT,
    level TEXT,
    place TEXT,
    happened_at INTEGER,
    link TEXT,
    ref TEXT,
    card_id TEXT,
    found_at INTEGER NOT NULL,
    found_by TEXT
  )`,
  `CREATE UNIQUE INDEX findings_ref ON findings(ref)`,
  `CREATE TABLE cases (
    id TEXT PRIMARY KEY,
    mark TEXT NOT NULL,
    title TEXT NOT NULL,
    situation TEXT,
    expected TEXT,
    level TEXT,
    findings TEXT NOT NULL DEFAULT '[]',
    confirmed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    created_by TEXT
  )`,
  `CREATE TABLE changelog (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    part TEXT NOT NULL,
    before TEXT,
    after TEXT,
    why TEXT,
    chat TEXT,
    findings TEXT NOT NULL DEFAULT '[]',
    cases TEXT NOT NULL DEFAULT '[]',
    at INTEGER NOT NULL,
    by TEXT
  )`,
  `CREATE TABLE improve_settings (key TEXT PRIMARY KEY, value TEXT)`,
  // A finding's insight.
  `ALTER TABLE findings ADD COLUMN how TEXT`,
  `ALTER TABLE findings ADD COLUMN why_responsible TEXT`,
  `ALTER TABLE findings ADD COLUMN proposed TEXT`,
  `ALTER TABLE findings ADD COLUMN unknown TEXT`,
  // What Desk reads from bb about each chat (src/chats.ts) and from Claude Code about tokens (src/usage.ts).
  `CREATE TABLE chat_index (
    id TEXT PRIMARY KEY,
    title TEXT,
    parent TEXT,
    job TEXT,
    job_name TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    archived_at INTEGER,
    deleted_at INTEGER,
    wrote_at INTEGER,
    wrote_text TEXT,
    wrote_n INTEGER NOT NULL DEFAULT 0,
    replied_at INTEGER,
    turn_at INTEGER,
    seq INTEGER NOT NULL DEFAULT 0,
    scanned_at INTEGER,
    dirty INTEGER NOT NULL DEFAULT 1,
    error TEXT
  )`,
  `CREATE TABLE chat_sessions (session TEXT PRIMARY KEY, chat TEXT NOT NULL)`,
  `CREATE TABLE chat_meta (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE INDEX chat_sessions_chat ON chat_sessions(chat)`,
  `CREATE INDEX cards_created_by ON cards(created_by, created_at)`,
  `CREATE TABLE usage_calls (id TEXT PRIMARY KEY, session TEXT NOT NULL, at INTEGER NOT NULL, fresh INTEGER NOT NULL, reread INTEGER NOT NULL, cached INTEGER NOT NULL, written INTEGER NOT NULL)`,
  `CREATE INDEX usage_calls_at ON usage_calls(at)`,
  `CREATE INDEX usage_calls_session ON usage_calls(session)`,
  `CREATE TABLE usage_files (path TEXT PRIMARY KEY, bytes INTEGER NOT NULL)`,
  // Messages whose sender can't be told, and which version of the reader (src/chats.ts READER) read the chat.
  `ALTER TABLE chat_index ADD COLUMN unclear_n INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE chat_index ADD COLUMN unclear_at INTEGER`,
  `ALTER TABLE chat_index ADD COLUMN reader INTEGER NOT NULL DEFAULT 1`,
  // What the page behind a card holds, in a few words: the button says it instead of a bare "Open".
  `ALTER TABLE cards ADD COLUMN page_label TEXT`,
  // Did the chat end in an error, as bb said last (null: not seen since this column exists)? For the runs of the jobs.
  `ALTER TABLE chat_index ADD COLUMN failed INTEGER`,
  // Technical events the voice app sends (src/voice.ts), its devices, and which problems an agent was told about.
  `CREATE TABLE voice_devices (id TEXT PRIMARY KEY, label TEXT NOT NULL, platform TEXT NOT NULL, os TEXT, app TEXT, heard_at INTEGER NOT NULL)`,
  `CREATE TABLE voice_lost (device TEXT NOT NULL, at INTEGER NOT NULL, dropped INTEGER NOT NULL, refused INTEGER NOT NULL)`,
  `CREATE TABLE voice_events (n INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, net TEXT, what TEXT, model TEXT, result TEXT, ms INTEGER, data TEXT NOT NULL, UNIQUE(device, id))`,
  `CREATE INDEX voice_events_at ON voice_events(at)`,
  `CREATE INDEX voice_events_kind ON voice_events(kind, at)`,
  `CREATE TABLE voice_told (id TEXT PRIMARY KEY, same TEXT NOT NULL, told_at INTEGER NOT NULL)`,
  // The chief's turns that took a message from the voice app: when it came, the pause before it, when the turn ended.
  `CREATE TABLE voice_turns (n INTEGER PRIMARY KEY AUTOINCREMENT, client TEXT NOT NULL UNIQUE, request TEXT, at INTEGER NOT NULL, in_call INTEGER NOT NULL, gap INTEGER, turn TEXT, ms INTEGER, status TEXT)`,
  `CREATE INDEX voice_turns_at ON voice_turns(at)`,
  `CREATE INDEX voice_turns_turn ON voice_turns(turn)`,
  // The user's verdict on a case (null: not decided), with their words as the user wrote them; told: the chat that got it (undo tells
  // the same one). The reader's parts of a case as fields of their own; older cases keep them inside their situation.
  `ALTER TABLE cases ADD COLUMN verdict TEXT`,
  `ALTER TABLE cases ADD COLUMN verdict_words TEXT`,
  `ALTER TABLE cases ADD COLUMN verdict_at INTEGER`,
  `ALTER TABLE cases ADD COLUMN verdict_told TEXT`,
  `UPDATE cases SET verdict = 'right', verdict_at = created_at WHERE confirmed = 1`,
  `ALTER TABLE cases ADD COLUMN fact TEXT`,
  `ALTER TABLE cases ADD COLUMN happened TEXT`,
  `ALTER TABLE cases ADD COLUMN other TEXT`,
  `ALTER TABLE cases ADD COLUMN moment TEXT`,
  `ALTER TABLE cases ADD COLUMN replaces TEXT`,
  // Lines on a card that only state facts (no buttons); items stay the rows the user decides one by one.
  `ALTER TABLE cards ADD COLUMN facts TEXT NOT NULL DEFAULT '[]'`,
  // Messages bb records like the user's own though they waited with a send time (src/chats.ts noteScheduled): seen in bb's
  // queue, by a hash of the text; request: the message it became. A row without a hash is a correction by hand.
  `CREATE TABLE scheduled_messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, hash TEXT, seen_at INTEGER NOT NULL, request TEXT)`,
  `CREATE INDEX scheduled_messages_chat ON scheduled_messages(chat, hash)`,
  // A card drawn as a whole screen by its agent, its own priority
  // when it differs from its task's, what the user filled in on it, and the pictures of a card's screen and page.
  `ALTER TABLE cards ADD COLUMN screen TEXT`,
  `ALTER TABLE cards ADD COLUMN priority TEXT`,
  `ALTER TABLE page_state ADD COLUMN screen_saved TEXT`,
  `CREATE TABLE card_images (card_id TEXT NOT NULL, key TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (card_id, key))`,
  // "For later": since when the card is in that list instead of the inbox, who put it there, and
  // what the user had typed or marked on it by then (it can lie there for days, longer than an open page lives).
  `ALTER TABLE cards ADD COLUMN later_at INTEGER`,
  `ALTER TABLE cards ADD COLUMN later_by TEXT`,
  `ALTER TABLE cards ADD COLUMN kept TEXT`,
  // The person using Desk is recorded as "user"; the first version wrote "him".
  `UPDATE tasks SET stands_by = 'user' WHERE stands_by = 'him'`,
  `UPDATE tasks SET next_by = 'user' WHERE next_by = 'him'`,
  `UPDATE tasks SET closed_by = 'user' WHERE closed_by = 'him'`,
  `UPDATE tasks SET created_by = 'user' WHERE created_by = 'him'`,
  `UPDATE results SET by = 'user' WHERE by = 'him'`,
  `UPDATE cards SET created_by = 'user' WHERE created_by = 'him'`,
  `UPDATE cards SET later_by = 'user' WHERE later_by = 'him'`,
  `UPDATE events SET by = 'user' WHERE by = 'him'`,
  `UPDATE findings SET found_by = 'user' WHERE found_by = 'him'`,
  `UPDATE cases SET created_by = 'user' WHERE created_by = 'him'`,
  `UPDATE changelog SET by = 'user' WHERE by = 'him'`,
  // The usage page: every model call for 100 days (Claude Code deletes its own files after about 30), what the
  // providers themselves say about their limits, and when a limit was used up. usage_calls and usage_files above are
  // what the version before used; they stay for a way back and are no longer written.
  `CREATE TABLE usage_log (id TEXT PRIMARY KEY, source TEXT NOT NULL, session TEXT NOT NULL, at INTEGER NOT NULL, model TEXT NOT NULL, helper INTEGER NOT NULL, fresh INTEGER NOT NULL, reread INTEGER NOT NULL, cached5m INTEGER NOT NULL, cached1h INTEGER NOT NULL, written INTEGER NOT NULL, weight REAL, place TEXT) WITHOUT ROWID`,
  `CREATE INDEX usage_log_at ON usage_log(source, at)`,
  `CREATE TABLE usage_read (path TEXT PRIMARY KEY, bytes INTEGER NOT NULL)`,
  `CREATE TABLE usage_full (source TEXT NOT NULL, kind TEXT NOT NULL, resets INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (source, kind, resets))`,
  `CREATE TABLE usage_limits (source TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, used REAL NOT NULL, resets INTEGER, PRIMARY KEY (source, kind, at))`,
  `CREATE INDEX usage_log_session ON usage_log(session)`,
  // Chats the user started themselves with + in the Chat tab: their first message is the user's, and they take no task from above.
  `CREATE TABLE own_chats (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
  // How cases are sorted for the user, in one or more ways at once: each way is a set of
  // areas, and a case lies in at most one area per way. An area without cases shows what nothing covers yet. Desk brings none of its own.
  `CREATE TABLE case_areas (id TEXT PRIMARY KEY, way TEXT NOT NULL, name TEXT NOT NULL, about TEXT, n INTEGER NOT NULL)`,
  `CREATE TABLE case_sorted (case_id TEXT NOT NULL, area_id TEXT NOT NULL, PRIMARY KEY (case_id, area_id))`,
  // What a case tests in one line, and the moment in short, told to the user. The case itself stays as it was.
  `ALTER TABLE cases ADD COLUMN tests TEXT`,
  `ALTER TABLE cases ADD COLUMN short TEXT`,
  `ALTER TABLE cases ADD COLUMN name TEXT`,
  // Eval runs (src/runs.ts): cases played by one or more sides, with a verdict per try. meta: sides, cases and texts as JSON.
  `CREATE TABLE eval_runs (id TEXT PRIMARY KEY, ref TEXT UNIQUE, title TEXT NOT NULL, at INTEGER NOT NULL, updated_at INTEGER NOT NULL, status TEXT NOT NULL, error TEXT, meta TEXT NOT NULL, by TEXT)`,
  `CREATE TABLE eval_results (run_id TEXT NOT NULL REFERENCES eval_runs(id), moment TEXT NOT NULL, side TEXT NOT NULL, n INTEGER NOT NULL, verdict TEXT NOT NULL, did TEXT, why TEXT, PRIMARY KEY (run_id, n))`,
  // A case's two short titles: what happened, and the general cause. The cause was called name for a few minutes.
  `ALTER TABLE cases RENAME COLUMN name TO cause`,
  `ALTER TABLE cases ADD COLUMN what TEXT`,
  // Taken out of the user's list, with why; nothing of it is deleted, so it can come back.
  `ALTER TABLE cases ADD COLUMN out_at INTEGER`,
  `ALTER TABLE cases ADD COLUMN out_why TEXT`,
  // Why a message the user wrote on a card has no reply although it should (see Stuck), and the message whose words
  // settled a card (`bb desk card done`).
  `ALTER TABLE asks ADD COLUMN stuck TEXT`,
  `ALTER TABLE cards ADD COLUMN settled_by TEXT`,
  // Where an open card stands among all open ones (1 = first): by priority, due date and age when it is new, then where
  // the chief or the user put it. place_from: where the user took it from. place_told: when the chief heard of it.
  `ALTER TABLE cards ADD COLUMN place INTEGER`,
  `ALTER TABLE cards ADD COLUMN place_by TEXT`,
  `ALTER TABLE cards ADD COLUMN place_why TEXT`,
  `ALTER TABLE cards ADD COLUMN place_at INTEGER`,
  `ALTER TABLE cards ADD COLUMN place_from INTEGER`,
  `ALTER TABLE cards ADD COLUMN place_told INTEGER`,
  // The part of a reply that came with `bb desk card reply`: it isn't in the chat.
  `ALTER TABLE asks ADD COLUMN added TEXT`,
];

/** A plain migrator with bb.storage.migrate's semantics, for tests and tools that open the db directly. */
export const sqliteMigrate: Migrate = (db, statements) => {
  db.exec(`CREATE TABLE IF NOT EXISTS _desk_migrations (id INTEGER PRIMARY KEY)`);
  const done = new Set((db.prepare(`SELECT id FROM _desk_migrations`).all() as { id: number }[]).map((r) => r.id));
  db.transaction(() => {
    statements.forEach((s, i) => {
      if (done.has(i)) return;
      db.exec(s);
      db.prepare(`INSERT INTO _desk_migrations (id) VALUES (?)`).run(i);
    });
  })();
};

// ------------------------------------------------------------------ values
export const PRIORITIES = ["now", "soon", "later"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const OWNERS = ["you", "agent"] as const;
export type Owner = (typeof OWNERS)[number];
export const MAX_OPTIONS = 8;
/** The card's context: a sentence or two, not a second body. */
export const MAX_CONTEXT = 400;
export const MAX_ITEMS = 30;
export const MAX_PAGE_LABEL = 60;
/** An HTML file as an agent hands it over, pictures inside. */
export const MAX_RAW_BYTES = 60 * 1024 * 1024;
/** The HTML of a page behind a card, without its pictures (those are kept beside it, src/images.ts). */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
/** A card's own screen, without its pictures: it travels with the inbox. */
export const MAX_SCREEN_BYTES = 300 * 1024;
/** A card's HTML face: photos go in by address, so a face is small; it travels with the inbox. */
export const MAX_FACE_BYTES = 60 * 1024;
export { MAX_TITLE };
export const MAX_TEXT = 20_000;

/** A wrong value from an agent or the app: refused with the reason, nothing written. */
export interface RequestRow {
  id: string;
  method: string;
  ref: string | null;
  state: "running" | "done" | "failed";
  result: string | null;
  error: string | null;
  at: number;
  done_at: number | null;
}

export class Invalid extends Error {}
/** Something asked for doesn't exist. */
export class NotFound extends Error {}
/** The thing is no longer in a state where this can happen (e.g. a card already answered). */
export class Conflict extends Error {}

function pictures(html: string, dir?: string | null) {
  try {
    return takeImages(html, { dir: dir ?? null, strict: true });
  } catch (e) {
    throw e instanceof ImageError ? new Invalid(e.message) : e;
  }
}
function screenHtml(html: string, dir?: string | null) {
  if (html.includes("\u0000")) throw new Invalid("The card's screen contains binary data (NUL bytes); it has to be HTML text.");
  const t = pictures(html, dir);
  const bytes = Buffer.byteLength(t.html, "utf8");
  if (bytes > MAX_SCREEN_BYTES) throw new Invalid(`The card's screen is ${Math.ceil(bytes / 1024)} KB without its pictures; at most ${MAX_SCREEN_BYTES / 1024} KB (more goes on the page behind it, --page-file).`);
  return t;
}
function priorityOf(v: string): Priority {
  if (!(PRIORITIES as readonly string[]).includes(v)) throw new Invalid(`A priority is ${PRIORITIES.join(", ")} (got "${v}").`);
  return v as Priority;
}

const DUE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/;
/** "YYYY-MM-DD" or "YYYY-MM-DD HH:MM" (the user's local time), a real date; returns the normal form. */
export function parseDue(v: string, what = "--due"): string {
  const s = v.trim();
  const m = DUE_RE.exec(s);
  const bad = () => new Invalid(`${what} must be a real date, YYYY-MM-DD or "YYYY-MM-DD HH:MM" (got "${v}").`);
  if (!m) throw bad();
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 0 : Number(m[4]), m[5] === undefined ? 0 : Number(m[5])];
  const dt = new Date(y, mo - 1, d, h, mi);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d || h > 23 || mi > 59) throw bad();
  return m[4] === undefined ? s.slice(0, 10) : `${s.slice(0, 10)} ${m[4]}:${m[5]}`;
}
export function parseDay(v: string, what: string): string {
  const s = parseDue(v, what);
  if (s.length !== 10) throw new Invalid(`${what} takes a day only, YYYY-MM-DD (got "${v}").`);
  return s;
}
/** A moment from "YYYY-MM-DD", "YYYY-MM-DD HH:MM" (local) or an ISO time with zone; not in the future. */
export function parseMoment(v: string, what: string, now: number): number {
  const s = v.trim();
  let t: number;
  if (DUE_RE.test(s)) t = dueMoment(parseDue(s, what));
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) t = Date.parse(s);
  else throw new Invalid(`${what} must be YYYY-MM-DD, "YYYY-MM-DD HH:MM" or an ISO time like 2026-12-15T18:04:00Z (got "${v}").`);
  if (Number.isNaN(t)) throw new Invalid(`${what} isn't a real time (got "${v}").`);
  if (t > now + 5 * 60_000) throw new Invalid(`${what} is in the future (${v}); it says when the thing arrived.`);
  return t;
}
/** The moment a due value is reached: its time, or the start of its day. */
export const dueMoment = (due: string) => new Date(due.length > 10 ? due.replace(" ", "T") : `${due}T00:00:00`).getTime();

export const newId = (prefix: string) => `${prefix}_${randomBytes(6).toString("base64url").replace(/[-_]/g, "x").toLowerCase().slice(0, 8)}`;
const isThread = (v: string) => /^thr_[A-Za-z0-9]+$/.test(v);

function oneOf<T extends string>(v: string, allowed: readonly T[], what: string): T {
  const s = v.trim().toLowerCase();
  if (!(allowed as readonly string[]).includes(s)) throw new Invalid(`${what} must be one of ${allowed.join(", ")} (got "${v}").`);
  return s as T;
}
export function text(v: string | undefined | null, what: string, max = MAX_TEXT): string | null {
  if (v === undefined || v === null) return null;
  const s = v.replace(/\u0000/g, "").trim();
  if (!s) return null;
  if (s.length > max) throw new Invalid(`${what} is too long (${s.length} characters, at most ${max}).`);
  return s;
}
function thread(v: string, what: string): string {
  const s = v.trim();
  if (!isThread(s)) throw new Invalid(`${what} must be a chat id (thr_…), got "${v}".`);
  return s;
}

// ------------------------------------------------------------------ rows
export type TopicRow = { id: string; name: string; created_at: number };
export type TaskRow = {
  id: string;
  title: string;
  topic_id: string | null;
  parent_id: string | null;
  owner: Owner;
  priority: Priority;
  due: string | null;
  back_on: string | null;
  stands: string | null;
  stands_at: number | null;
  stands_by: string | null;
  confirmed_at: number | null;
  next_step: string | null;
  next_by: Owner | null;
  waiting_for: string | null;
  description: string | null;
  responsible: string | null;
  state: "open" | "done";
  closed_at: number | null;
  closed_by: string | null;
  close_note: string | null;
  due_carded: string | null;
  back_carded: string | null;
  created_at: number;
  created_by: string | null;
  updated_at: number;
};
export type CardItem = { label: string; detail?: string };
export type ItemAnswer = { label: string; answer: "yes" | "no" };
export type CardRow = {
  id: string;
  task_id: string;
  title: string;
  context: string | null;
  body: string | null;
  options: string;
  items: string;
  facts: string;
  page: string | null;
  page_label: string | null;
  html: string | null;
  /** The whole card as HTML from its agent (header and footer stay Desk's). */
  screen: string | null;
  /** This card's own priority; null: its task's. */
  priority: Priority | null;
  draft: string | null;
  ref: string | null;
  closed_at: number | null;
  /** When the thing itself arrived (a seller's reply, a find), if earlier than the card: shown as its age, used for order. */
  arrived_at: number | null;
  responsible: string | null;
  source: "agent" | "due" | "back" | "job" | "system";
  created_at: number;
  created_by: string | null;
  state: "open" | "sending" | "answered" | "closed";
  sending_at: number | null;
  attempt: string | null;
  pending_answer: string | null;
  pending_kind: string | null;
  pending_to: string | null;
  unsure_at: number | null;
  notify_to: string | null;
  notify_text: string | null;
  answer: string | null;
  answer_kind: string | null;
  answered_at: number | null;
  answer_to: string | null;
  answer_delivery: string | null;
  send_error: string | null;
  closed_note: string | null;
  later_at: number | null;
  later_by: string | null;
  kept: string | null;
  job_run: string | null;
  /** The message of the user's (ask_…) that settled it, when its agent said so. */
  settled_by: string | null;
  /** Where it stands among the open cards (1 = first). */
  place: number;
  /** Who put it there: "user", a chat, or null while it stands where its priority, due date and age put it. */
  place_by: string | null;
  place_why: string | null;
  place_at: number;
  /** Its place in the inbox before the user moved it. */
  place_from: number | null;
  /** When the chief heard of its place; null: not yet. */
  place_told: number | null;
};
/** Where to put a card: beside another open one, or at an end. */
export type Spot = { before: string } | { after: string } | "first" | "last";
/**
 * Why no reply came: its chat stopped with an error (a usage limit, say), was archived or deleted, ended without a word,
 * never got the message, or simply takes long. Not final: it is looked at again every minute, and a reply clears it.
 */
export type Stuck = "error" | "gone" | "silent" | "lost" | "late";
/** What the user wrote on a card, and the reply. unsure: bb didn't confirm it (looked up in the chat); resent: sent again as a new one. */
export type AskRow = {
  id: string;
  card_id: string;
  text: string;
  at: number;
  thread_id: string | null;
  status: "sending" | "unsure" | "sent" | "answered" | "failed" | "resent";
  stuck: Stuck | null;
  delivery: string | null;
  error: string | null;
  answer: string | null;
  /** The part of `answer` that came with `bb desk card reply`, so it isn't in the chat. */
  added: string | null;
  answered_at: number | null;
  seen_at: number | null;
};
export type EventRow = { id: number; at: number; task_id: string | null; card_id: string | null; kind: string; text: string; by: string | null };
export type ProblemRow = { id: number; key: string; first_at: number; last_at: number; count: number; what: string; detail: string | null; resolved_at: number | null };
export type ResultRow = { id: string; task_id: string; text: string; url: string | null; at: number; by: string | null };

/** What the user had typed and marked on a card when it went to For later. */
export type Kept = { text: string; rows: Record<string, "yes" | "no"> };
export type CardDraft = { option: string | null; text: string };
export type Card = Omit<CardRow, "options" | "items" | "facts" | "draft"> & { options: string[]; items: CardItem[]; facts: CardItem[]; drafts: CardDraft[] };
/**
 * An open card (`c`) that waits only for its agent: something the user wrote on it is on its way or unanswered, nothing
 * is wrong with that, and there is no reply they haven't seen.
 * Outside this repo, checks that read Desk's data may hold a copy of this condition: say so when it changes.
 */
const WITH_AGENT = `(c.state = 'open'
  AND EXISTS (SELECT 1 FROM asks a WHERE a.card_id = c.id AND a.status IN ('sending','unsure','sent') AND a.stuck IS NULL
    AND NOT EXISTS (SELECT 1 FROM asks f WHERE f.card_id = c.id AND f.rowid > a.rowid AND (f.status = 'failed' OR (f.status IN ('unsure','sent') AND f.stuck IS NOT NULL))))
  AND NOT EXISTS (SELECT 1 FROM asks r WHERE r.card_id = c.id AND r.status = 'answered' AND r.seen_at IS NULL))`;
const toCard = ({ draft, ...r }: CardRow): Card => ({ ...r, options: JSON.parse(r.options) as string[], items: JSON.parse(r.items) as CardItem[], facts: JSON.parse(r.facts) as CardItem[], drafts: draft ? (JSON.parse(draft) as CardDraft[]) : [] });

/** "label|detail" lines as given on the command line (or already split, from an import). */
const rows = (v: (string | CardItem)[] | undefined): CardItem[] =>
  (v ?? []).map((it) => {
    if (typeof it !== "string") return { label: it.label.trim(), ...(it.detail?.trim() ? { detail: it.detail.trim() } : {}) };
    const [label, ...rest] = it.split("|");
    const detail = rest.join("|").trim();
    return { label: (label ?? "").trim(), ...(detail ? { detail } : {}) };
  });

const PRIORITY_RANK: Record<string, number> = { now: 0, soon: 1, later: 2 };

export type TaskInput = {
  title?: string;
  topic?: string | null;
  parent?: string | null;
  owner?: string;
  priority?: string;
  due?: string | null;
  backOn?: string | null;
  stands?: string | null;
  next?: string | null;
  nextBy?: string | null;
  waiting?: string | null;
  description?: string | null;
  /** The task's one notes field: the description, then
   * "Now: …", "Next: …", "Waiting for: …" lines. Written into the four fields it is made of (parseNotes). */
  notes?: string | null;
  responsible?: string | null;
};
export type CardInput = {
  task: string;
  title: string;
  /** The beginning of the card's story, a few sentences: shown first on the card. */
  context?: string | null;
  body?: string | null;
  options?: string[];
  /** Rows the user decides one by one (✓/✕ each). */
  items?: (string | CardItem)[];
  /** Lines that only state something: no buttons. */
  facts?: (string | CardItem)[];
  page?: string | null;
  /** What the page holds ("the four pictures"): the button that opens it says so. */
  pageLabel?: string | null;
  html?: string | null;
  /** The whole card drawn by its agent, and the folders its pictures' relative paths start from. */
  screen?: string | null;
  screenDir?: string | null;
  pageDir?: string | null;
  /** Only when it differs from the task's. */
  priority?: string | null;
  /** Straight into the user's "For later" list instead of the inbox. */
  later?: boolean;
  /** Exact texts buttons send to other people: "Button label|text" for one button, or plain text for the card. */
  drafts?: string[];
  /** A key of the writer's own (e.g. a watch's ledger id), to find the card and its answer later. */
  ref?: string | null;
  /** When the thing itself arrived: "YYYY-MM-DD", "YYYY-MM-DD HH:MM" (the user's local time) or an ISO time. */
  arrived?: string | null;
  responsible?: string | null;
  source?: CardRow["source"];
  jobRun?: string | null;
};

/** Who did something: a chat id, "user" (the app), or "desk" (the plugin's own code). */
export type Actor = string;

export class Store {
  constructor(
    readonly db: Db,
    migrate: Migrate = sqliteMigrate,
    private now: () => number = Date.now,
  ) {
    migrate(db, MIGRATIONS);
    db.pragma("foreign_keys = ON");
    // Cards made before the order was stored get their first place here, by priority, due date and age (see rule()).
    const open = this.openCards();
    if (open.some((c) => c.place === null)) {
      this.setOrder(open.sort(this.rule()));
      db.prepare(`UPDATE cards SET place_at = created_at WHERE place_at IS NULL AND state IN ('open','sending')`).run();
    }
  }

  // -------------------------------------------------------------- log and problems
  log(kind: string, txt: string, by: Actor | null, ids: { task?: string | null; card?: string | null } = {}) {
    this.db.prepare(`INSERT INTO events (at, task_id, card_id, kind, text, by) VALUES (?, ?, ?, ?, ?, ?)`).run(this.now(), ids.task ?? null, ids.card ?? null, kind, txt.slice(0, 2000), by);
  }
  events(opts: { task?: string; limit?: number; before?: number } = {}): EventRow[] {
    const lim = Math.min(Math.max(opts.limit ?? 100, 1), 1000);
    if (opts.task) return this.db.prepare(`SELECT * FROM events WHERE task_id = ? AND id < ? ORDER BY id DESC LIMIT ?`).all(opts.task, opts.before ?? Number.MAX_SAFE_INTEGER, lim) as EventRow[];
    return this.db.prepare(`SELECT * FROM events WHERE id < ? ORDER BY id DESC LIMIT ?`).all(opts.before ?? Number.MAX_SAFE_INTEGER, lim) as EventRow[];
  }
  /** A failure the user should see. The same key counts up instead of repeating; resolve() clears it. */
  // -------------------------------------------------------------- the user's taps, once each
  request(id: string): RequestRow | undefined {
    return this.db.prepare(`SELECT * FROM requests WHERE id = ?`).get(id) as RequestRow | undefined;
  }
  /** Records a request as running; returns the row that was there already, if any (then nothing is recorded). */
  beginRequest(id: string, method: string, ref: string | null): RequestRow | undefined {
    return this.db.transaction(() => {
      const had = this.request(id);
      if (had) return had;
      this.db.prepare(`INSERT INTO requests (id, method, ref, state, at) VALUES (?, ?, ?, 'running', ?)`).run(id, method, ref, this.now());
      return undefined;
    })();
  }
  endRequest(id: string, state: "done" | "failed", result: unknown, error: string | null) {
    this.db.prepare(`UPDATE requests SET state = ?, result = ?, error = ?, done_at = ? WHERE id = ?`).run(state, result === undefined ? null : JSON.stringify(result), error, this.now(), id);
  }
  /** Nothing was sent: the same request may run again. */
  dropRequest(id: string) {
    this.db.prepare(`DELETE FROM requests WHERE id = ?`).run(id);
  }
  /** Taps of this kind that never finished (Desk restarted in between): marked failed, each returned once. */
  cutOffRequests(method: string, olderThanMs: number, error: string): RequestRow[] {
    const rows = this.db.prepare(`SELECT * FROM requests WHERE state = 'running' AND method = ? AND at < ?`).all(method, this.now() - olderThanMs) as RequestRow[];
    for (const r of rows) this.endRequest(r.id, "failed", undefined, error);
    return rows;
  }
  pruneRequests(olderThanMs: number) {
    this.db.prepare(`DELETE FROM requests WHERE at < ?`).run(this.now() - olderThanMs);
  }

  problem(key: string, what: string, detail?: string) {
    if (this.closed(what, detail)) return;
    const t = this.now();
    this.db
      .prepare(
        `INSERT INTO problems (key, first_at, last_at, count, what, detail) VALUES (?, ?, ?, 1, ?, ?)
         ON CONFLICT(key) DO UPDATE SET last_at = excluded.last_at, what = excluded.what, detail = excluded.detail,
           count = CASE WHEN problems.resolved_at IS NULL THEN problems.count + 1 ELSE 1 END,
           first_at = CASE WHEN problems.resolved_at IS NULL THEN problems.first_at ELSE excluded.first_at END,
           resolved_at = NULL`,
      )
      .run(key, t, t, what.slice(0, 500), detail?.slice(0, 8000) ?? null);
  }
  /** A release or restart closes the database while the old Desk still finishes something in the background (reading the
   *  usage takes a while): the new Desk does that again itself, so here it is only a line in the log. */
  private closed(what: string, detail = "") {
    if (this.db.open !== false) return false;
    console.warn(`Desk was replaced before it could note: ${what} ${detail.slice(0, 300)}`);
    return true;
  }
  resolve(key: string) {
    if (this.closed(`${key} is fine`)) return;
    this.db.prepare(`UPDATE problems SET resolved_at = ? WHERE key = ? AND resolved_at IS NULL`).run(this.now(), key);
  }
  problems(all = false): ProblemRow[] {
    return this.db.prepare(`SELECT * FROM problems ${all ? "" : "WHERE resolved_at IS NULL"} ORDER BY last_at DESC LIMIT 200`).all() as ProblemRow[];
  }
  dismissProblem(id: number) {
    this.db.prepare(`UPDATE problems SET resolved_at = ? WHERE id = ?`).run(this.now(), id);
  }

  // -------------------------------------------------------------- topics
  topics(): (TopicRow & { open: number })[] {
    return this.db
      .prepare(`SELECT t.*, (SELECT COUNT(*) FROM tasks k WHERE k.topic_id = t.id AND k.state = 'open') AS open FROM topics t ORDER BY t.name COLLATE NOCASE`)
      .all() as (TopicRow & { open: number })[];
  }
  topicByName(name: string): TopicRow | undefined {
    return this.db.prepare(`SELECT * FROM topics WHERE name = ? COLLATE NOCASE`).get(name.trim()) as TopicRow | undefined;
  }
  /** The topic with this name, made if new (a topic is only a label). */
  ensureTopic(name: string, by: Actor): TopicRow {
    const n = text(name, "The topic", 80);
    if (!n) throw new Invalid("The topic name is empty.");
    const found = this.topicByName(n);
    if (found) return found;
    const row = { id: newId("top"), name: n, created_at: this.now() };
    this.db.prepare(`INSERT INTO topics (id, name, created_at) VALUES (?, ?, ?)`).run(row.id, row.name, row.created_at);
    this.log("topic", `Topic “${n}” made`, by);
    return row;
  }
  renameTopic(oldName: string, newName: string, by: Actor) {
    const t = this.topicByName(oldName);
    if (!t) throw new NotFound(`No topic “${oldName}”.`);
    const n = text(newName, "The topic", 80);
    if (!n) throw new Invalid("The new topic name is empty.");
    const clash = this.topicByName(n);
    if (clash && clash.id !== t.id) throw new Conflict(`A topic “${clash.name}” already exists.`);
    this.db.prepare(`UPDATE topics SET name = ? WHERE id = ?`).run(n, t.id);
    this.log("topic", `Topic “${t.name}” renamed to “${n}”`, by);
  }
  /** A topic without tasks can go; one with tasks can't (its tasks would lose their header). */
  removeTopic(name: string, by: Actor) {
    const t = this.topicByName(name);
    if (!t) throw new NotFound(`No topic “${name}”.`);
    const n = (this.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE topic_id = ?`).get(t.id) as { n: number }).n;
    if (n) throw new Conflict(`Topic “${t.name}” still has ${n} task${n === 1 ? "" : "s"} (open or done); move them first.`);
    this.db.prepare(`DELETE FROM topics WHERE id = ?`).run(t.id);
    this.log("topic", `Topic “${t.name}” removed`, by);
  }

  // -------------------------------------------------------------- tasks
  task(id: string): TaskRow | undefined {
    return this.db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(id.trim()) as TaskRow | undefined;
  }
  mustTask(id: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new NotFound(`No task ${id}.`);
    return t;
  }
  topicOf(t: TaskRow): string | null {
    if (!t.topic_id) return null;
    return (this.db.prepare(`SELECT name FROM topics WHERE id = ?`).get(t.topic_id) as { name: string } | undefined)?.name ?? null;
  }
  tasks(opts: { state?: "open" | "done" | "all"; topic?: string; owner?: Owner; parent?: string | null } = {}): TaskRow[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if ((opts.state ?? "open") !== "all") {
      where.push(`state = ?`);
      args.push(opts.state ?? "open");
    }
    if (opts.topic) {
      const t = this.topicByName(opts.topic);
      if (!t) return [];
      where.push(`topic_id = ?`);
      args.push(t.id);
    }
    if (opts.owner) {
      where.push(`owner = ?`);
      args.push(opts.owner);
    }
    if (opts.parent !== undefined) {
      where.push(opts.parent === null ? `parent_id IS NULL` : `parent_id = ?`);
      if (opts.parent !== null) args.push(opts.parent);
    }
    const sql = `SELECT * FROM tasks ${where.length ? "WHERE " + where.join(" AND ") : ""}`;
    const rows = this.db.prepare(sql).all(...args) as TaskRow[];
    return rows.sort(taskOrder);
  }

  /** Checks a task's fields; returns the columns to write. Nothing is written if anything is wrong. */
  private taskFieldsNotes(input: TaskInput): TaskInput {
    if (input.notes === undefined) return input;
    if (input.stands !== undefined || input.next !== undefined || input.waiting !== undefined || input.description !== undefined)
      throw new Invalid("--notes holds where it stands, next and waiting for itself (as Now: / Next: / Waiting for: lines); don't give them separately too.");
    const n = parseNotes(input.notes ?? "");
    return { ...input, notes: undefined, description: n.description, stands: n.stands, next: n.next, waiting: n.waiting };
  }
  private taskFields(input: TaskInput, current: TaskRow | null, by: Actor): Record<string, unknown> {
    input = this.taskFieldsNotes(input);
    const f: Record<string, unknown> = {};
    if (input.title !== undefined) {
      const t = text(input.title, "The title", MAX_TITLE);
      if (!t) throw new Invalid("The task's title is empty.");
      f.title = t;
    }
    if (input.topic !== undefined) f.topic_id = input.topic === null || !input.topic.trim() ? null : this.ensureTopicLater(input.topic);
    if (input.parent !== undefined) {
      if (input.parent === null || !input.parent.trim()) f.parent_id = null;
      else {
        const p = this.mustTask(input.parent);
        if (current) {
          // No loops: the new parent may not be this task or inside it.
          for (let x: TaskRow | undefined = p; x; x = x.parent_id ? this.task(x.parent_id) : undefined)
            if (x.id === current.id) throw new Invalid(`Task ${p.id} is inside ${current.id}, so it can't be its parent.`);
        }
        f.parent_id = p.id;
      }
    }
    if (input.owner !== undefined) f.owner = oneOf(input.owner, OWNERS, "--owner");
    if (input.priority !== undefined) f.priority = oneOf(input.priority, PRIORITIES, "--priority");
    if (input.due !== undefined) {
      // due_carded remembers which date was carded: setting the same date again makes no new card; a changed date clears it (updateTask).
      f.due = input.due === null || !input.due.trim() ? null : parseDue(input.due);
    }
    if (input.backOn !== undefined) {
      f.back_on = input.backOn === null || !input.backOn.trim() ? null : parseDay(input.backOn, "--back-on");
    }
    if (input.stands !== undefined) {
      f.stands = text(input.stands, "Where it stands", 1000);
      f.stands_at = this.now();
      f.stands_by = by;
      if (by === "user") f.confirmed_at = this.now();
    }
    if (input.next !== undefined) f.next_step = text(input.next, "The next step", 500);
    if (input.nextBy !== undefined) f.next_by = input.nextBy === null || !input.nextBy.trim() ? null : oneOf(input.nextBy, OWNERS, "--next-by");
    if (input.waiting !== undefined) f.waiting_for = text(input.waiting, "What it waits for", 300);
    if (input.description !== undefined) f.description = text(input.description, "The description", MAX_WRITTEN);
    if (input.responsible !== undefined) f.responsible = input.responsible === null || !input.responsible.trim() || input.responsible === "none" ? null : thread(input.responsible, "--responsible");
    return f;
  }
  /** Topic names are made only once the whole write is valid (see createTask/updateTask). */
  private pendingTopics: string[] = [];
  private ensureTopicLater(name: string): string {
    const found = this.topicByName(name);
    if (found) return found.id;
    if (!text(name, "The topic", 80)) throw new Invalid("The topic name is empty.");
    this.pendingTopics.push(name);
    return `pending:${name}`;
  }
  private resolveTopics(f: Record<string, unknown>, by: Actor) {
    if (typeof f.topic_id === "string" && f.topic_id.startsWith("pending:")) f.topic_id = this.ensureTopic(f.topic_id.slice(8), by).id;
    this.pendingTopics = [];
  }

  /** Take back a task made a moment ago whose start failed (nothing hangs on it yet): as if it was never made. */
  discardTask(id: string) {
    this.db.transaction(() => {
      const busy = this.db.prepare(`SELECT (SELECT COUNT(*) FROM cards WHERE task_id = ?) + (SELECT COUNT(*) FROM chats WHERE task_id = ?) + (SELECT COUNT(*) FROM results WHERE task_id = ?) + (SELECT COUNT(*) FROM tasks WHERE parent_id = ?) AS n`).get(id, id, id, id) as { n: number };
      if (busy.n) throw new Conflict(`Task ${id} already has cards, chats, results or tasks inside; it can't be taken back.`);
      this.db.prepare(`DELETE FROM events WHERE task_id = ?`).run(id);
      this.db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
    })();
  }

  createTask(input: TaskInput & { title: string }, by: Actor): TaskRow {
    return this.db.transaction(() => {
      this.pendingTopics = [];
      const f = this.taskFields(input, null, by);
      if (!f.title) throw new Invalid("A task needs a title (--title).");
      this.resolveTopics(f, by);
      const t = this.now();
      const id = newId("task");
      const row: Record<string, unknown> = { owner: "agent", priority: "soon", ...f, id, state: "open", created_at: t, created_by: by, updated_at: t };
      if (row.parent_id && row.topic_id === undefined) row.topic_id = this.task(row.parent_id as string)?.topic_id ?? null;
      const cols = Object.keys(row);
      this.db.prepare(`INSERT INTO tasks (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
      this.log("task", `Task made: “${row.title as string}”`, by, { task: id });
      return this.task(id)!;
    })();
  }

  updateTask(id: string, input: TaskInput, by: Actor): { task: TaskRow; changed: string[] } {
    return this.db.transaction(() => {
      const cur = this.mustTask(id);
      this.pendingTopics = [];
      const f = this.taskFields(input, cur, by);
      if (!Object.keys(f).length) throw new Invalid("Nothing to change: give at least one field.");
      this.resolveTopics(f, by);
      const changed = Object.keys(f).filter((k) => !["stands_at", "stands_by", "confirmed_at", "due_carded", "back_carded"].includes(k) && (f[k] ?? null) !== ((cur as Record<string, unknown>)[k] ?? null));
      // A date that moved forgets which date was carded, so moving it away and back to that day cards it again.
      if (changed.includes("due")) f.due_carded = null;
      if (changed.includes("back_on")) f.back_carded = null;
      f.updated_at = this.now();
      const cols = Object.keys(f);
      this.db.prepare(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).run(...cols.map((c) => f[c]), cur.id);
      const after = this.task(cur.id)!;
      const say: string[] = [];
      for (const k of changed) {
        const v = (after as Record<string, unknown>)[k];
        const label = FIELD_LABEL[k] ?? k;
        say.push(k === "topic_id" ? `${label}: ${this.topicOf(after) ?? "none"}` : k === "description" ? `${label} changed` : `${label}: ${v ?? "none"}`);
      }
      if (input.stands !== undefined && !changed.includes("stands")) say.push("where it stands: confirmed unchanged");
      if (say.length) this.log("task", say.join(" · "), by, { task: cur.id });
      // A date that moved: the old date's card no longer holds.
      for (const [k, source] of [["due", "due"], ["back_on", "back"]] as const)
        if (changed.includes(k))
          for (const c of this.db.prepare(`SELECT id FROM cards WHERE task_id = ? AND source = ? AND state = 'open'`).all(cur.id, source) as { id: string }[])
            this.closeCard(c.id, k === "due" ? "the due date changed" : "the comes-back day changed", "desk");
      if (changed.includes("due")) this.placeAnew((c) => c.task_id === cur.id);
      else if (changed.includes("priority")) this.placeAnew((c) => c.task_id === cur.id && !c.priority);
      return { task: after, changed };
    })();
  }

  /** The user or an agent closes a task. Its open cards go with it (they'd ask about something closed). */
  closeTask(id: string, note: string | null, by: Actor): { task: TaskRow; cardsClosed: number } {
    return this.db.transaction(() => {
      const t = this.mustTask(id);
      if (t.state === "done") throw new Conflict(`Task ${t.id} is already done (${new Date(t.closed_at!).toLocaleString()}).`);
      const n = text(note, "The note", MAX_CLOSE_NOTE);
      this.db.prepare(`UPDATE tasks SET state = 'done', closed_at = ?, closed_by = ?, close_note = ?, updated_at = ? WHERE id = ?`).run(this.now(), by, n, this.now(), t.id);
      const r = this.db.prepare(`UPDATE cards SET state = 'closed', closed_note = 'its task was closed', closed_at = ? WHERE task_id = ? AND state = 'open'`).run(this.now(), t.id);
      this.log("task", `Task closed${n ? `: ${n}` : ""}${r.changes ? ` (${r.changes} open card${r.changes === 1 ? "" : "s"} closed with it)` : ""}`, by, { task: t.id });
      return { task: this.task(t.id)!, cardsClosed: r.changes };
    })();
  }
  reopenTask(id: string, by: Actor): TaskRow {
    const t = this.mustTask(id);
    if (t.state === "open") throw new Conflict(`Task ${t.id} is open already.`);
    this.db.prepare(`UPDATE tasks SET state = 'open', closed_at = NULL, closed_by = NULL, close_note = NULL, updated_at = ? WHERE id = ?`).run(this.now(), t.id);
    this.log("task", "Task reopened", by, { task: t.id });
    return this.task(t.id)!;
  }

  children(id: string): TaskRow[] {
    return (this.db.prepare(`SELECT * FROM tasks WHERE parent_id = ?`).all(id) as TaskRow[]).sort(taskOrder);
  }
  /** The task and its parents, outermost first. */
  path(id: string): TaskRow[] {
    const out: TaskRow[] = [];
    for (let t = this.task(id); t && out.length < 50; t = t.parent_id ? this.task(t.parent_id) : undefined) out.unshift(t);
    return out;
  }

  addResult(taskId: string, txt: string, url: string | null, by: Actor): ResultRow {
    const t = this.mustTask(taskId);
    const s = text(txt, "The result", 4000);
    if (!s) throw new Invalid("The result is empty (--text).");
    let u: string | null = null;
    if (url && url.trim()) {
      u = url.trim();
      if (!/^(https?:\/\/|\/)/.test(u)) throw new Invalid(`--url must be an http(s) link or an absolute file path (got "${url}").`);
    }
    const row: ResultRow = { id: newId("res"), task_id: t.id, text: s, url: u, at: this.now(), by };
    this.db.prepare(`INSERT INTO results (id, task_id, text, url, at, by) VALUES (?, ?, ?, ?, ?, ?)`).run(row.id, row.task_id, row.text, row.url, row.at, row.by);
    this.log("result", `Result: ${s.slice(0, 200)}`, by, { task: t.id });
    return row;
  }
  results(taskId: string): ResultRow[] {
    return this.db.prepare(`SELECT * FROM results WHERE task_id = ? ORDER BY at DESC`).all(taskId) as ResultRow[];
  }

  // -------------------------------------------------------------- chats
  /** Did the user start this chat themselves (+ in the Chat tab)? */
  isOwnChat(threadId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM own_chats WHERE id = ?`).get(threadId);
  }
  /**
   * The user started this chat: its first message counts as the user's. bb records it as a brief (source "spawn"), so a chat already
   * read is read again. A task it took from its parent before Desk knew that is taken off again.
   */
  markOwnChat(threadId: string) {
    this.db.transaction(() => {
      if (!this.db.prepare(`INSERT INTO own_chats (id, at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING`).run(threadId, this.now()).changes) return;
      this.db.prepare(`UPDATE chat_index SET reader = 0, dirty = 1 WHERE id = ?`).run(threadId);
      const l = this.db.prepare(`SELECT how FROM chats WHERE thread_id = ?`).get(threadId) as { how: string } | undefined;
      if (l?.how === "inherit") this.unlinkChat(threadId, "desk");
    })();
  }
  chatTask(threadId: string): TaskRow | undefined {
    const r = this.db.prepare(`SELECT task_id FROM chats WHERE thread_id = ?`).get(threadId) as { task_id: string } | undefined;
    return r ? this.task(r.task_id) : undefined;
  }
  chatsOf(taskId: string): { thread_id: string; how: string; added_at: number }[] {
    return this.db.prepare(`SELECT thread_id, how, added_at FROM chats WHERE task_id = ? ORDER BY added_at`).all(taskId) as { thread_id: string; how: string; added_at: number }[];
  }
  allChatLinks(): { thread_id: string; task_id: string }[] {
    return this.db.prepare(`SELECT thread_id, task_id FROM chats`).all() as { thread_id: string; task_id: string }[];
  }
  /** Puts a chat on a task (a chat has one task; linking it again moves it). */
  linkChat(threadId: string, taskId: string, how: "start" | "inherit" | "link" | "import", by: Actor, responsible = false) {
    const tid = thread(threadId, "The chat");
    const t = this.mustTask(taskId);
    this.db.transaction(() => {
      const before = this.chatTask(tid);
      this.db.prepare(`INSERT INTO chats (thread_id, task_id, how, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(thread_id) DO UPDATE SET task_id = excluded.task_id, how = excluded.how, added_at = excluded.added_at`).run(tid, t.id, how, this.now());
      if (!before || before.id !== t.id) this.log("chat", `Chat ${tid} ${how === "inherit" ? "started under one of its chats" : "linked"}${before ? ` (moved from “${before.title}”)` : ""}`, by, { task: t.id });
      if (responsible && t.responsible !== tid) {
        this.db.prepare(`UPDATE tasks SET responsible = ?, updated_at = ? WHERE id = ?`).run(tid, this.now(), t.id);
        this.log("task", `Responsible chat: ${tid}`, by, { task: t.id });
      }
    })();
  }
  unlinkChat(threadId: string, by: Actor) {
    const t = this.chatTask(threadId);
    if (!t) throw new NotFound(`Chat ${threadId} isn't linked to a task.`);
    this.db.prepare(`DELETE FROM chats WHERE thread_id = ?`).run(threadId);
    this.log("chat", `Chat ${threadId} unlinked`, by, { task: t.id });
  }
  /** Plain fact handled by code: a responsible chat that was archived or deleted hands over to the chief. */
  chatGone(threadId: string, chief: string, why: string): { tasks: string[]; cards: string[] } {
    return this.db.transaction(() => {
      const tasks = (this.db.prepare(`SELECT id FROM tasks WHERE responsible = ? AND state = 'open'`).all(threadId) as { id: string }[]).map((r) => r.id);
      for (const id of tasks) {
        this.db.prepare(`UPDATE tasks SET responsible = ?, updated_at = ? WHERE id = ?`).run(threadId === chief || !chief ? null : chief, this.now(), id);
        this.log("task", `Responsible chat ${threadId} was ${why}; ${chief ? `the chief (${chief}) is responsible now` : "no chat is responsible now"}`, "desk", { task: id });
      }
      const cards = (this.db.prepare(`SELECT id, task_id FROM cards WHERE responsible = ? AND state IN ('open','sending')`).all(threadId) as { id: string; task_id: string }[]);
      for (const c of cards) {
        this.db.prepare(`UPDATE cards SET responsible = NULL WHERE id = ?`).run(c.id);
        this.log("card", `The card's chat ${threadId} was ${why}; answers go to its task's responsible chat now`, "desk", { task: c.task_id, card: c.id });
      }
      return { tasks, cards: cards.map((c) => c.id) };
    })();
  }

  // -------------------------------------------------------------- jobs
  linkJob(automationId: string, taskId: string, by: Actor) {
    if (!/^auto_[A-Za-z0-9_-]+$/.test(automationId.trim())) throw new Invalid(`"${automationId}" is not a job id (auto_…).`);
    const t = this.mustTask(taskId);
    this.db.prepare(`INSERT INTO task_jobs (automation_id, task_id) VALUES (?, ?) ON CONFLICT(automation_id) DO UPDATE SET task_id = excluded.task_id`).run(automationId.trim(), t.id);
    this.log("job", `Job ${automationId.trim()} belongs to this task`, by, { task: t.id });
  }
  unlinkJob(automationId: string, by: Actor) {
    const r = this.db.prepare(`SELECT task_id FROM task_jobs WHERE automation_id = ?`).get(automationId) as { task_id: string } | undefined;
    if (!r) throw new NotFound(`Job ${automationId} isn't linked to a task.`);
    this.db.prepare(`DELETE FROM task_jobs WHERE automation_id = ?`).run(automationId);
    this.log("job", `Job ${automationId} unlinked`, by, { task: r.task_id });
  }
  jobTask(automationId: string): string | null {
    return (this.db.prepare(`SELECT task_id FROM task_jobs WHERE automation_id = ?`).get(automationId) as { task_id: string } | undefined)?.task_id ?? null;
  }
  jobLinks(): { automation_id: string; task_id: string }[] {
    return this.db.prepare(`SELECT * FROM task_jobs`).all() as { automation_id: string; task_id: string }[];
  }
  jobsOf(taskId: string): string[] {
    return (this.db.prepare(`SELECT automation_id FROM task_jobs WHERE task_id = ?`).all(taskId) as { automation_id: string }[]).map((r) => r.automation_id);
  }
  runSeen(runId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM job_runs WHERE run_id = ?`).get(runId);
  }
  markRun(runId: string, automationId: string, status: string, cardId: string | null) {
    this.db.prepare(`INSERT OR IGNORE INTO job_runs (run_id, automation_id, status, card_id, at) VALUES (?, ?, ?, ?, ?)`).run(runId, automationId, status, cardId, this.now());
  }
  anyRunSeen(): boolean {
    return !!this.db.prepare(`SELECT 1 FROM job_runs LIMIT 1`).get();
  }

  /** The task that holds what no other task holds (job failures of unlinked jobs). Made on first use. */
  systemTask(title: string, topic: string, chief: string): TaskRow {
    const found = this.db.prepare(`SELECT * FROM tasks WHERE title = ? AND created_by = 'desk' ORDER BY created_at LIMIT 1`).get(title) as TaskRow | undefined;
    if (found) {
      if (found.state === "done") this.reopenTask(found.id, "desk");
      return this.task(found.id)!;
    }
    return this.createTask({ title, topic, owner: "agent", priority: "soon", responsible: chief || undefined, description: "Made by Desk itself: failed runs of regular jobs that no task claims land here." }, "desk");
  }

  // -------------------------------------------------------------- cards
  card(id: string): Card | undefined {
    const r = this.db.prepare(`SELECT * FROM cards WHERE id = ?`).get(id.trim()) as CardRow | undefined;
    return r ? toCard(r) : undefined;
  }
  mustCard(id: string): Card {
    const c = this.card(id);
    if (!c) throw new NotFound(`No card ${id}.`);
    return c;
  }
  cardsOf(taskId: string, state: "open" | "all" = "open"): Card[] {
    return (this.db.prepare(`SELECT * FROM cards WHERE task_id = ? ${state === "open" ? "AND state IN ('open','sending')" : ""} ORDER BY created_at`).all(taskId) as CardRow[]).map(toCard);
  }
  /** An open task with this title (any case) in this topic (none = no topic): for refusing a duplicate. */
  openTaskNamed(title: string, topic: string | null | undefined): TaskRow | undefined {
    const tp = topic?.trim() ? this.topicByName(topic.trim()) : undefined;
    if (topic?.trim() && !tp) return undefined;
    return this.db.prepare(`SELECT * FROM tasks WHERE state = 'open' AND lower(trim(title)) = lower(trim(?)) AND ${tp ? "topic_id = ?" : "topic_id IS NULL"}`).get(...(tp ? [title, tp.id] : [title])) as TaskRow | undefined;
  }
  byRef(ref: string): Card[] {
    return (this.db.prepare(`SELECT * FROM cards WHERE ref = ? ORDER BY created_at`).all(ref.trim()) as CardRow[]).map(toCard);
  }
  /** Cards answered or closed since a moment, oldest first (for writers that record answers in their own books). */
  settledSince(since: number, refPrefix?: string): Card[] {
    const rows = this.db.prepare(`SELECT * FROM cards WHERE state IN ('answered','closed') AND COALESCE(answered_at, closed_at, created_at) >= ? ${refPrefix ? "AND ref LIKE ? ESCAPE '\\'" : ""} ORDER BY COALESCE(answered_at, closed_at, created_at)`).all(...(refPrefix ? [since, refPrefix.replace(/[\\%_]/g, (c) => "\\" + c) + "%"] : [since])) as CardRow[];
    return rows.map(toCard);
  }
  recentCards(limit = 50): Card[] {
    return (this.db.prepare(`SELECT * FROM cards WHERE state NOT IN ('open','sending') ORDER BY COALESCE(answered_at, created_at) DESC LIMIT ?`).all(limit) as CardRow[]).map(toCard);
  }

  /** Cards that are over and have the user's words or answer, newest first, a page at a time; `before`: the last one of the page
   *  before. One taken back is among them if the user had written on it: the reply is there. */
  answeredCards(before?: { at: number; id: string }, limit = 30): (Card & { task: TaskRow })[] {
    const rows = this.db
      .prepare(`SELECT * FROM (SELECT *, COALESCE(answered_at, closed_at) AS over_at FROM cards WHERE (state = 'answered' AND answered_at IS NOT NULL) OR (state = 'closed' AND closed_at IS NOT NULL AND EXISTS (SELECT 1 FROM asks a WHERE a.card_id = cards.id AND a.status <> 'failed'))) ${before ? "WHERE (over_at < ? OR (over_at = ? AND id < ?))" : ""} ORDER BY over_at DESC, id DESC LIMIT ?`)
      .all(...(before ? [before.at, before.at, before.id] : []), limit) as CardRow[];
    return rows.map(toCard).map((c) => ({ ...c, task: this.task(c.task_id)! }));
  }

  /**
   * Cards that are over with something from their agent the user hasn't seen: a reply, or that it stopped after saying the
   * card is done, so what they decided may not have been carried out. Newest first. The card itself stays out of the inbox.
   */
  newReplies(): (Card & { task: TaskRow })[] {
    const rows = this.db
      .prepare(`SELECT c.*, MAX(COALESCE(a.answered_at, a.at)) AS news_at FROM cards c JOIN asks a ON a.card_id = c.id WHERE c.state IN ('answered','closed') AND a.seen_at IS NULL
        AND ((a.status = 'answered' AND a.answer <> '') OR (a.id = c.settled_by AND a.status = 'sent' AND a.stuck IN ('error','gone'))) GROUP BY c.id ORDER BY news_at DESC`)
      .all() as CardRow[];
    return rows.map(toCard).map((c) => ({ ...c, task: this.task(c.task_id)! }));
  }

  createCard(input: CardInput, by: Actor): Card {
    const t = this.mustTask(input.task);
    if (t.state === "done") throw new Conflict(`Task ${t.id} is done; reopen it (bb desk task reopen) before putting a card on it.`);
    const title = text(input.title, "The card's title", MAX_TITLE);
    if (!title) throw new Invalid("A card needs a title (--title).");
    const body = text(input.body ?? null, "The card's text", 4000);
    const context = text(input.context ?? null, "The card's context (--context)", MAX_CONTEXT);
    const options = [...new Set((input.options ?? []).map((o) => o.trim()).filter(Boolean))];
    if (options.length > MAX_OPTIONS) throw new Invalid(`At most ${MAX_OPTIONS} buttons (got ${options.length}).`);
    for (const o of options) {
      if (o.length > 60) throw new Invalid(`A button label is at most 60 characters (“${o.slice(0, 30)}…”).`);
      if (/^[/$]/.test(o)) throw new Invalid(`A button label can't start with / or $ (“${o}”): it could run as a command.`);
    }
    const items = rows(input.items);
    const facts = rows(input.facts);
    if (facts.length > MAX_ITEMS) throw new Invalid(`At most ${MAX_ITEMS} facts on one card (got ${facts.length}).`);
    for (const f of facts) {
      if (!f.label) throw new Invalid("A fact (--fact) has an empty label.");
      if (f.label.length > 120 || (f.detail?.length ?? 0) > 300) throw new Invalid(`A fact is too long (“${f.label.slice(0, 30)}…”): label at most 120, detail at most 300 characters.`);
    }
    if (items.length > MAX_ITEMS) throw new Invalid(`At most ${MAX_ITEMS} rows on one card (got ${items.length}).`);
    for (const it of items) {
      if (!it.label) throw new Invalid("A row (--decide) has an empty label.");
      if (it.label.length > 120 || (it.detail?.length ?? 0) > 300) throw new Invalid(`A row is too long (“${it.label.slice(0, 30)}…”): label at most 120, detail at most 300 characters.`);
    }
    const labels = new Set<string>();
    for (const it of items) {
      if (labels.has(it.label.toLowerCase())) throw new Invalid(`Two rows have the same label “${it.label}”; each row needs its own.`);
      labels.add(it.label.toLowerCase());
    }
    const images: TakenImage[] = [];
    let page: string | null = null;
    if (input.page && input.page.trim()) {
      if (input.page.includes("\u0000")) throw new Invalid("The page contains binary data (NUL bytes); it has to be HTML text.");
      const t = pictures(input.page, input.pageDir);
      const bytes = Buffer.byteLength(t.html, "utf8");
      if (bytes > MAX_PAGE_BYTES) throw new Invalid(`The page is ${Math.ceil(bytes / 1024)} KB without its pictures; at most ${MAX_PAGE_BYTES / 1024} KB.`);
      page = t.html;
      images.push(...t.images);
    }
    const pageLabel = text(input.pageLabel ?? null, "What the page holds (--page-label)", MAX_PAGE_LABEL);
    if (pageLabel && !page) throw new Invalid("--page-label says what --page-file holds; this card has no page.");
    let html: string | null = null;
    if (input.html && input.html.trim()) {
      if (input.html.includes("\u0000")) throw new Invalid("The card's HTML contains binary data (NUL bytes); it has to be HTML text.");
      const bytes = Buffer.byteLength(input.html, "utf8");
      if (bytes > MAX_FACE_BYTES) throw new Invalid(`The card's HTML is ${Math.ceil(bytes / 1024)} KB; at most ${MAX_FACE_BYTES / 1024} KB (photos go in by address, a longer text behind Open with --page-file).`);
      html = input.html;
    }
    let screen: string | null = null;
    if (input.screen && input.screen.trim()) {
      if (html) throw new Invalid("A card has either its own screen (--screen-file) or a picture part under the title (--html-file), not both.");
      const t = screenHtml(input.screen, input.screenDir);
      screen = t.html;
      images.push(...t.images);
    }
    const drafts: CardDraft[] = (input.drafts ?? []).map((d) => {
      const bar = d.indexOf("|");
      const head = bar > 0 ? d.slice(0, bar).trim() : "";
      const forOption = head && options.includes(head) ? head : null;
      const body = text(forOption ? d.slice(bar + 1) : d, "A draft", 8000);
      if (!body) throw new Invalid("A draft (--draft) is empty.");
      return { option: forOption, text: body };
    });
    if (drafts.length > MAX_OPTIONS + 1) throw new Invalid(`At most ${MAX_OPTIONS + 1} drafts.`);
    if (new Set(drafts.map((d) => d.option ?? "")).size !== drafts.length) throw new Invalid("Two drafts for the same button (or two for the whole card).");
    const draft = drafts.length ? JSON.stringify(drafts) : null;
    const responsible = input.responsible && input.responsible.trim() && input.responsible !== "none" ? thread(input.responsible, "--responsible") : null;
    const row = {
      id: newId("card"),
      task_id: t.id,
      title,
      context,
      body,
      options: JSON.stringify(options),
      items: JSON.stringify(items),
      facts: JSON.stringify(facts),
      page,
      page_label: pageLabel,
      html,
      screen,
      priority: input.priority ? priorityOf(input.priority) : null,
      draft,
      ref: text(input.ref ?? null, "--ref", 200),
      arrived_at: input.arrived && input.arrived.trim() ? parseMoment(input.arrived, "--arrived", this.now()) : null,
      responsible,
      source: input.source ?? "agent",
      created_at: this.now(),
      created_by: by,
      state: "open",
      later_at: input.later ? this.now() : null,
      later_by: input.later ? by : null,
      job_run: input.jobRun ?? null,
    };
    const cols = Object.keys(row) as (keyof typeof row)[];
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO cards (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
      this.placeByRule(row.id);
      this.keepImages(row.id, images);
      this.log("card", `Card${input.later ? " (for later)" : ""}: “${title}”`, by, { task: t.id, card: row.id });
    })();
    return this.card(row.id)!;
  }

  // -------------------------------------------------------------- where a card stands
  /** Every open card in its order, wherever it is (inbox, waiting for a reply, For later): one that comes back has kept its place. */
  private openCards(): (Card & { task: TaskRow })[] {
    return (this.db.prepare(`SELECT * FROM cards WHERE state IN ('open','sending') ORDER BY place, created_at`).all() as CardRow[]).map(toCard).map((c) => ({ ...c, task: this.task(c.task_id)! }));
  }
  private setOrder(order: { id: string }[]) {
    const put = this.db.prepare(`UPDATE cards SET place = ? WHERE id = ?`);
    order.forEach((c, i) => put.run(i + 1, c.id));
  }
  /** The order without anybody's judgment: priority (now, soon, later), then due date (none last), then oldest first. */
  private rule() {
    // Self-improvement comes after everything else, unless the card or its
    // task was given a higher priority than later.
    const improve = (this.db.prepare(`SELECT value FROM improve_settings WHERE key = 'task'`).get() as { value: string | null } | undefined)?.value ?? null;
    type C = Card & { task: TaskRow };
    const rank = (c: C) => {
      const p = c.priority ?? c.task.priority;
      return p === "later" && !c.priority && c.task_id === improve ? 99 : PRIORITY_RANK[p]!;
    };
    return (a: C, b: C) => {
      const p = rank(a) - rank(b);
      if (p) return p;
      const ad = a.task.due ? dueMoment(a.task.due) : Infinity;
      const bd = b.task.due ? dueMoment(b.task.due) : Infinity;
      if (ad !== bd) return ad < bd ? -1 : 1;
      return (a.arrived_at ?? a.created_at) - (b.arrived_at ?? b.created_at) || a.id.localeCompare(b.id);
    };
  }
  /**
   * A card the user has placed that `c` would jump over when going from `from` to `to` (indexes in `others`, the order
   * without `c`), if `c` was already open when the user placed it. Only the user may change the order of those two.
   */
  private passes(c: Card, others: Card[], from: number, to: number): Card | undefined {
    return others.slice(Math.min(from, to), Math.max(from, to)).find((o) => o.place_by === "user" && c.created_at < o.place_at);
  }
  /** Puts a card where the rule wants it. The others may no longer be in the rule's order, so it takes the place where the
   *  fewest of them are on the wrong side of it. Nobody has judged that place, so the chief hears of the card (again). */
  private placeByRule(id: string) {
    const rule = this.rule();
    const all = this.openCards();
    const c = all.find((x) => x.id === id)!;
    const others = all.filter((x) => x.id !== id);
    const from = c.place === null ? null : all.indexOf(c);
    const wrong = (at: number) => others.filter((o, i) => (i < at ? rule(o, c) > 0 : rule(o, c) < 0)).length;
    // Among equally good places a new card takes the last, behind what was moved; one that has a place keeps it.
    let best = from ?? others.length;
    for (let at = others.length; at >= 0; at--) if (wrong(at) < wrong(best) && (from === null || !this.passes(c, others, from, at))) best = at;
    others.splice(best, 0, c);
    this.setOrder(others);
    this.db.prepare(`UPDATE cards SET place_by = NULL, place_why = NULL, place_from = NULL, place_told = NULL, place_at = ? WHERE id = ?`).run(this.now(), id);
  }
  /** Their priority or due date changed: they are placed anew, except where the user put them. */
  private placeAnew(which: (c: Card) => boolean) {
    for (const c of this.openCards()) if (c.place_by !== "user" && which(c)) this.placeByRule(c.id);
  }
  /** The chief or the user puts a card somewhere, with why. Where the user put one, only the user moves it. */
  placeCard(id: string, spot: Spot, why: string | null, by: Actor): Card {
    const c = this.mustCard(id);
    if (c.state !== "open") throw new Conflict(`Card ${c.id} is no longer open (${c.state}).`);
    const said = text(why, "Why it stands there", by === "user" ? MAX_WRITTEN : MAX_WHY);
    if (by !== "user" && !said) throw new Invalid("Say in one short line why it stands there (--why): the user reads it on the card.");
    if (by !== "user" && c.place_by === "user") throw new Conflict(`The user put “${c.title}” where it stands, so it stays there.`);
    const all = this.openCards();
    const from = all.findIndex((x) => x.id === c.id);
    const others = all.filter((x) => x.id !== c.id);
    let to = spot === "first" ? 0 : others.length;
    if (typeof spot === "object") {
      const beside = "before" in spot ? spot.before : spot.after;
      const at = others.findIndex((x) => x.id === beside);
      if (at < 0) throw new Conflict(beside === c.id ? "A card can't stand beside itself." : `The card it should stand beside (${beside}) is no longer open.`);
      to = "before" in spot ? at : at + 1;
    }
    const passed = by === "user" ? undefined : this.passes(c, others, from, to);
    if (passed) {
      const side = from <= others.findIndex((o) => o.id === passed.id) ? "before" : "after";
      throw new Conflict(`“${c.title}” has to stay ${side} “${passed.title}” (${passed.id}): the user put that one where it is while both were open. Any place ${side} it is fine.`);
    }
    const place = () => this.inbox().findIndex((x) => x.id === c.id) + 1;
    this.db.transaction(() => {
      const was = place();
      others.splice(to, 0, all[from]!);
      this.setOrder(others);
      this.db
        .prepare(`UPDATE cards SET place_by = ?, place_why = ?, place_at = ?, place_from = ?, place_told = ? WHERE id = ?`)
        .run(by, said, this.now(), by === "user" ? was : null, by === "user" ? null : this.now(), c.id);
      this.log("card", `“${c.title}”: place ${was} → ${place()} in the inbox${said ? ` (${said})` : ""}`, by, { task: c.task_id, card: c.id });
    })();
    return this.card(c.id)!;
  }
  /** The chief knows where the card stands. Not if it was moved since (`at`: its place_at when the chief was told). */
  placeTold(id: string, at: number) {
    this.db.prepare(`UPDATE cards SET place_told = ? WHERE id = ? AND place_at = ?`).run(this.now(), id, at);
  }

  private keepImages(cardId: string, images: TakenImage[]) {
    for (const i of images) this.db.prepare(`INSERT OR IGNORE INTO card_images (card_id, key, mime, data) VALUES (?, ?, ?, ?)`).run(cardId, i.key, i.mime, i.data);
  }
  cardImage(cardId: string, key: string): { mime: string; data: Buffer } | undefined {
    return this.db.prepare(`SELECT mime, data FROM card_images WHERE card_id = ? AND key = ?`).get(cardId, key) as { mime: string; data: Buffer } | undefined;
  }

  /** How an open card is shown and where it stands in the inbox: its screen and its own priority. What it says and asks never changes. */
  setCard(id: string, f: { screen?: string | null; screenDir?: string | null; priority?: string | null }, by: Actor): Card {
    const c = this.mustCard(id);
    if (c.state !== "open") throw new Conflict(`Card ${c.id} is no longer open (${c.state}).`);
    this.db.transaction(() => {
      if (f.screen !== undefined) {
        const t = f.screen && f.screen.trim() ? screenHtml(f.screen, f.screenDir) : null;
        this.db.prepare(`UPDATE cards SET screen = ? WHERE id = ?`).run(t?.html ?? null, c.id);
        if (t) this.keepImages(c.id, t.images);
        this.log("card", t ? `“${c.title}” is drawn anew (what it says and asks is the same)` : `“${c.title}” is shown plainly again`, by, { task: c.task_id, card: c.id });
      }
      if (f.priority !== undefined) {
        const p = f.priority ? priorityOf(f.priority) : null;
        this.db.prepare(`UPDATE cards SET priority = ? WHERE id = ?`).run(p, c.id);
        if (p !== c.priority) this.placeAnew((x) => x.id === c.id);
        this.log("card", `“${c.title}”: priority ${p ?? "as its task"}`, by, { task: c.task_id, card: c.id });
      }
    })();
    return this.card(c.id)!;
  }

  /** An agent takes back a card that no longer applies (it never changes a card's text). */
  closeCard(id: string, note: string | null, by: Actor): Card {
    const c = this.mustCard(id);
    if (c.state !== "open") throw new Conflict(`Card ${c.id} is ${c.state === "sending" ? "being answered right now" : c.state === "answered" ? `already answered (“${(c.answer ?? "").slice(0, 80)}”)` : "already closed"}.`);
    const n = text(note, "The note", 500);
    this.db.prepare(`UPDATE cards SET state = 'closed', closed_note = ?, closed_at = ? WHERE id = ? AND state = 'open'`).run(n, this.now(), c.id);
    this.log("card", `Card taken back: “${c.title}”${n ? ` (${n})` : ""}`, by, { task: c.task_id, card: c.id });
    this.resolve(`ask:${c.id}`);
    return this.card(c.id)!;
  }

  /** Step 1 of answering: the card is claimed for this answer, so a second tap or another view can't answer it too. */
  beginAnswer(id: string, answer: string, kind: string): { card: Card; attempt: string } {
    const c = this.mustCard(id);
    if (c.state !== "open")
      throw new Conflict(c.state === "sending" ? (c.unsure_at ? "An earlier answer to this card may have arrived; say first whether it did." : "This card is being answered right now.") : c.state === "answered" ? `This card was already answered (“${(c.answer ?? "").slice(0, 120)}”).` : `This card was taken back${c.closed_note ? `: ${c.closed_note}` : ""}.`);
    const attempt = newId("try");
    const r = this.db
      .prepare(`UPDATE cards SET state = 'sending', sending_at = ?, send_error = NULL, attempt = ?, pending_answer = ?, pending_kind = ?, pending_to = NULL, unsure_at = NULL WHERE id = ? AND state = 'open'`)
      .run(this.now(), attempt, answer, kind, c.id);
    if (!r.changes) throw new Conflict("This card is being answered right now.");
    return { card: this.card(c.id)!, attempt };
  }
  /** Where this attempt is being sent (so "it arrived" later knows the chat). */
  sendingTo(id: string, attempt: string, to: string) {
    this.db.prepare(`UPDATE cards SET pending_to = ? WHERE id = ? AND attempt = ?`).run(to, id, attempt);
  }
  /** Step 2: the answer reached the chat (sent or queued) or was handled by code. Only this attempt: a late return of
   *  an earlier one never overwrites a later answer (returns null then). */
  /**
   * Into the user's "For later" list or back into the inbox. Not an answer: the card stays open and nobody gets a message.
   * `kept`: what the user had typed or marked on it, so it is still there when the user opens it days later.
   */
  setLater(id: string, later: boolean, by: Actor, kept?: Kept): Card {
    const c = this.mustCard(id);
    if (c.state !== "open") throw new Conflict(`Card ${c.id} is ${c.state === "sending" ? (c.unsure_at ? "waiting for you to say whether your answer arrived" : "being answered right now") : c.state === "answered" ? "already answered" : `taken back${c.closed_note ? `: ${c.closed_note}` : ""}`}.`);
    const json = kept ? JSON.stringify(kept) : null;
    if (json && Buffer.byteLength(json, "utf8") > 64 * 1024) throw new Invalid("The text on this card is too long to keep with it.");
    this.db.transaction(() => {
      if (kept) this.db.prepare(`UPDATE cards SET kept = ? WHERE id = ?`).run(kept.text.trim() || Object.keys(kept.rows).length ? json : null, c.id);
      if (later === (c.later_at !== null)) return;
      this.db.prepare(`UPDATE cards SET later_at = ?, later_by = ? WHERE id = ?`).run(later ? this.now() : null, later ? by : null, c.id);
      this.log("card", later ? `“${c.title}” is in For later` : `“${c.title}” is back in the inbox`, by, { task: c.task_id, card: c.id });
    })();
    return this.card(c.id)!;
  }

  finishAnswer(id: string, attempt: string, answer: string, kind: string, to: string | null, delivery: string, by: Actor): Card | null {
    const c = this.mustCard(id);
    const r = this.db
      .prepare(`UPDATE cards SET state = 'answered', answer = ?, answer_kind = ?, answered_at = ?, answer_to = ?, answer_delivery = ?, send_error = NULL, unsure_at = NULL WHERE id = ? AND attempt = ? AND state = 'sending'`)
      .run(answer, kind, this.now(), to, delivery, c.id, attempt);
    if (!r.changes) return null;
    this.log("answer", `Answered “${c.title}”: ${answer.slice(0, 300)}${to ? ` (to ${to}${delivery === "queued" ? ", queued" : delivery === "unknown" ? ", you said it arrived" : ""})` : ""}`, by, { task: c.task_id, card: c.id });
    this.resolve(`answer:${c.id}`);
    this.resolve(`ask:${c.id}`);
    return this.card(c.id)!;
  }
  /** Step 2, failed for sure (bb said no): the card is open again, with the reason shown on it. */
  failAnswer(id: string, attempt: string, error: string) {
    const c = this.mustCard(id);
    const r = this.db.prepare(`UPDATE cards SET state = 'open', sending_at = NULL, send_error = ?, pending_answer = NULL, pending_kind = NULL, pending_to = NULL, unsure_at = NULL WHERE id = ? AND attempt = ? AND state = 'sending'`).run(error.slice(0, 2000), c.id, attempt);
    if (r.changes) this.log("error", `Answer to “${c.title}” didn't go out: ${error.slice(0, 300)}`, "desk", { task: c.task_id, card: c.id });
  }
  /** Step 2, outcome unknown (bb didn't confirm in time, or Desk restarted mid-send): it may have arrived. The card
   *  stays out of reach of a second answer until the user says whether it arrived. */
  markUnsure(id: string, attempt: string, error: string): boolean {
    const c = this.mustCard(id);
    const r = this.db.prepare(`UPDATE cards SET unsure_at = ?, send_error = ? WHERE id = ? AND attempt = ? AND state = 'sending' AND unsure_at IS NULL`).run(this.now(), error.slice(0, 2000), c.id, attempt);
    if (!r.changes) return false;
    this.log("error", `Answer to “${c.title}” may or may not have arrived: ${error.slice(0, 300)}`, "desk", { task: c.task_id, card: c.id });
    this.problem(`answer:${c.id}`, `Not sure whether your answer to “${c.title}” arrived`, `${error}\nOn the card: look in its chat, then tap "It arrived" or "It didn't arrive".`);
    return true;
  }
  /** Sends that never finished (Desk restarted, bb hung): unsure, not reopened. */
  recoverSending(olderThanMs: number): string[] {
    const rows = this.db.prepare(`SELECT id, attempt FROM cards WHERE state = 'sending' AND unsure_at IS NULL AND sending_at < ?`).all(this.now() - olderThanMs) as { id: string; attempt: string | null }[];
    const ids: string[] = [];
    for (const r of rows) {
      if (!r.attempt) this.db.prepare(`UPDATE cards SET attempt = ? WHERE id = ?`).run(newId("try"), r.id);
      const at = r.attempt ?? this.mustCard(r.id).attempt!;
      if (this.markUnsure(r.id, at, `Sending the answer didn't finish (Desk or bb restarted, or bb didn't answer for ${Math.round(olderThanMs / 60_000)} minutes). It may have reached the chat.`)) ids.push(r.id);
    }
    return ids;
  }
  /** The user says whether an unsure answer arrived: yes → answered; no → open again for a new answer. */
  resolveUnsure(id: string, arrived: boolean, by: Actor): Card {
    const c = this.mustCard(id);
    if (c.state !== "sending" || !c.unsure_at || !c.attempt) throw new Conflict("This card has no answer whose arrival is unclear.");
    if (arrived) return this.finishAnswer(c.id, c.attempt, c.pending_answer ?? "", c.pending_kind ?? "text", c.pending_to, "unknown", by)!;
    this.db.prepare(`UPDATE cards SET state = 'open', sending_at = NULL, send_error = NULL, attempt = NULL, pending_answer = NULL, pending_kind = NULL, pending_to = NULL, unsure_at = NULL WHERE id = ?`).run(c.id);
    this.log("answer", `You said your answer to “${c.title}” didn't arrive; the card is open again.`, by, { task: c.task_id, card: c.id });
    this.resolve(`answer:${c.id}`);
    return this.card(c.id)!;
  }
  /** A message about an answer Desk handled itself that couldn't be delivered yet. */
  setNotify(id: string, to: string | null, text: string | null) {
    this.db.prepare(`UPDATE cards SET notify_to = ?, notify_text = ? WHERE id = ?`).run(to, text, id);
  }
  pendingNotifies(): { id: string; notify_to: string; notify_text: string }[] {
    return this.db.prepare(`SELECT id, notify_to, notify_text FROM cards WHERE notify_to IS NOT NULL`).all() as { id: string; notify_to: string; notify_text: string }[];
  }

  /** The user's "For later" list, last put there first: open cards that aren't counted as waiting and don't come up with Next. */
  later(): (Card & { task: TaskRow })[] {
    const rows = (this.db.prepare(`SELECT * FROM cards WHERE later_at IS NOT NULL AND (state = 'open' OR (state = 'sending' AND unsure_at IS NOT NULL)) ORDER BY later_at DESC, id`).all() as CardRow[]).map(toCard);
    return rows.map((c) => ({ ...c, task: this.task(c.task_id)! }));
  }
  /** How many of a task's open cards wait for the user in the inbox (those in For later don't, nor those waiting for a reply). */
  waitingOf(taskId: string): number {
    return this.cardsOf(taskId).filter((c) => c.later_at === null && !this.withAgent(c.id)).length;
  }
  /** Does this open card wait only for its agent's reply to what the user wrote on it? */
  withAgent(cardId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM cards c WHERE c.id = ? AND ${WITH_AGENT}`).get(cardId);
  }
  /** Cards that wait only for a reply, last written first: not counted, not in Next, back in the inbox with the reply. */
  asked(): (Card & { task: TaskRow })[] {
    const rows = (this.db.prepare(`SELECT c.* FROM cards c WHERE c.later_at IS NULL AND ${WITH_AGENT} ORDER BY (SELECT MAX(at) FROM asks WHERE card_id = c.id) DESC, c.id`).all() as CardRow[]).map(toCard);
    return rows.map((c) => ({ ...c, task: this.task(c.task_id)! }));
  }

  /** The open cards waiting for the user in the inbox (not those in For later or waiting for a reply), in their order. */
  inbox(): (Card & { task: TaskRow })[] {
    // A card being sent is out of the inbox; it comes back if the send fails (open) or bb doesn't confirm (unsure).
    const rows = (this.db.prepare(`SELECT c.* FROM cards c WHERE c.later_at IS NULL AND (c.state = 'open' OR (c.state = 'sending' AND c.unsure_at IS NOT NULL)) AND NOT ${WITH_AGENT} ORDER BY c.place`).all() as CardRow[]).map(toCard);
    return rows.map((c) => ({ ...c, task: this.task(c.task_id)! }));
  }

  // -------------------------------------------------------------- what the user writes on a card, and the replies
  asks(cardId: string): AskRow[] {
    return this.db.prepare(`SELECT * FROM asks WHERE card_id = ? ORDER BY rowid`).all(cardId) as AskRow[];
  }
  ask(id: string): AskRow | undefined {
    return this.db.prepare(`SELECT * FROM asks WHERE id = ?`).get(id) as AskRow | undefined;
  }
  /** Messages whose reply is still looked for. On a card that is over, for two days. */
  pendingAsks(): AskRow[] {
    return this.db.prepare(`SELECT a.* FROM asks a JOIN cards c ON c.id = a.card_id WHERE a.status IN ('sent','unsure') AND (c.state IN ('open','sending') OR a.at > ?) ORDER BY a.at`).all(this.now() - 2 * 86_400_000) as AskRow[];
  }
  /** Replies the user hasn't looked at yet, on cards still open. */
  unseenAnswers(): AskRow[] {
    return this.db.prepare(`SELECT a.* FROM asks a JOIN cards c ON c.id = a.card_id WHERE a.status = 'answered' AND a.seen_at IS NULL AND c.state IN ('open','sending') ORDER BY a.answered_at`).all() as AskRow[];
  }
  /** `again`: the message this one repeats (it didn't get through); the old one is no longer shown or waited for. */
  beginAsk(cardId: string, txt: string, again?: string): AskRow {
    return this.db.transaction(() => {
      const c = this.mustCard(cardId);
      if (c.state !== "open") throw new Conflict(c.state === "answered" ? `This card was already answered (“${(c.answer ?? "").slice(0, 120)}”).` : c.state === "closed" ? `This card was taken back${c.closed_note ? `: ${c.closed_note}` : ""}.` : "This card is being answered right now.");
      const s = text(txt, "The message", MAX_WRITTEN);
      if (!s) throw new Invalid("The message is empty.");
      if (this.db.prepare(`SELECT 1 FROM asks WHERE card_id = ? AND status = 'sending'`).get(c.id)) throw new Conflict("Another message on this card is being sent right now.");
      if (again) {
        const r = this.db.prepare(`UPDATE asks SET status = 'resent' WHERE id = ? AND card_id = ? AND (status = 'failed' OR (status = 'sent' AND stuck IS NOT NULL))`).run(again, c.id);
        if (!r.changes) throw new Conflict("That message got through after all, so it isn't sent again.");
      }
      const id = newId("ask");
      this.db.prepare(`INSERT INTO asks (id, card_id, text, at, status, sending_at) VALUES (?, ?, ?, ?, 'sending', ?)`).run(id, c.id, s, this.now(), this.now());
      return this.ask(id)!;
    })();
  }
  /** The chat it is being sent to, before it is sent: so one cut off can be looked up there. */
  askTo(id: string, threadId: string) {
    this.db.prepare(`UPDATE asks SET thread_id = ? WHERE id = ?`).run(threadId, id);
  }
  askSent(id: string, threadId: string, delivery: string) {
    const r = this.db.prepare(`UPDATE asks SET status = 'sent', thread_id = ?, delivery = ?, error = NULL WHERE id = ? AND status IN ('sending','unsure')`).run(threadId, delivery, id);
    if (!r.changes) return;
    const a = this.ask(id)!;
    const c = this.card(a.card_id)!;
    this.log("ask", `Written on “${c.title}”: ${a.text.slice(0, 300)} (to ${threadId}${delivery === "queued" ? ", queued" : ""})`, "user", { task: c.task_id, card: c.id });
    this.resolve(`ask:${c.id}`);
  }
  /** bb didn't confirm it: it is looked up in the chat (Desk.collectAnswers), so nobody has to guess or send it twice. */
  askUnsure(id: string, error: string) {
    this.db.prepare(`UPDATE asks SET status = 'unsure', error = ? WHERE id = ? AND status = 'sending'`).run(error.slice(0, 2000), id);
  }
  askFailed(id: string, error: string) {
    if (!this.db.prepare(`UPDATE asks SET status = 'failed', error = ? WHERE id = ? AND status IN ('sending','unsure')`).run(error.slice(0, 2000), id).changes) return;
    const a = this.ask(id)!;
    const c = this.card(a.card_id);
    this.log("error", `What you wrote on “${c?.title ?? a.card_id}” didn't go out: ${error.slice(0, 300)}`, "desk", { task: c?.task_id, card: a.card_id });
    this.problem(`ask:${a.card_id}`, `What you wrote on “${c?.title ?? a.card_id}” didn't reach its chat`, error);
  }
  /** Sends that never finished (Desk or bb restarted, bb hung): looked up in the chat; one that never got that far wasn't sent. */
  recoverAsks(olderThanMs: number): string[] {
    const rows = this.db.prepare(`SELECT id, thread_id FROM asks WHERE status = 'sending' AND COALESCE(sending_at, at) < ?`).all(this.now() - olderThanMs) as { id: string; thread_id: string | null }[];
    for (const r of rows) {
      if (r.thread_id) this.askUnsure(r.id, "Sending it didn't finish (Desk or bb restarted, or bb didn't answer).");
      else this.askFailed(r.id, "Desk was interrupted before it was sent.");
    }
    return rows.map((r) => r.id);
  }
  /** Why there is no reply, or null: all is well. True when that changed. */
  askStuck(id: string, stuck: Stuck | null, error: string | null = null): boolean {
    return !!this.db.prepare(`UPDATE asks SET stuck = ?, error = ? WHERE id = ? AND status IN ('sent','unsure') AND (stuck IS NOT ? OR error IS NOT ?)`).run(stuck, error, id, stuck, error).changes;
  }
  /** The reply. "": it was answered together with the next message, whose reply it is. */
  askAnswered(id: string, answer: string) {
    const a = this.ask(id);
    if (!a || a.status !== "sent") return;
    this.db.prepare(`UPDATE asks SET status = 'answered', answer = ?, answered_at = ?, stuck = NULL, error = NULL, seen_at = ? WHERE id = ?`).run(answer.slice(0, 40_000), this.now(), answer ? null : this.now(), id);
    const c = this.card(a.card_id);
    if (answer) this.log("ask", `Reply on “${c?.title ?? a.card_id}”: ${answer.slice(0, 300)}`, a.thread_id, { task: c?.task_id, card: a.card_id });
  }
  /** What the user wrote on a card, as an agent names it; without a name the only one. */
  private askOn(card: Card, id: string | undefined): AskRow {
    const all = this.asks(card.id).filter((a) => a.status !== "resent");
    if (!all.length) throw new Invalid(`The user hasn't written anything on card ${card.id}. To take a card back: bb desk card close ${card.id}`);
    if (!id && all.length > 1) throw new Invalid(`The user wrote more than once on this card; say which message (its id is at the end of it): ${all.map((a) => `${a.id} “${a.text.replace(/\s+/g, " ").slice(0, 60)}”`).join(", ")}`);
    const a = id ? this.asks(card.id).find((x) => x.id === id.trim()) : all[0];
    if (!a) throw new NotFound(`${id} isn't a message on card ${card.id}. There: ${all.map((x) => x.id).join(", ")}`);
    return a;
  }
  /**
   * An agent adds a reply after its turn on the message ended (what a helper found out, say). It isn't in the chat, so
   * it is kept apart too (`added`) and shown below the chat, and the card waits for the user again.
   */
  addReply(cardId: string, askId: string | undefined, txt: string, by: Actor): Card {
    const c = this.mustCard(cardId);
    const a = this.askOn(c, askId);
    const s = text(txt, "The reply", 40_000);
    if (!s) throw new Invalid("The reply is empty (--text).");
    if (a.status === "sending" || a.status === "failed" || a.status === "resent") throw new Conflict("That message didn't get through, so there is nothing to reply to.");
    if (a.status !== "answered" && !a.stuck && a.thread_id === by) throw new Conflict("Not needed yet: what you write in this turn is shown under the card by itself. This command is for a reply that comes later.");
    const both = (old: string | null) => [old, s].filter(Boolean).join("\n\n").slice(-40_000);
    this.db.prepare(`UPDATE asks SET status = 'answered', answer = ?, added = ?, answered_at = ?, stuck = NULL, error = NULL, seen_at = NULL WHERE id = ?`).run(both(a.answer), both(a.added), this.now(), a.id);
    this.log("ask", `Reply on “${c.title}”: ${s.slice(0, 300)}`, by, { task: c.task_id, card: c.id });
    return this.card(c.id)!;
  }
  /**
   * The user's words settle the card: its agent says so. The card leaves the inbox and counts as answered with those words.
   * Refused when the user answered otherwise or wrote again meanwhile, so an agent that runs this first carries nothing
   * out twice, and nothing the user no longer wants.
   */
  settle(cardId: string, askId: string | undefined, by: Actor): { card: Card; already: boolean } {
    return this.db.transaction(() => {
      const c = this.mustCard(cardId);
      const said = `“${(c.answer ?? c.pending_answer ?? "").slice(0, 200)}”`;
      if (c.state === "closed") throw new Conflict(`This card was already taken back${c.closed_note ? ` (${c.closed_note})` : ""}. The user's words still stand; your reply is kept with it.`);
      const a = this.askOn(c, askId);
      if (c.state === "answered" && c.settled_by === a.id) return { card: c, already: true };
      if (c.state !== "open") throw new Conflict(`The user has answered this card meanwhile: ${said}. That comes to its chat as a message of its own: go by it, and carry nothing out twice.`);
      const all = this.asks(c.id);
      const newer = all.slice(all.findIndex((x) => x.id === a.id) + 1).find((x) => x.status !== "answered" && x.status !== "resent");
      if (newer) throw new Conflict(`The user has written again on this card: “${newer.text.slice(0, 500)}” (${newer.id}${newer.status === "failed" ? ", which hasn't reached a chat yet" : ", on its way to its chat as a message of its own"}). The card stays open; judge it with that message. Don't carry out what it changes.`);
      // The words that led here: this message, and those right before it that got no reply of their own.
      const words: string[] = [];
      for (let i = all.findIndex((x) => x.id === a.id); i >= 0; i--) {
        const x = all[i]!;
        if (x.id !== a.id && (x.status === "failed" || x.status === "resent")) continue;
        if (x.id !== a.id && x.status === "answered" && x.answer) break;
        words.unshift(x.text);
      }
      const answer = words.join("\n\n");
      this.db.prepare(`UPDATE cards SET state = 'answered', answer = ?, answer_kind = 'text', answered_at = ?, answer_to = ?, answer_delivery = ?, settled_by = ?, send_error = NULL WHERE id = ?`).run(answer, this.now(), a.thread_id, a.delivery, a.id, c.id);
      this.log("answer", `Done with what you wrote on “${c.title}”: ${answer.slice(0, 300)}`, by, { task: c.task_id, card: c.id });
      this.resolve(`ask:${c.id}`);
      this.resolve(`answer:${c.id}`);
      return { card: this.card(c.id)!, already: false };
    })();
  }
  markSeen(cardId: string) {
    this.db.prepare(`UPDATE asks SET seen_at = ? WHERE card_id = ? AND (status = 'answered' OR stuck IS NOT NULL) AND seen_at IS NULL`).run(this.now(), cardId);
  }

  // -------------------------------------------------------------- the card's page
  pageState(cardId: string): { sent: { text: string; at: number; delivery?: string }[]; saved: unknown } {
    const r = this.db.prepare(`SELECT * FROM page_state WHERE card_id = ?`).get(cardId) as { sent: string; saved: string | null } | undefined;
    return { sent: r ? (JSON.parse(r.sent) as { text: string; at: number }[]) : [], saved: r?.saved ? JSON.parse(r.saved) : null };
  }
  savePage(cardId: string, value: unknown) {
    this.mustCard(cardId);
    const json = JSON.stringify(value ?? null);
    if (Buffer.byteLength(json, "utf8") > 16 * 1024) throw new Invalid(`Too much to keep for this page (${Math.ceil(Buffer.byteLength(json) / 1024)} KB, at most 16 KB).`);
    this.db.prepare(`INSERT INTO page_state (card_id, saved) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET saved = excluded.saved`).run(cardId, json);
  }
  /** What the user filled in on a card's own screen (kept while the card is open). */
  screenSaved(cardId: string): unknown {
    const r = this.db.prepare(`SELECT screen_saved FROM page_state WHERE card_id = ?`).get(cardId) as { screen_saved: string | null } | undefined;
    return r?.screen_saved ? JSON.parse(r.screen_saved) : null;
  }
  saveScreen(cardId: string, value: unknown) {
    this.mustCard(cardId);
    const json = JSON.stringify(value ?? null);
    if (Buffer.byteLength(json, "utf8") > 16 * 1024) throw new Invalid(`Too much to keep for this card (${Math.ceil(Buffer.byteLength(json) / 1024)} KB, at most 16 KB).`);
    this.db.prepare(`INSERT INTO page_state (card_id, screen_saved) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET screen_saved = excluded.screen_saved`).run(cardId, json);
  }
  pageSent(cardId: string, txt: string, delivery: string) {
    const cur = this.pageState(cardId).sent;
    const next = [...cur, { text: txt.length > 500 ? txt.slice(0, 500) + "…" : txt, at: this.now(), delivery }].slice(-20);
    this.db.prepare(`INSERT INTO page_state (card_id, sent) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET sent = excluded.sent`).run(cardId, JSON.stringify(next));
  }

  // -------------------------------------------------------------- schedule: dates become cards
  /** Tasks of the user's whose due moment has come, and tasks whose "back on" day has come, that have no card for it yet. */
  dueWork(now = this.now()): { due: TaskRow[]; back: TaskRow[] } {
    const open = this.tasks();
    const due = open.filter((t) => t.owner === "you" && t.due && dueMoment(t.due) <= now && t.due_carded !== t.due);
    const back = open.filter((t) => t.back_on && dueMoment(t.back_on) <= now && t.back_carded !== t.back_on);
    return { due, back };
  }
  markDueCarded(taskId: string, due: string) {
    this.db.prepare(`UPDATE tasks SET due_carded = ? WHERE id = ?`).run(due, taskId);
  }
  markBackCarded(taskId: string, back: string) {
    this.db.prepare(`UPDATE tasks SET back_carded = ? WHERE id = ?`).run(back, taskId);
  }

  counts() {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return {
      cards: one(`SELECT COUNT(*) AS n FROM cards c WHERE c.later_at IS NULL AND (c.state = 'open' OR (c.state = 'sending' AND c.unsure_at IS NOT NULL)) AND NOT ${WITH_AGENT}`),
      later: one(`SELECT COUNT(*) AS n FROM cards WHERE later_at IS NOT NULL AND (state = 'open' OR (state = 'sending' AND unsure_at IS NOT NULL))`),
      tasks: one(`SELECT COUNT(*) AS n FROM tasks WHERE state = 'open'`),
      problems: one(`SELECT COUNT(*) AS n FROM problems WHERE resolved_at IS NULL`),
      unseen: this.unseenAnswers().length,
    };
  }
}

const FIELD_LABEL: Record<string, string> = {
  title: "title",
  topic_id: "topic",
  parent_id: "inside task",
  owner: "who has it",
  priority: "priority",
  due: "due",
  back_on: "comes back on",
  stands: "where it stands",
  next_step: "next step",
  next_by: "next step by",
  waiting_for: "waiting for",
  description: "description",
  responsible: "responsible chat",
};

// ------------------------------------------------------------------ a task's notes (one field on the user's screen)
const NOTE_LINES: [RegExp, "stands" | "next" | "waiting"][] = [
  [/^(?:now|where it stands)\s*:\s*/i, "stands"],
  [/^next(?: step)?\s*:\s*/i, "next"],
  [/^waiting(?: for)?\s*:\s*/i, "waiting"],
];
/** The notes as one text: the description, then the Now / Next / Waiting for lines. */
export function composeNotes(t: { description: string | null; stands: string | null; next_step: string | null; waiting_for: string | null }): string {
  const lines = [t.stands ? `Now: ${t.stands}` : null, t.next_step ? `Next: ${t.next_step}` : null, t.waiting_for ? `Waiting for: ${t.waiting_for}` : null].filter(Boolean).join("\n");
  return [t.description?.trim() || null, lines || null].filter(Boolean).join("\n\n");
}
/** The notes back into their four fields; a field without its line is cleared. */
export function parseNotes(notes: string): { description: string | null; stands: string | null; next: string | null; waiting: string | null } {
  const out = { description: null as string | null, stands: null as string | null, next: null as string | null, waiting: null as string | null };
  const rest: string[] = [];
  for (const line of notes.replace(/\r/g, "").split("\n")) {
    const hit = NOTE_LINES.find(([re]) => re.test(line.trim()));
    if (hit && !out[hit[1]]) out[hit[1]] = line.trim().replace(hit[0], "").trim() || null;
    else rest.push(line);
  }
  out.description = rest.join("\n").trim() || null;
  return out;
}

/** Tasks: priority, then due date (none last), then most recently updated. */
export function taskOrder(a: TaskRow, b: TaskRow) {
  const p = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
  if (p) return p;
  const ad = a.due ? dueMoment(a.due) : Infinity;
  const bd = b.due ? dueMoment(b.due) : Infinity;
  if (ad !== bd) return ad < bd ? -1 : 1;
  return b.updated_at - a.updated_at;
}
