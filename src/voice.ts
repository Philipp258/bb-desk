// The voice app (Dictate & Delegate) as Desk sees it: the phone and the Mac send technical events through
// `bb desk voice ingest`; this file checks them, keeps them 90 days, and works out what the "Voice app" view shows.
// Never text: every field is on a list below, everything else is dropped, and no message of Desk about a refused
// input quotes the input (it could hold what the user said).
import { Unsure } from "./desk.js";
import { Invalid, type Store, type TaskRow } from "./store.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const VOICE = {
  /** Events older than this are deleted. */
  keepDays: 90,
  /** Both apps send `alive` once a day, also when unused; this long without anything is said. */
  quietAfter: 36 * HOUR,
  /** After this a device counts as put away: still listed with its last date, no longer a warning. */
  goneAfter: 14 * DAY,
  /** A crash can't be "resolved"; it counts as open this long. */
  crashOpen: 24 * HOUR,
  /** An open problem nothing was heard about for this long is past (the app itself keeps events 14 days). */
  openFor: 14 * DAY,
  tellAfter: 10 * MIN,
  tellSame: 24 * HOUR,
  tellEvery: 6 * HOUR,
  /** Fewer measurements than this are shown as few. */
  few: 5,
  /** A chat idle this long answers its next message later (a cold start). */
  idle: HOUR,
  /** One delivery; the apps cut theirs at 200 events and 60,000 characters. */
  maxEvents: 200,
  maxBytes: 200_000,
  /** Lost and refused events are added up over this long. */
  lostFor: 7 * DAY,
  task: "Voice app",
} as const;

// ------------------------------------------------------------------ checking what arrives
const NETS = ["mobile", "wifi", "ethernet", "vpn", "none", "other"] as const;
export const KINDS = ["request", "dictation", "message", "answer", "call", "problem", "alive"] as const;
export type Kind = (typeof KINDS)[number];
type Field = (v: unknown) => string | number | boolean | null;

const PLAIN = /^[A-Za-z0-9 ._:/~+-]{1,80}$/;
const num: Field = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e14 ? Math.round(v) : null);
const flag: Field = (v) => (typeof v === "boolean" ? v : null);
const none = (v: unknown) => v === undefined || v === null || v === "";
/** An id or a model's name: one word. */
const word: Field = (v) => (none(v) ? null : typeof v === "string" && PLAIN.test(v) && !v.includes(" ") ? v : "other");
/** One of a fixed list. */
const of = (...list: string[]): Field => (v) => (none(v) ? null : typeof v === "string" && list.includes(v) ? v : "other");
/** The kind of an error ("connection reset", "HTTP 502 bad gateway", "IOException at NoteFlow:120"): at most 6 plain
 *  words, never a sentence. Longer ones are cut only when they start as an HTTP status, which speech doesn't. */
const error: Field = (v) => {
  if (none(v)) return null;
  if (typeof v !== "string" || !PLAIN.test(v)) return "other";
  const words = v.trim().split(/\s+/);
  return words.length <= 6 ? v : /^HTTP \d{3}$/.test(words.slice(0, 2).join(" ")) ? words.slice(0, 6).join(" ") : "other";
};
/** What a problem is about: a note's id, or a short name ("live text"). */
const key: Field = (v) => (none(v) ? null : typeof v === "string" && PLAIN.test(v) && v.trim().split(/\s+/).length <= 3 ? v : "other");

const FIELDS: Record<Kind, Record<string, Field>> = {
  request: { what: of("transcribe", "refine", "jev", "bb tell", "bb read", "bb token", "tts", "live connect", "ntfy", "update", "other"), model: word, result: error, status: num, ms: num, retry: num, up: num, down: num, flow: word, request: word },
  dictation: { flow: word, model: word, format: of("flac", "wav"), audioMs: num, ms: num, parts: num, tries: num, result: of("ok", "no speech", "stopped", "failed"), error, again: flag },
  message: { flow: word, request: word, ms: num, waitMs: num, tries: num, result: error, error, handsFree: flag },
  answer: { request: word, ms: num },
  call: { ms: num, turns: num, ended: of("by hand", "end words", "silence", "error"), reconnects: num, liveModel: word },
  problem: { key, what: of("recording", "message", "call", "live text", "voice", "skills", "update", "crash", "other"), error, count: num, first: num, last: num, resolved: num, letGo: flag },
  alive: { waiting: num, queued: num },
};
type Data = Record<string, string | number | boolean>;
export type VoiceEvent = { id: string; device: string; at: number; kind: Kind; net: string | null; data: Data };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const deviceId = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v);

/** One event, or null when it can't be kept (no id, no time, a kind Desk doesn't know). */
function readEvent(raw: unknown, device: string, shift: number, now: number): VoiceEvent | null {
  if (!isObject(raw)) return null;
  const { id, at, kind } = raw;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{3,80}$/.test(id)) return null;
  if (typeof at !== "number" || !Number.isFinite(at) || !(KINDS as readonly unknown[]).includes(kind)) return null;
  const time = (t: number) => Math.min(Math.round(t + shift), now);
  const data: Data = {};
  for (const [name, check] of Object.entries(FIELDS[kind as Kind])) {
    const v = check(raw[name]);
    if (v !== null) data[name] = v;
  }
  if (kind === "problem") for (const k of ["first", "last", "resolved"]) if (typeof data[k] === "number" && data[k]) data[k] = time(data[k] as number);
  return { id, device, at: time(at), kind: kind as Kind, net: of(...NETS)(raw.net) as string | null, data };
}

// ------------------------------------------------------------------ what the view gets
export type VoiceProblem = { id: string; device: string; label: string; what: string; error: string | null; count: number; first: number; last: number; resolved: number | null; letGo: boolean; state: "open" | "resolved" | "past" };
export type VoiceDevice = { id: string; label: string; platform: string; os: string | null; app: string | null; heardAt: number; state: "ok" | "quiet" | "gone"; waiting: number; queued: number; waitingAt: number | null; dropped: number; refused: number; events: number };
export type VoiceStep = { kind: "dictation" | "message" | "answer"; n: number; typical: number | null; slowest: number | null; failed: number; message?: { waiting: number; waitingFor: number; lastTry: number } };
/**
 * A message, all its tries together. `wait`: from the user's stop until bb had it; of one still waiting, until now. `lastTry`:
 * the app didn't send that wait, so it is only the last try's time. "along": its words arrived with a later message
 * (calls send them with the next one); "past": nothing heard of it for 14 days.
 */
export type VoiceMessage = {
  state: "delivered" | "waiting" | "let go" | "along" | "past";
  wait: number;
  lastTry: boolean;
  tries: number;
  each: { at: number; ms: number | null; error: string | null; net: string | null }[];
  /** The rest of its way: the text before it, the answer and the end of the chief's turn after it. */
  text?: { ms: number | null; result: string; again: boolean } | null;
  answer?: number | null;
  chief?: { ms: number | null; status: string | null } | null;
};
/** Until the chief is done: all, and what splits it (in a call, dictated, after an hour or more without work). */
export type ChiefPart = { part: "all" | "call" | "dictated" | "idle"; n: number; typical: number | null; slowest: number | null; failed: number };
/** What Desk reads from the chief's chat: the messages that set off a turn, which turn took them, when turns start and end. */
export type ChiefEvent = { seq: number; type: string; createdAt: number; turnId: string | null; data: Record<string, unknown> };
/** Said in a call? "[voice app: call]" or "[voice app: dictated]" in front decides; older messages carry "[hands-free]" for a call. */
const inCall = (text: string) => {
  const mark = /^\s*\[voice app:\s*([a-z]+)/.exec(text);
  return mark ? mark[1] === "call" : text.includes("[hands-free]");
};
export const CHIEF_EVENTS = ["client/turn/requested", "turn/input/accepted", "turn/started", "turn/completed"] as const;
export type SpeedCell = { n: number; typical: number };
export type VoiceSpeed = { length: number; n: number; models: { model: string; mobile: SpeedCell | null; wifi: SpeedCell | null; other: SpeedCell | null }[] };
export type VoiceView = { now: number; since: number; heardAt: number | null; devices: VoiceDevice[]; problems: VoiceProblem[]; steps: VoiceStep[]; chief: ChiefPart[]; chiefError: string | null; chiefBehind: boolean; lost: { dropped: number; refused: number }; speed: VoiceSpeed[]; events: number; failed: number; intakeError: string | null; tellError: string | null; few: number };
export type VoiceRow = { n: number; id: string; device: string; label: string; at: number; kind: Kind | "chief"; net: string | null; bad: boolean; data: Data; message?: VoiceMessage };
export type VoiceFilter = { kind?: Kind | "chief"; device?: string; model?: string; length?: number; net?: "mobile" | "wifi" | "other"; bad?: boolean; since?: number; until?: number; before?: { at: number; n: number }; slowest?: boolean };

/** Upper ends of the recording lengths compared: up to 15 s, 1 min, 5 min, longer. */
export const LENGTHS = [15_000, 60_000, 300_000, Infinity];
const lengthOf = (ms: number) => LENGTHS.findIndex((x) => ms <= x);
const median = (sorted: number[]) => {
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m]! : Math.round((sorted[m - 1]! + sorted[m]!) / 2);
};
const BAD = `((kind IN ('request','message') AND COALESCE(result,'ok') != 'ok') OR (kind = 'dictation' AND result IN ('failed','other')) OR (kind = 'call' AND json_extract(data,'$.ended') = 'error') OR (kind = 'problem' AND json_extract(data,'$.resolved') IS NULL))`;
/** Written down by a later Retry: its time counts from the Retry, not from the user's stop. */
/** An answer in a call: there it is read aloud when it comes. To a dictated message it only stands in the chat, so when it
 *  reached the app says nothing about when the user had it; "Chief is done" is that time. */
const IN_CALL = `(EXISTS (SELECT 1 FROM voice_turns t WHERE t.in_call = 1 AND t.request = json_extract(voice_events.data,'$.request')) OR EXISTS (SELECT 1 FROM voice_events m WHERE m.kind = 'message' AND m.device = voice_events.device AND json_extract(m.data,'$.handsFree') = 1 AND json_extract(m.data,'$.request') = json_extract(voice_events.data,'$.request')))`;
const FIRST_TRY = `COALESCE(json_extract(data,'$.again'),0) = 0`;
const NET_GROUP = { mobile: `net = 'mobile'`, wifi: `net = 'wifi'`, other: `COALESCE(net,'other') NOT IN ('mobile','wifi')` };

type EventRow = { n: number; id: string; device: string; at: number; kind: Kind; net: string | null; data: string; bad: number };
type DeviceRow = { id: string; label: string; platform: string; os: string | null; app: string | null; heard_at: number };

export class Voice {
  constructor(private store: Store, private now: () => number = Date.now) {}
  private get db() {
    return this.store.db;
  }

  /** What `bb desk voice ingest` got. A broken envelope is refused as a whole; one bad event is left out and counted. */
  ingest(text: string): { ok: true; new: number; known: number; refused: number } {
    try {
      const r = this.take(text);
      const n = this.lost().refused;
      if (r.refused) this.store.problem("voice:events", `${n} event${n === 1 ? "" : "s"} from the voice app couldn't be kept in the last 7 days`, "They had no usable id or time, or a kind this Desk doesn't know (an app newer than Desk?). The rest was kept.");
      this.store.resolve("voice:intake");
      return r;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      this.store.problem("voice:intake", "Data from the voice app was refused", m);
      throw e;
    }
  }
  private take(text: string) {
    if (Buffer.byteLength(text) > VOICE.maxBytes) throw new Invalid(`Too much at once: at most ${VOICE.maxBytes / 1000} KB.`);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Invalid("The events aren't valid JSON."); // the parser's own message quotes the input
    }
    if (!isObject(raw)) throw new Invalid("The events have to be one JSON object (v, device, …, events).");
    if (raw.v !== 1) throw new Invalid("Unknown format version: this Desk reads v 1.");
    if (!Array.isArray(raw.events)) throw new Invalid("events is missing or isn't a list.");
    if (raw.events.length > VOICE.maxEvents) throw new Invalid(`Too many events at once: ${raw.events.length}, at most ${VOICE.maxEvents}.`);
    const now = this.now();
    // Without a usable device id the events are still kept, under a device of their own that says so.
    const device = deviceId(raw.device) ? (raw.device as string) : "unknown-device";
    // A device whose clock is wrong: its times are moved by the difference, so "2 h ago" stays true.
    const sent = num(raw.sentAt) as number | null;
    const shift = sent && Math.abs(now - sent) > 5 * MIN ? now - sent : 0;
    const short = (v: unknown, max: number) => (typeof v === "string" && PLAIN.test(v) && v.length <= max ? v : null);
    let fresh = 0;
    let known = 0;
    let refused = 0;
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO voice_devices (id, label, platform, os, app, heard_at) VALUES (?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET label=excluded.label, platform=excluded.platform, os=excluded.os, app=excluded.app, heard_at=excluded.heard_at`,
        )
        .run(device, short(raw.label, 40) ?? "Unnamed device", of("android", "mac")(raw.platform) ?? "other", short(raw.os, 20), short(raw.app, 20), now);
      const add = this.db.prepare(`INSERT INTO voice_events (device, id, at, kind, net, what, model, result, ms, data) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(device, id) DO NOTHING`);
      for (const x of raw.events as unknown[]) {
        const e = readEvent(x, device, shift, now);
        if (!e) refused++;
        else if (add.run(device, e.id, e.at, e.kind, e.net, e.data.what ?? null, e.data.model ?? null, e.data.result ?? null, e.data.ms ?? null, JSON.stringify(e.data)).changes) fresh++;
        else known++;
      }
      // The app counts what fell out since its last delivery. A batch with known events is one sent again because the
      // answer got lost: its count is already in.
      const dropped = known ? 0 : ((num(raw.dropped) as number | null) ?? 0);
      if (dropped || refused) this.db.prepare(`INSERT INTO voice_lost (device, at, dropped, refused) VALUES (?,?,?,?)`).run(device, now, dropped, refused);
    })();
    return { ok: true as const, new: fresh, known, refused };
  }
  prune() {
    this.db.prepare(`DELETE FROM voice_events WHERE at < ?`).run(this.now() - VOICE.keepDays * DAY);
    this.db.prepare(`DELETE FROM voice_lost WHERE at < ?`).run(this.now() - VOICE.lostFor);
    if (!this.lost().refused) this.store.resolve("voice:events");
    this.db.prepare(`DELETE FROM voice_turns WHERE at < ?`).run(this.now() - VOICE.keepDays * DAY);
  }

  // ---------------------------------------------------------------- until the chief is done
  private reading = false;
  /**
   * What is new in the chief's chat, some pages at a time (the first time from its start). Of a message only its
   * request id and whether it came from a call are kept, never its text. Returns whether anything changed.
   */
  async readChief(chat: string, events: (chat: string, afterSeq: number) => Promise<ChiefEvent[]>, pages = 20): Promise<boolean> {
    if (this.reading) return false;
    this.reading = true;
    let changed = false;
    try {
      const saved = this.db.prepare(`SELECT value FROM chat_meta WHERE key = 'voice_chief'`).get() as { value: string } | undefined;
      let at = saved ? (JSON.parse(saved.value) as { chat: string; seq: number; doneAt: number | null; running: boolean; behind?: boolean }) : null;
      if (at?.chat !== chat) at = { chat, seq: 0, doneAt: null, running: false, behind: true };
      const st = at;
      for (let i = 0; i < pages; i++) {
        const page = await events(chat, st.seq);
        const from = st.seq;
        const end = !page.length;
        if (end && st.behind) changed = true;
        st.behind = !end && (st.behind ?? false);
        this.db.transaction(() => {
          for (const e of page) {
            st.seq = Math.max(st.seq, e.seq);
            if (e.type === "client/turn/requested") {
              const input = Array.isArray(e.data.input) ? (e.data.input as { text?: unknown }[]) : [];
              const text = input.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
              const request = /\[request:\s*([A-Za-z0-9-]{1,40})\]/.exec(text)?.[1];
              if (request && typeof e.data.requestId === "string" && e.createdAt > this.now() - VOICE.keepDays * DAY)
                this.db.prepare(`INSERT INTO voice_turns (client, request, at, in_call, gap) VALUES (?,?,?,?,?) ON CONFLICT(client) DO NOTHING`).run(e.data.requestId, request, e.createdAt, inCall(text) ? 1 : 0, st.running ? 0 : st.doneAt === null ? null : Math.max(0, e.createdAt - st.doneAt));
            } else if (e.type === "turn/input/accepted") {
              if (e.turnId) this.db.prepare(`UPDATE voice_turns SET turn = ? WHERE client = ?`).run(e.turnId, String(e.data.clientRequestId ?? ""));
            } else if (e.type === "turn/started") st.running = true;
            else if (e.type === "turn/completed") {
              st.running = false;
              st.doneAt = e.createdAt;
              if (e.turnId && this.db.prepare(`UPDATE voice_turns SET ms = MAX(0, ? - at), status = ? WHERE turn = ? AND ms IS NULL`).run(e.createdAt, word(e.data.status) ?? "other", e.turnId).changes) changed = true;
            }
          }
          this.db.prepare(`INSERT INTO chat_meta (key, value) VALUES ('voice_chief', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(st));
        })();
        if (!page.length || st.seq === from) break;
      }
      this.store.resolve("voice:chief");
      return changed;
    } catch (e) {
      this.store.problem("voice:chief", "How long the chief takes couldn't be read from the user's chat", `${e instanceof Error ? e.message : String(e)}\nDesk tries again every minute.`);
      return true;
    } finally {
      this.reading = false;
    }
  }
  /** The user's chat isn't read to its end yet (the first time takes some minutes): the numbers will still change. */
  private chiefBehind(): boolean {
    const m = this.db.prepare(`SELECT value FROM chat_meta WHERE key = 'voice_chief'`).get() as { value: string } | undefined;
    return !m || !!(JSON.parse(m.value) as { behind?: boolean }).behind;
  }
  private chiefParts(since: number): ChiefPart[] {
    const rows = this.db.prepare(`SELECT ms, in_call, gap, status FROM voice_turns WHERE at >= ? AND ms IS NOT NULL ORDER BY ms`).all(since) as { ms: number; in_call: number; gap: number | null; status: string }[];
    const part = (name: ChiefPart["part"], list: typeof rows): ChiefPart => {
      const ms = list.filter((r) => r.status === "completed").map((r) => r.ms);
      return { part: name, n: ms.length, typical: ms.length ? median(ms) : null, slowest: ms.length ? ms[ms.length - 1]! : null, failed: list.filter((r) => r.status === "failed").length };
    };
    return [part("all", rows), part("call", rows.filter((r) => r.in_call)), part("dictated", rows.filter((r) => !r.in_call)), part("idle", rows.filter((r) => r.gap !== null && r.gap >= VOICE.idle))];
  }
  /** The chief's turns as rows like the app's events. */
  private turns(f: VoiceFilter, limit: number): { rows: VoiceRow[]; more: boolean } {
    const where = ["ms IS NOT NULL"];
    const args: number[] = [];
    if (f.since !== undefined) (where.push("at >= ?"), args.push(f.since));
    if (f.bad) where.push("status != 'completed'");
    if (f.before && !f.slowest) (where.push("(at < ? OR (at = ? AND n < ?))"), args.push(f.before.at, f.before.at, f.before.n));
    const rows = this.db.prepare(`SELECT * FROM voice_turns WHERE ${where.join(" AND ")} ORDER BY ${f.slowest ? "ms DESC, n DESC" : "at DESC, n DESC"} LIMIT ?`).all(...args, limit + 1) as { n: number; request: string; at: number; in_call: number; gap: number | null; ms: number; status: string }[];
    return { rows: rows.slice(0, limit).map((r) => ({ n: r.n, id: r.request, device: "", label: "", at: r.at, kind: "chief", net: null, bad: r.status !== "completed", data: { result: r.status, ms: r.ms, handsFree: !!r.in_call, ...(r.gap === null ? {} : { gap: r.gap }), request: r.request } })), more: !f.slowest && rows.length > limit };
  }

  /** Events the app had to drop and events Desk couldn't keep, in the last 7 days. */
  private lost(device?: string): { dropped: number; refused: number } {
    return this.db.prepare(`SELECT COALESCE(SUM(dropped),0) AS dropped, COALESCE(SUM(refused),0) AS refused FROM voice_lost WHERE at >= ? AND (? IS NULL OR device = ?)`).get(this.now() - VOICE.lostFor, device ?? null, device ?? null) as { dropped: number; refused: number };
  }
  devices(): VoiceDevice[] {
    const now = this.now();
    const alive = this.db.prepare(`SELECT at, data FROM voice_events WHERE device = ? AND kind = 'alive' ORDER BY at DESC, n DESC LIMIT 1`);
    const count = this.db.prepare(`SELECT COUNT(*) AS n FROM voice_events WHERE device = ?`);
    return (this.db.prepare(`SELECT * FROM voice_devices ORDER BY heard_at DESC`).all() as DeviceRow[]).map((d) => {
      const a = alive.get(d.id) as { at: number; data: string } | undefined;
      const x = a ? (JSON.parse(a.data) as Data) : {};
      const quiet = now - d.heard_at;
      return { id: d.id, label: d.label, platform: d.platform, os: d.os, app: d.app, heardAt: d.heard_at, state: quiet > VOICE.goneAfter ? "gone" : quiet > VOICE.quietAfter ? "quiet" : "ok", waiting: Number(x.waiting ?? 0), queued: Number(x.queued ?? 0), waitingAt: a?.at ?? null, ...this.lost(d.id), events: (count.get(d.id) as { n: number }).n };
    });
  }

  /**
   * The user removed a device from the list: everything it sent goes with it (events, problems, what was lost), so nothing
   * of it is left in the numbers. When it sends again it is back, with what it sends from then on.
   */
  remove(device: string): { events: number } {
    return this.db.transaction(() => {
      const events = this.db.prepare(`DELETE FROM voice_events WHERE device = ?`).run(device).changes;
      this.db.prepare(`DELETE FROM voice_lost WHERE device = ?`).run(device);
      this.db.prepare(`DELETE FROM voice_devices WHERE id = ?`).run(device);
      if (!this.lost().refused) this.store.resolve("voice:events");
      return { events };
    })();
  }

  /** Each problem once, as last reported: open ones whatever their age, the others since `since`. */
  problems(since: number): VoiceProblem[] {
    const now = this.now();
    const labels = new Map(this.devices().map((d) => [d.id, d.label]));
    const rows = this.db.prepare(`SELECT n, device, id, at, data FROM voice_events WHERE kind = 'problem' ORDER BY n`).all() as { n: number; device: string; id: string; at: number; data: string }[];
    const all: VoiceProblem[] = [];
    // The newest problem of each key. An event belongs to it as long as it is open, whatever its `first` says: a
    // device with a wrong clock gets its times moved anew with each delivery. One pass, however many events.
    const newest = new Map<string, VoiceProblem>();
    for (const r of rows) {
      const d = JSON.parse(r.data) as Data;
      const same = `${r.device}|${d.key ?? r.id}`;
      const resolved = typeof d.resolved === "number" && d.resolved > 0 ? d.resolved : null;
      let p = newest.get(same);
      if (!p || (p.resolved && !(typeof d.first === "number" ? d.first === p.first : resolved))) {
        const first = Number(d.first ?? resolved ?? r.at);
        p = { id: `${same}|${r.n}`, device: r.device, label: labels.get(r.device) ?? "Unnamed device", what: "other", error: null, count: 1, first, last: Number(d.last ?? first), resolved: null, letGo: false, state: "open" };
        newest.set(same, p);
        all.push(p);
      }
      if (d.what && d.what !== "other") p.what = String(d.what);
      if (d.error) p.error = String(d.error);
      if (d.count !== undefined) p.count = Number(d.count);
      p.last = Math.max(p.last, Number(d.last ?? (resolved ? 0 : r.at)));
      if (resolved) (p.resolved = resolved), (p.letGo = d.letGo === true);
    }
    for (const p of all) p.state = p.resolved ? "resolved" : now - p.last < (p.what === "crash" ? VOICE.crashOpen : VOICE.openFor) ? "open" : "past";
    return all.filter((p) => p.state === "open" || p.last >= since).sort((a, b) => Number(b.state === "open") - Number(a.state === "open") || b.last - a.last);
  }

  view(days: number): VoiceView {
    const now = this.now();
    const since = now - days * DAY;
    const devices = this.devices();
    const steps = (["dictation", "message", "answer"] as const).map((kind): VoiceStep => {
      if (kind === "message") return this.messageStep(since);
      const ms = (this.db.prepare(`SELECT ms FROM voice_events WHERE kind = ? AND at >= ? AND ms IS NOT NULL AND COALESCE(result,'ok') = 'ok' AND ${FIRST_TRY}${kind === "answer" ? ` AND ${IN_CALL}` : ""} ORDER BY ms`).all(kind, since) as { ms: number }[]).map((r) => r.ms);
      const failed = (this.db.prepare(`SELECT COUNT(*) AS n FROM voice_events WHERE kind = ? AND at >= ? AND ${BAD}`).get(kind, since) as { n: number }).n;
      return { kind, n: ms.length, typical: ms.length ? median(ms) : null, slowest: ms.length ? ms[ms.length - 1]! : null, failed };
    });
    const cells = new Map<string, number[]>();
    const rows = this.db.prepare(`SELECT model, net, ms, json_extract(data,'$.audioMs') AS audio FROM voice_events WHERE kind = 'dictation' AND result = 'ok' AND at >= ? AND ms IS NOT NULL AND model IS NOT NULL AND audio IS NOT NULL AND ${FIRST_TRY} ORDER BY ms`).all(since) as { model: string; net: string | null; ms: number; audio: number }[];
    for (const r of rows) {
      const key = `${lengthOf(r.audio)}|${r.net === "mobile" || r.net === "wifi" ? r.net : "other"}|${r.model}`;
      cells.set(key, [...(cells.get(key) ?? []), r.ms]);
    }
    const speed = LENGTHS.map((_, length): VoiceSpeed => {
      const models = [...new Set(rows.filter((r) => lengthOf(r.audio) === length).map((r) => r.model))];
      const cell = (net: string, m: string): SpeedCell | null => {
        const v = cells.get(`${length}|${net}|${m}`);
        return v ? { n: v.length, typical: median(v) } : null;
      };
      const list = models.map((model) => ({ model, mobile: cell("mobile", model), wifi: cell("wifi", model), other: cell("other", model) }));
      const count = (m: (typeof list)[number]) => (m.mobile?.n ?? 0) + (m.wifi?.n ?? 0) + (m.other?.n ?? 0);
      return { length, n: list.reduce((s, m) => s + count(m), 0), models: list.sort((a, b) => count(b) - count(a) || a.model.localeCompare(b.model)) };
    });
    const total = this.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(kind != 'problem' AND ${BAD}),0) AS bad FROM voice_events WHERE at >= ?`).get(since) as { n: number; bad: number };
    const own = this.store.problems();
    const detail = (...keys: string[]) => {
      const p = own.find((x) => keys.includes(x.key));
      return p ? `${p.what}: ${p.detail ?? "no reason given"}` : null;
    };
    return { now, since, heardAt: devices[0]?.heardAt ?? null, devices, problems: this.problems(since), steps, chief: this.chiefParts(since), chiefError: detail("voice:chief"), chiefBehind: this.chiefBehind(), lost: this.lost(), speed, events: total.n, failed: total.bad, intakeError: detail("voice:intake"), tellError: detail("voice:tell"), few: VOICE.few };
  }

  /** Every message once, whatever its number of tries, newest first; the ones still waiting are in it whatever `since`. */
  private messages(since: number): (VoiceRow & { message: VoiceMessage })[] {
    const now = this.now();
    const rows = this.db.prepare(`SELECT n, id, device, at, kind, net, data, 0 AS bad FROM voice_events WHERE kind = 'message' ORDER BY at, n`).all() as EventRow[];
    const groups = new Map<string, { r: EventRow; d: Data }[]>();
    for (const r of rows) {
      const d = JSON.parse(r.data) as Data;
      const key = `${r.device}|${d.request ?? `event ${r.n}`}`;
      const g = groups.get(key);
      if (g) g.push({ r, d });
      else groups.set(key, [{ r, d }]);
    }
    const ok = (d: Data) => (d.result ?? "ok") === "ok";
    // How the app closed a message that never got through itself: the problem it keeps under the request's name.
    const closed = new Map<string, VoiceProblem>();
    if ([...groups.values()].some((g) => !g.some((x) => ok(x.d)))) for (const p of this.problems(0)) if (p.resolved) closed.set(p.id.slice(0, p.id.lastIndexOf("|")), p);
    const labels = new Map(this.devices().map((d) => [d.id, d.label]));
    const out: (VoiceRow & { message: VoiceMessage })[] = [];
    for (const g of groups.values()) {
      // Once bb had it, it is delivered, also if a corrected clock sorts a failed try behind that.
      const { r, d } = g.filter((x) => ok(x.d)).at(-1) ?? g[g.length - 1]!;
      const end = ok(d) ? undefined : (closed.get(`${r.device}|chief:${d.request}`) ?? closed.get(`${r.device}|call:${d.request}`));
      const state = ok(d) ? "delivered" : end ? (end.letGo ? "let go" : "along") : now - r.at < VOICE.openFor ? "waiting" : "past";
      if (r.at < since && state !== "waiting") continue;
      const wait = Number(d.waitMs ?? d.ms ?? 0) + (state === "waiting" ? now - r.at : 0);
      const each = g.map((x) => ({ at: x.r.at, ms: typeof x.d.ms === "number" ? x.d.ms : null, error: ok(x.d) ? null : String(x.d.error ?? x.d.result), net: x.r.net }));
      const message: VoiceMessage = { state, wait, lastTry: d.waitMs === undefined, tries: Math.max(g.length, ...g.map((x) => Number(x.d.tries ?? 1))), each };
      out.push({ n: r.n, id: r.id, device: r.device, label: labels.get(r.device) ?? "Unnamed device", at: r.at, kind: "message", net: r.net, bad: state !== "delivered" && state !== "along", data: d, message });
    }
    return out.sort((a, b) => b.at - a.at || b.n - a.n);
  }
  private messageStep(since: number): VoiceStep {
    const all = this.messages(since);
    const done = all.filter((r) => r.message.state === "delivered" && (r.data.waitMs !== undefined || r.data.ms !== undefined));
    const ms = done.map((r) => r.message.wait).sort((a, b) => a - b);
    const waiting = all.filter((r) => r.message.state === "waiting").map((r) => r.message.wait);
    return {
      kind: "message",
      n: ms.length,
      typical: ms.length ? median(ms) : null,
      slowest: ms.length ? ms[ms.length - 1]! : null,
      failed: all.reduce((s, r) => s + r.message.each.filter((t) => t.error !== null).length, 0),
      message: { waiting: waiting.length, waitingFor: Math.max(0, ...waiting), lastTry: done.filter((r) => r.message.lastTry).length },
    };
  }
  /** Messages as rows, each with its whole way: text, tries, answer, the end of the chief's turn. */
  private messageRows(f: VoiceFilter, limit: number): { rows: VoiceRow[]; more: boolean } {
    const b = f.before;
    let all = this.messages(f.since ?? 0).filter((r) => (!f.device || r.device === f.device) && (f.until === undefined || r.at <= f.until) && (!f.bad || r.bad || r.message.each.some((t) => t.error !== null)));
    if (f.slowest) all.sort((x, y) => y.message.wait - x.message.wait || y.n - x.n);
    else if (b) all = all.filter((r) => r.at < b.at || (r.at === b.at && r.n < b.n));
    const rows = all.slice(0, limit);
    const names = (k: "flow" | "request") => JSON.stringify([...new Set(rows.map((r) => r.data[k]).filter((v) => v !== undefined))]);
    const find = (kind: string, k: "flow" | "request") => this.db.prepare(`SELECT device, ms, result, data FROM voice_events WHERE kind = ? AND json_extract(data,'$.${k}') IN (SELECT value FROM json_each(?)) ORDER BY at, n`).all(kind, names(k)) as { device: string; ms: number | null; result: string | null; data: string }[];
    const texts = new Map<string, NonNullable<VoiceMessage["text"]>>();
    for (const t of find("dictation", "flow")) {
      const d = JSON.parse(t.data) as Data;
      const key = `${t.device}|${d.flow}`;
      if (t.result === "ok" || texts.get(key)?.result !== "ok") texts.set(key, { ms: t.ms, result: t.result ?? "ok", again: d.again === true });
    }
    const answers = new Map<string, number | null>();
    for (const a of find("answer", "request")) {
      const key = `${a.device}|${(JSON.parse(a.data) as Data).request}`;
      if (!answers.has(key)) answers.set(key, a.ms);
    }
    const turns = new Map((this.db.prepare(`SELECT request, ms, status, in_call FROM voice_turns WHERE request IN (SELECT value FROM json_each(?)) ORDER BY n DESC`).all(names("request")) as { request: string; ms: number | null; status: string | null; in_call: number }[]).map((t) => [t.request, { ms: t.ms, status: t.status, in_call: t.in_call }]));
    for (const r of rows) {
      r.message.text = texts.get(`${r.device}|${r.data.flow}`) ?? null;
      const turn = turns.get(String(r.data.request));
      r.message.answer = r.data.handsFree || turn?.in_call ? (answers.get(`${r.device}|${r.data.request}`) ?? null) : null;
      r.message.chief = turn ? { ms: turn.ms, status: turn.status } : null;
    }
    return { rows, more: !f.slowest && all.length > limit };
  }

  /** The events themselves, newest first (or slowest first), a page at a time; messages (`kind`) once each, with all their tries. */
  events(f: VoiceFilter, limit = 40): { rows: VoiceRow[]; more: boolean } {
    if (f.kind === "chief") return this.turns(f, limit);
    if (f.kind === "message") return this.messageRows(f, limit);
    const where: string[] = [];
    const args: (string | number)[] = [];
    const add = (sql: string, ...v: (string | number)[]) => (where.push(sql), args.push(...v));
    if (f.kind) add(`kind = ?`, f.kind);
    if (f.kind === "answer") add(IN_CALL);
    if (f.device) add(`device = ?`, f.device);
    if (f.model) add(`model = ?`, f.model);
    if (f.net) add(NET_GROUP[f.net]);
    if (f.bad) add(BAD);
    if (f.since !== undefined) add(`at >= ?`, f.since);
    if (f.until !== undefined) add(`at <= ?`, f.until);
    if (f.length !== undefined) {
      if (f.length > 0) add(`json_extract(data,'$.audioMs') > ?`, LENGTHS[f.length - 1]!);
      if (Number.isFinite(LENGTHS[f.length])) add(`json_extract(data,'$.audioMs') <= ?`, LENGTHS[f.length]!);
    }
    if (f.slowest) add(`ms IS NOT NULL`);
    else if (f.before) add(`(at < ? OR (at = ? AND n < ?))`, f.before.at, f.before.at, f.before.n);
    const rows = this.db
      .prepare(`SELECT n, id, device, at, kind, net, data, ${BAD} AS bad FROM voice_events ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${f.slowest ? "ms DESC, n DESC" : "at DESC, n DESC"} LIMIT ?`)
      .all(...args, limit + 1) as EventRow[];
    const labels = new Map((this.db.prepare(`SELECT id, label FROM voice_devices`).all() as { id: string; label: string }[]).map((d) => [d.id, d.label]));
    return { rows: rows.slice(0, limit).map((r) => ({ n: r.n, id: r.id, device: r.device, label: labels.get(r.device) ?? "Unnamed device", at: r.at, kind: r.kind, net: r.net, bad: !!r.bad, data: JSON.parse(r.data) as Data })), more: !f.slowest && rows.length > limit };
  }

  // ---------------------------------------------------------------- telling an agent
  private lastTold(): number {
    return (this.db.prepare(`SELECT MAX(told_at) AS t FROM voice_told`).get() as { t: number | null }).t ?? 0;
  }
  /**
   * What to tell now: nothing within 6 hours of the last message; else, if some problem has been open for 10 minutes
   * and neither it nor the same kind on that device was told in the last 24 hours, everything that is open.
   */
  dueToTell(): VoiceProblem[] {
    const now = this.now();
    if (now - this.lastTold() < VOICE.tellEvery) return [];
    const open = this.problems(now).filter((p) => p.state === "open");
    const told = this.db.prepare(`SELECT 1 FROM voice_told WHERE id = ? OR (same = ? AND told_at > ?)`);
    const due = open.some((p) => now - p.first >= VOICE.tellAfter && !told.get(p.id, sameKind(p), now - VOICE.tellSame));
    return due ? open : [];
  }
  private telling = false;
  /**
   * One message to the chat responsible for the voice app's task (else the chief). It counts as told before it is
   * sent, so a restart in between never sends it twice; only a definite failure takes that back (tried again next minute).
   */
  async tell(target: (task: TaskRow | undefined) => Promise<string>, send: (thread: string, text: string) => Promise<unknown>): Promise<boolean> {
    if (this.telling) return false;
    this.telling = true;
    try {
      const list = this.dueToTell();
      if (!list.length) return false;
      const mark = this.db.prepare(`INSERT INTO voice_told (id, same, told_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET told_at = excluded.told_at`);
      const before = this.db.prepare(`SELECT id, same, told_at FROM voice_told`).all() as { id: string; same: string; told_at: number }[];
      const at = this.now();
      try {
        const to = await target(this.store.tasks().find((t) => t.title === VOICE.task));
        this.db.transaction(() => list.forEach((p) => mark.run(p.id, sameKind(p), at)))();
        await send(to, this.message(list));
        this.store.resolve("voice:tell");
        return true;
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (e instanceof Unsure) {
          this.store.problem("voice:tell", "Not sure an agent was told about the voice app's problems", `bb didn't confirm the message: ${m}. It isn't sent again by itself.`);
          return false;
        }
        this.db.transaction(() => {
          this.db.prepare(`DELETE FROM voice_told`).run();
          before.forEach((r) => mark.run(r.id, r.same, r.told_at));
        })();
        this.store.problem("voice:tell", "No agent could be told about the voice app's problems", `${m}\nDesk tries again every minute.`);
        return false;
      }
    } finally {
      this.telling = false;
    }
  }
  private message(list: VoiceProblem[]): string {
    const time = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const lines = list.slice(0, 20).map((p) => `- ${p.label}: ${p.what}, ${p.error ?? "no reason given"}, ${p.count}×, since ${time(p.first)}, last ${time(p.last)}`);
    if (list.length > 20) lines.push(`- and ${list.length - 20} more`);
    return `[Desk] The voice app reports ${list.length === 1 ? "a problem that is" : `${list.length} problems that are`} still open:\n${lines.join("\n")}\n\nThese are technical events the app sent by itself; the user may not have noticed. Everything around them: bb desk voice show, bb desk voice log --bad. Desk writes about new problems at most once in 6 hours.`;
  }
}
const sameKind = (p: VoiceProblem) => `${p.device}|${p.what}|${p.error ?? ""}`;
