// The voice app's data: what is taken in, that no text gets through, what the view says, and when an agent is told.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { Unsure } from "../src/desk";
import { Store } from "../src/store";
import { chain, messageWords, PROBLEM, verdict } from "../ui/chat/voiceWords";
import { type ChiefEvent, VOICE, Voice } from "../src/voice";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 22, 10);
let now = T0, store: Store, voice: Voice, n = 0;
beforeEach(() => {
  now = T0;
  n = 0;
  store = new Store(new Database(":memory:"));
  voice = new Voice(store, () => now);
});
const ev = (kind: string, f: object = {}, at = now) => ({ id: `abcdefgh-${++n}`, at, kind, net: "wifi", ...f });
const env = (events: unknown[], f: object = {}) => JSON.stringify({ v: 1, device: "abcdefgh1234", label: "Phone A", platform: "android", os: "17", app: "3.9.0", sentAt: now, dropped: 0, events, ...f });
const send = (events: unknown[], f: object = {}) => voice.ingest(env(events, f));
const problem = (f: object = {}, at = now) => ev("problem", { key: "m1", what: "message", error: "connection reset", count: 1, first: at, last: at, ...f }, at);

describe("taking events in", () => {
  it("stores each event once and counts known ones, also twice in one batch", () => {
    const a = ev("answer", { ms: 1000 });
    expect(send([a, a])).toEqual({ ok: true, new: 1, known: 1, refused: 0 });
    expect(send([a, ev("alive")])).toEqual({ ok: true, new: 1, known: 1, refused: 0 });
  });
  it("lets no text through: unknown fields, sentences, punctuation, wrong places", () => {
    const said = "please call my mother tomorrow about the money";
    send([
      ev("dictation", { text: said, result: said, error: said, model: said, flow: said, format: said, ms: said, extra: { said } }),
      ev("request", { what: said, result: `HTTP 400 {"error":"${said}"}`, model: "a/b" }),
      ev("problem", { key: said, what: said, error: `Crash@A:1 ${said}` }),
      ev("call", { ended: said, liveModel: said, net: said }),
    ], { label: `${said}, ${said}` });
    const all = JSON.stringify([store.db.prepare(`SELECT * FROM voice_events`).all(), store.db.prepare(`SELECT * FROM voice_devices`).all(), store.problems(true)]);
    expect(all).not.toMatch(/mother|please|money/);
  });
  it("keeps error kinds and a crash's place", () => {
    send([ev("problem", { what: "crash", error: "NullPointerException at NoteFlow:120" }), ev("request", { what: "bb tell", result: "HTTP 502 bad gateway" })]);
    const v = voice.events({}).rows.map((r) => r.data.error ?? r.data.result);
    expect(v.sort()).toEqual(["HTTP 502 bad gateway", "NullPointerException at NoteFlow:120"]);
  });
  it("refuses a broken envelope with the reason, never quoting it, and shows a problem until good data comes", () => {
    for (const bad of ["my secret words", "[]", env([], { v: 2 }), env([], { events: "my secret words" })]) {
      let m = "";
      try { voice.ingest(bad); } catch (e) { m = (e as Error).message; }
      expect(m).not.toBe("");
      expect(m).not.toContain("secret");
      expect(JSON.stringify(store.problems())).not.toContain("secret");
      expect(voice.view(7).intakeError).toBeTruthy();
    }
    send([ev("alive")]);
    expect(store.problems()).toEqual([]);
  });
  it("leaves out one bad event, keeps the rest, and says so", () => {
    expect(send([ev("alive"), { id: "x" }, null, ev("telepathy")])).toEqual({ ok: true, new: 1, known: 0, refused: 3 });
    expect(voice.view(7).lost.refused).toBe(3);
    expect(store.problems()[0]!.what).toContain("3 events");
  });
  it("keeps events without a usable device id, under a device that has none", () => {
    expect(send([ev("alive")], { device: "my secret words", label: undefined }).new).toBe(1);
    expect(voice.devices()[0]).toMatchObject({ id: "unknown-device", label: "Unnamed device" });
  });
  it("corrects a device's wrong clock and never stores the future", () => {
    send([ev("answer", { ms: 5 }, now + 2 * DAY)], { sentAt: now + 2 * DAY + HOUR });
    expect(voice.events({}).rows[0]!.at).toBe(now - HOUR);
    send([ev("answer", { ms: 5 }, now + DAY)]);
    expect(voice.events({}).rows[0]!.at).toBe(now);
  });
  it("takes at most 200 events and 200 KB at once, and says why", () => {
    expect(() => send(Array.from({ length: 201 }, () => ev("alive")))).toThrow("201, at most 200");
    expect(() => voice.ingest(env([], { pad: "x".repeat(200_000) }))).toThrow("at most 200 KB");
    expect(send(Array.from({ length: 200 }, () => ev("alive"))).new).toBe(200);
  });
  it("adds up lost and refused events over 7 days, and counts a repeated delivery once", () => {
    const a = ev("alive");
    send([a], { dropped: 300 });
    send([a], { dropped: 300 }); // its answer got lost
    send([ev("alive"), ev("telepathy")], { dropped: 0 });
    now += DAY;
    send([ev("alive")], { dropped: 5 });
    expect(voice.view(7).lost).toEqual({ dropped: 305, refused: 1 });
    expect(voice.devices()[0]).toMatchObject({ dropped: 305, refused: 1 });
    voice.prune();
    expect(store.problems().map((p) => p.key)).toEqual(["voice:events"]);
    now += 7 * DAY + 1;
    voice.prune();
    expect(voice.view(7).lost).toEqual({ dropped: 0, refused: 0 });
    expect(store.problems()).toEqual([]);
  });
  it("takes a short key with a space and cuts a long HTTP result to six words, never a sentence", () => {
    send([problem({ key: "live text", what: "live text" }), ev("request", { what: "bb tell", result: "HTTP 502 bad gateway then connection reset" }), ev("request", { what: "bb tell", result: "please call my mother tomorrow about it" })]);
    expect(voice.events({}).rows.map((r) => r.data.key ?? r.data.result)).toEqual(["other", "HTTP 502 bad gateway then connection", "live text"]);
  });
  it("deletes after 90 days", () => {
    send([ev("alive", {}, now - 89 * DAY), ev("alive", {}, now - 91 * DAY)]);
    voice.prune();
    expect(voice.events({}).rows).toHaveLength(1);
  });
});

describe("the view", () => {
  it("shows a problem once, as last reported, and that it went through", () => {
    const first = now - HOUR;
    send([problem({ first, last: first }), problem({ first, last: first + 5 * MIN, count: 3 }), problem({ first, last: first + 5 * MIN, count: 3, resolved: first + 9 * MIN })]);
    const p = voice.view(7).problems;
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ count: 3, state: "resolved", resolved: first + 9 * MIN });
  });
  it("closes a key with a bare resolved event, also when the opening one never arrived or comes later", () => {
    const first = now - HOUR;
    send([problem({ first, last: first, count: 2 }, first), ev("problem", { key: "m1", what: "message", resolved: now })]);
    send([ev("problem", { key: "lost", what: "recording", resolved: now })]);
    expect(voice.view(7).problems.map((p) => [p.what, p.state, p.count, p.error, p.first])).toEqual([["recording", "resolved", 1, null, now], ["message", "resolved", 2, "connection reset", first]]);
    // the same key again later is a new problem, not the closed one
    now += HOUR;
    send([ev("problem", { key: "m1", what: "message", error: "read timeout", count: 1 })]);
    expect(voice.view(7).problems.filter((p) => p.state === "open").map((p) => p.error)).toEqual(["read timeout"]);
  });
  it("a closing event with only key, what and last closes the open problem of that key", () => {
    const a = now - 3 * HOUR;
    send([problem({ first: a, last: a }, a), ev("problem", { key: "m1", what: "message", last: a, resolved: now })]);
    expect(voice.view(7).problems.map((p) => [p.first, p.resolved])).toEqual([[a, now]]);
  });
  it("closes a problem of a device whose clock is wrong, or was corrected in between", () => {
    const wrong = (d: number, f: object, sentLater: number) => { const at = now + d; return env([ev("problem", { key: "k", what: "message", error: "read timeout", count: 1, first: at - 30 * MIN, last: at - 30 * MIN, ...f }, at)], { sentAt: now + d + sentLater }); };
    voice.ingest(wrong(2 * HOUR, {}, 0));
    now += 20 * MIN;
    voice.ingest(env([ev("problem", { key: "k", what: "message", first: now + 2 * HOUR - 50 * MIN + 777, last: now, resolved: now + 2 * HOUR }, now + 2 * HOUR)], { sentAt: now + 2 * HOUR + 1500 }));
    expect(voice.view(7).problems.map((p) => p.state)).toEqual(["resolved"]);
    voice.ingest(env([ev("problem", { key: "j", what: "message", error: "read timeout", first: now + 2 * HOUR, last: now + 2 * HOUR }, now + 2 * HOUR), ev("problem", { key: "j", what: "message", first: now, last: now, resolved: now }, now)]));
    expect(voice.view(7).problems.map((p) => p.state)).toEqual(["resolved", "resolved"]);
    now += HOUR;
    expect(voice.dueToTell()).toEqual([]);
  });
  it("stays fast with 10,000 solved events without first", () => {
    const add = store.db.prepare(`INSERT INTO voice_events (device, id, at, kind, data) VALUES ('d', ?, ?, 'problem', ?)`);
    store.db.transaction(() => { for (let i = 0; i < 10_000; i++) add.run(`x${i}`, now, JSON.stringify({ key: `k${i % 5000}`, what: "message", resolved: now })); })();
    const t = performance.now();
    expect(voice.problems(0)).toHaveLength(5000);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  it("tells what the user let go from what went through", () => {
    send([problem(), ev("problem", { key: "m1", what: "message", resolved: now, letGo: true }), problem({ key: "b" }), ev("problem", { key: "b", what: "message", resolved: now })]);
    expect(voice.view(7).problems.map((p) => [p.state, p.letGo])).toEqual([["resolved", true], ["resolved", false]]);
    expect(voice.events({ bad: true }).rows).toHaveLength(2); // the two failures, not their endings
  });
  it("says when the waiting counts are from, also after a later delivery", () => {
    send([ev("alive", { waiting: 2, queued: 0 })]);
    const counted = now;
    now += 19 * HOUR;
    send([ev("answer", { ms: 5 })]);
    expect(voice.devices()[0]).toMatchObject({ heardAt: now, waiting: 2, waitingAt: counted });
  });
  it("keeps a Retry out of the times", () => {
    send([ev("dictation", { result: "ok", ms: 1000, audioMs: 5000, model: "a/x" }), ev("dictation", { result: "ok", ms: 90, audioMs: 5000, model: "a/x", again: true })]);
    expect(voice.view(7).steps[0]).toMatchObject({ n: 1, typical: 1000 });
    expect(voice.view(7).speed[0]!.models[0]!.wifi).toEqual({ n: 1, typical: 1000 });
  });
  it("shows an open problem whatever the period, a crash only for a day", () => {
    send([problem({ first: now - 5 * DAY, last: now - 5 * DAY }, now - 5 * DAY), problem({ key: "c", what: "crash", first: now - 2 * DAY, last: now - 2 * DAY }, now - 2 * DAY)]);
    expect(voice.view(1).problems.map((p) => p.what)).toEqual(["message"]);
    expect(voice.view(7).problems.map((p) => p.state)).toEqual(["open", "past"]);
  });
  it("tells a silent device from a healthy one", () => {
    send([ev("alive", { waiting: 2, queued: 1 })]);
    expect(voice.devices()[0]).toMatchObject({ state: "ok", waiting: 2, queued: 1 });
    now += 2 * DAY;
    expect(voice.devices()[0]!.state).toBe("quiet");
    now += 20 * DAY;
    expect(voice.devices()[0]!.state).toBe("gone");
  });
  it("gives typical and slowest of what worked, and counts what failed", () => {
    send([1000, 2000, 9000].map((ms) => ev("dictation", { result: "ok", ms, audioMs: 5000, model: "a/x" })).concat(ev("dictation", { result: "failed", ms: 60000 }), ev("dictation", { result: "no speech", ms: 1 })));
    expect(voice.view(7).steps[0]).toEqual({ kind: "dictation", n: 3, typical: 2000, slowest: 9000, failed: 1 });
  });
  it("compares models by length and network, with the count", () => {
    send([
      ...[1000, 3000].map((ms) => ev("dictation", { result: "ok", ms, audioMs: 15000, model: "a/x", net: "mobile" })),
      ev("dictation", { result: "ok", ms: 700, audioMs: 15001, model: "a/x" }),
      ev("dictation", { result: "ok", ms: 800, audioMs: 400_000, model: "a/y", net: "vpn" }),
    ]);
    const s = voice.view(7).speed;
    expect(s[0]!.models).toEqual([{ model: "a/x", mobile: { n: 2, typical: 2000 }, wifi: null, other: null }]);
    expect(s[1]!.models[0]!.wifi).toEqual({ n: 1, typical: 700 });
    expect(s[3]!.models[0]!.other).toEqual({ n: 1, typical: 800 });
    expect(voice.events({ kind: "dictation", model: "a/x", length: 0, net: "mobile" }).rows).toHaveLength(2);
    expect(voice.events({ kind: "dictation", length: 3, net: "other" }).rows).toHaveLength(1);
  });
  it("pages through events of the same moment without gaps or repeats", () => {
    send(Array.from({ length: 95 }, () => ev("alive")));
    const seen = new Set<number>();
    let before: { at: number; n: number } | undefined;
    for (let i = 0; i < 3; i++) {
      const r = voice.events({ before });
      r.rows.forEach((x) => seen.add(x.n));
      expect(r.more).toBe(i < 2);
      before = r.rows.at(-1);
    }
    expect(seen.size).toBe(95);
  });
});

describe("a message's wait, from the user's stop to delivery", () => {
  const msg = (request: string, f: object, at = now) => ev("message", { request, result: "ok", tries: 1, ...f }, at);
  const step = () => voice.view(7).steps[1]!;
  const list = (f: object = {}) => voice.events({ kind: "message", ...f }).rows;
  it("a message that waited an hour counts as an hour, once, with each try inside", () => {
    const stop = now - HOUR - MIN;
    send([
      ev("dictation", { flow: "n1", result: "ok", ms: 4000 }, stop + 4000),
      msg("r1", { flow: "n1", result: "failed", error: "connection reset", ms: 6000, waitMs: 10_000 }, stop + 10_000),
      msg("r1", { flow: "n1", result: "failed", error: "read timeout", ms: 30_000, waitMs: 20 * MIN, tries: 2 }, stop + 20 * MIN),
      msg("r1", { flow: "n1", ms: 900, waitMs: HOUR, tries: 3, handsFree: true }, stop + HOUR),
      ev("answer", { request: "r1", ms: 20_000 }, stop + HOUR + 20_000),
      msg("r2", { ms: 1000, waitMs: 5000 }), msg("r3", { ms: 1000, waitMs: 7000 }),
    ]);
    expect(step()).toEqual({ kind: "message", n: 3, typical: 7000, slowest: HOUR, failed: 2, message: { waiting: 0, waitingFor: 0, lastTry: 0 } });
    const top = list({ slowest: true })[0]!;
    expect(top).toMatchObject({ bad: false, message: { state: "delivered", wait: HOUR, tries: 3, answer: 20_000 } });
    expect(top.message!.each.map((t) => [t.ms, t.error])).toEqual([[6000, "connection reset"], [30_000, "read timeout"], [900, null]]);
    expect(messageWords(top.message!)).toBe("3 tries");
    const c = chain(top.message!, false);
    expect(c.map((r) => r.label)).toEqual(["Text", "Try 1", "Try 2", "Try 3", "Delivered", "Answer", "Chief done"]);
    expect([c[0]!.value, c[4]!.value, c[5]!.value]).toEqual(["4.0 s after your stop", "60 min after your stop", "20 s after delivery"]);
    expect(c.filter((r) => r.bad).map((r) => r.label)).toEqual(["Try 1", "Try 2"]);
    expect(list({ bad: true }).map((r) => r.data.request)).toEqual(["r1"]);
    expect(voice.events({}).rows).toHaveLength(7); // all events: every try by itself
  });
  it("the time to an answer counts calls only: to a dictated message it just stands in the chat", () => {
    send([msg("c1", { handsFree: true }), ev("answer", { request: "c1", ms: 3000 }), msg("d1", {}), ev("answer", { request: "d1", ms: 90_000 })]);
    expect(voice.view(7).steps[2]).toMatchObject({ kind: "answer", n: 1, typical: 3000, slowest: 3000 });
    expect(voice.events({ kind: "answer" }).rows.map((r) => r.data.request)).toEqual(["c1"]);
    expect(Object.fromEntries(list().map((r) => [r.data.request, r.message!.answer]))).toEqual({ c1: 3000, d1: null });
  });
  it("one not delivered waits, its time runs on, whatever the period, and nothing is all right", () => {
    send([ev("alive", { waiting: 0, queued: 0 }), msg("r1", { result: "failed", error: "DNS failure", ms: 2000, waitMs: 10 * MIN })]);
    now += 50 * MIN;
    expect(step()).toMatchObject({ n: 0, typical: null, message: { waiting: 1, waitingFor: HOUR } });
    expect(verdict(voice.view(7)).text).toBe("1 message waiting");
    expect(chain(list()[0]!.message!, false).at(-1)).toEqual({ label: "Delivered", value: "not yet, 60 min since your stop", bad: true });
    now += 2 * DAY;
    expect(voice.view(1).steps[1]!.message!.waiting).toBe(1);
    now += 13 * DAY;
    expect(list()[0]!.message!.state).toBe("past");
  });
  it("one the user let go, or whose words went with the next one in a call, no longer waits and isn't measured", () => {
    const fail = { result: "failed", error: "read timeout", ms: 1, waitMs: 1 };
    const close = (key: string, f: object = {}) => [ev("problem", { key, what: "message", error: "read timeout", first: now, last: now }), ev("problem", { key, what: "message", resolved: now, ...f })];
    send([msg("a", fail), msg("b", { ...fail, handsFree: true }), ...close("chief:a", { letGo: true }), ...close("call:b"), msg("c", { ms: 5, waitMs: 9000, tries: 2, handsFree: true })]);
    expect(list().map((r) => [r.data.request, r.message!.state])).toEqual([["c", "delivered"], ["b", "along"], ["a", "let go"]]);
    expect(step()).toMatchObject({ n: 1, typical: 9000, message: { waiting: 0 } });
    expect(chain(list()[0]!.message!, true).map((r) => r.label)).toEqual(["Text", "Earlier try", "Try 2", "Delivered", "Answer", "Chief done"]);
  });
  it("an old event without waitMs falls back to its last try and says so", () => {
    send([msg("r1", { ms: 3000, tries: 2 })]);
    expect(step()).toMatchObject({ n: 1, typical: 3000, message: { lastTry: 1 } });
    expect(messageWords(list()[0]!.message!)).toBe("2 tries, last try only");
    expect(chain(list()[0]!.message!, false).find((r) => r.label === "Delivered")!.value).toBe("3.0 s (last try only)");
  });
  it("keeps devices apart, pages without repeats, and once delivered stays delivered", () => {
    send([msg("r1", { ms: 1, waitMs: 1 }, now - 1000), msg("r1", { result: "failed", ms: 1, waitMs: 1 })]);
    send([msg("r1", { result: "failed", ms: 1, waitMs: 1 })], { device: "other-device" });
    expect(list().map((r) => r.message!.state).sort()).toEqual(["delivered", "waiting"]);
    send(Array.from({ length: 60 }, (_, i) => msg(`p${i}`, { ms: 1, waitMs: 1 })));
    const a = voice.events({ kind: "message" });
    const b = voice.events({ kind: "message", before: a.rows.at(-1) });
    expect([a.more, b.more, new Set([...a.rows, ...b.rows].map((r) => r.n)).size]).toEqual([true, false, 62]);
  });
});

describe("telling an agent", () => {
  const sent: { to: string; text: string }[] = [];
  const run = (fail?: Error) => voice.tell(async (t) => t?.responsible ?? "thr_chief", async (to, text) => { if (fail) throw fail; sent.push({ to, text }); });
  beforeEach(() => void (sent.length = 0));

  it("waits 10 minutes, tells everything open once, to the task's chat, and not what was resolved", async () => {
    store.createTask({ title: VOICE.task, priority: "now", responsible: "thr_voice" }, "t");
    send([problem(), problem({ key: "ok", error: "read timeout", resolved: now })]);
    expect(await run()).toBe(false);
    now += 9 * MIN;
    send([problem({ key: "m2", what: "recording", error: "HTTP 429" })]);
    now += MIN;
    expect(await run()).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("thr_voice");
    expect(sent[0]!.text).toMatch(/^\[Desk\] The voice app reports 2 problems/);
    expect(sent[0]!.text).not.toContain("read timeout");
    for (let i = 0; i < 40; i++) { now += HOUR; expect(await run()).toBe(false); }
  });
  it("goes to the chief without the task; the same kind stays quiet for 24 hours, at most one message in 6", async () => {
    send([problem()]);
    now += 10 * MIN;
    expect(await run()).toBe(true);
    expect(sent[0]!.to).toBe("thr_chief");
    now += HOUR;
    send([problem({ key: "same" }), problem({ key: "new", error: "TLS error" })]);
    now += 4 * HOUR;
    expect(await run()).toBe(false); // within 6 hours
    now += HOUR;
    expect(await run()).toBe(true); // the new kind
    now += 7 * HOUR;
    send([problem({ key: "again", error: "TLS error" })]);
    now += HOUR;
    expect(await run()).toBe(false); // same kind, told 8 hours ago
    now += 17 * HOUR;
    expect(await run()).toBe(true);
  });
  it("tries again after a definite failure, not after an unclear one, and shows both", async () => {
    send([problem()]);
    now += 10 * MIN;
    expect(await run(new Error("HTTP 500"))).toBe(false);
    expect(voice.view(7).tellError).toContain("No agent");
    expect(await run()).toBe(true);
    expect(voice.view(7).tellError).toBeNull();
    now += DAY;
    send([problem({ key: "z", error: "TLS error" })]);
    now += 10 * MIN;
    expect(await run(new Unsure("no answer"))).toBe(false);
    expect(voice.view(7).tellError).toContain("Not sure");
    now += DAY;
    expect(await run()).toBe(false);
  });
});

describe("until the chief is done", () => {
  let seq = 0;
  const log: ChiefEvent[] = [];
  const add = (type: string, at: number, data: object = {}, turnId: string | null = null) => void log.push({ seq: ++seq, type, createdAt: at, turnId, data: data as Record<string, unknown> });
  const message = (client: string, text: string, at: number) => add("client/turn/requested", at, { requestId: client, input: [{ type: "text", text }] });
  const read = () => voice.readChief("thr_chief", async (_c, after) => log.filter((e) => e.seq > after).slice(0, 3));
  beforeEach(() => ((seq = 0), (log.length = 0)));

  it("measures from the message to the end of its own turn, with the pause before it, and keeps no text", async () => {
    const t = T0 - 5 * HOUR;
    message("job", "a job's prompt", t - 10 * MIN);
    add("turn/started", t - 9 * MIN, {}, "t0");
    add("turn/completed", t - 8 * MIN, { status: "completed" }, "t0");
    message("a", "[hands-free] my secret words [request: r1]", t);
    add("turn/started", t + 1, {}, "t1");
    add("turn/input/accepted", t + 2, { clientRequestId: "a" }, "t1");
    message("b", "more secret words\n[request: r2]", t + 5000); // came while it worked
    add("turn/completed", t + 12_000, { status: "completed" }, "t1");
    add("turn/started", t + 12_001, {}, "t2");
    add("turn/input/accepted", t + 12_002, { clientRequestId: "b" }, "t2");
    await read();
    expect(voice.view(7).chief[0]).toMatchObject({ n: 1, typical: 12_000 }); // the second still works
    add("turn/completed", t + 35_000, { status: "completed" }, "t2");
    message("c", "[request: r3]", t + 2 * HOUR);
    add("turn/started", t + 2 * HOUR, {}, "t3");
    add("turn/input/accepted", t + 2 * HOUR, { clientRequestId: "c" }, "t3");
    add("turn/completed", t + 2 * HOUR + 9000, { status: "failed" }, "t3");
    await read();
    await read();
    const rows = voice.events({ kind: "chief" }).rows;
    expect(rows.map((r) => [r.data.request, r.data.ms, r.data.handsFree, r.data.gap, r.bad])).toEqual([["r3", 9000, false, 2 * HOUR - 35_000, true], ["r2", 30_000, false, 0, false], ["r1", 12_000, true, 8 * MIN, false]]);
    expect(voice.view(7).chief.map((p) => [p.part, p.n, p.typical, p.failed])).toEqual([["all", 2, 21_000, 1], ["call", 1, 12_000, 0], ["dictated", 1, 30_000, 1], ["idle", 0, null, 1]]);
    expect(JSON.stringify(store.db.prepare(`SELECT * FROM voice_turns`).all()) + JSON.stringify(store.db.prepare(`SELECT * FROM chat_meta`).all())).not.toContain("secret");
  });
  it("tells calls from dictated messages, in the new form and the old", async () => {
    message("a", "[voice app: call] [request: n1] hello there", T0 - 6000);
    message("b", "[voice app: dictated] [request: n2] the mark [hands-free] is only a word here", T0 - 5000);
    message("c", "hello there\n\n[hands-free] [via link] [request: o1]", T0 - 4000);
    message("d", "hello there\n\n[via link] [request: o2]", T0 - 3000);
    await read();
    expect(store.db.prepare(`SELECT request, in_call FROM voice_turns ORDER BY n`).raw().all()).toEqual([["n1", 1], ["n2", 0], ["o1", 1], ["o2", 0]]);
  });
  it("shows a failed read and goes on from where it was", async () => {
    await voice.readChief("thr_chief", async () => { throw new Error("bb didn't answer"); });
    expect(voice.view(7).chiefError).toContain("didn't answer");
    message("a", "[request: r1]", T0 - HOUR);
    await voice.readChief("thr_chief", async (_c, after) => log.filter((e) => e.seq > after), 1);
    expect(voice.view(7)).toMatchObject({ chiefError: null, chiefBehind: true }); // one page read, the end not seen
    await read();
    expect(voice.view(7).chiefBehind).toBe(false);
    message("b", "[request: r2]", T0);
    await voice.readChief("thr_chief", async (_c, after) => log.filter((e) => e.seq > after), 1);
    expect(voice.view(7).chiefBehind).toBe(false); // caught up once: a new message is not "behind"
  });
});

describe("the words", () => {
  it("never says all right while something is open, silent, waiting or lost", () => {
    const say = () => verdict(voice.view(7)).text;
    const real = Date.now(); // ago() uses the real clock
    now = real;
    expect(say()).toBe("No device sends data");
    send([ev("alive", { waiting: 0, queued: 0 })]);
    expect(say()).toBe("All right");
    send([ev("alive")], { dropped: 2 });
    expect(say()).toBe("2 events lost in 7 days");
    send([ev("alive", { waiting: 2, queued: 1 })]);
    expect(say()).toBe("2 recordings, 1 message waiting");
    store.db.prepare(`UPDATE voice_devices SET heard_at = ?`).run(real - 3 * DAY);
    expect(say()).toBe("Phone A silent for 3 d");
    send([problem()]);
    expect(say()).toBe("1 open problem");
  });
  it("names what went wrong", () => {
    expect([PROBLEM.voice, PROBLEM["live text"], PROBLEM.skills]).toEqual(["Reply not read by the voice model", "Live text broke off", "Skills not installed in bb"]);
  });
});

describe("removing a device", () => {
  it("takes its events, problems and losses along, leaves the others, and it is back when it sends again", () => {
    send([ev("alive")]);
    const other = { device: "unnamed-9999", label: "Mac" };
    send([problem(), ev("answer", { ms: 5 }), { bad: 1 }], other);
    expect(voice.view(7)).toMatchObject({ events: 3, lost: { refused: 1 } });
    expect(voice.devices().find((d) => d.id === other.device)?.events).toBe(2);
    expect(voice.remove(other.device)).toEqual({ events: 2 });
    expect(voice.view(7)).toMatchObject({ events: 1, problems: [], lost: { refused: 0 } });
    expect(store.problems().some((p) => p.key === "voice:events")).toBe(false);
    expect(voice.devices().map((d) => d.label)).toEqual(["Phone A"]);
    expect(voice.remove(other.device)).toEqual({ events: 0 });
    send([ev("alive")], other);
    expect(voice.devices().find((d) => d.id === other.device)?.events).toBe(1);
  });
});
