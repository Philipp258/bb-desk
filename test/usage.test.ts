// Usage: counted from the files, weighed by the price list, and never a quiet zero.
import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, expect, it } from "vitest";
import { Store } from "../src/store";
import { Usage, placeName, type StoredCall, type UsageOpts } from "../src/usage";
import { claudeLimits, NotAsked, readClaudeLimits, grokLimits, grokTurns, readGrokCalls, readServices, type LimitRead } from "../src/usage-sources";
import { weigh } from "../src/usage-weight";

const H = 3_600_000, D = 24 * H;
const script = path.resolve(__dirname, "../scripts/usage-scan.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "desk-usage-test-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const NOW = new Date(2026, 4, 12, 18, 0).getTime();
const at = (h: number, m = 0) => new Date(2026, 4, 12, h, m).getTime();

const line = (id: string, session: string, t: number, u: Record<string, unknown>, model = "claude-opus-5-6") =>
  JSON.stringify({ type: "assistant", sessionId: session, cwd: "/work/x", timestamp: new Date(t).toISOString(), message: { id, model, usage: u } });
const scan = (root: string, offsets: Record<string, number> = {}, maxBytes = 1e9) =>
  JSON.parse(execFileSync(process.execPath, [script], { input: JSON.stringify({ root, since: NOW - 30 * D, offsets, maxBytes }) }).toString()) as { rows: any[][]; full: any[][]; offsets: Record<string, number>; leftBytes: number };

it("the scan counts a call once with its last numbers, splits the cache, marks helpers and full limits, and reads on", () => {
  const root = path.join(tmp, "scan");
  fs.mkdirSync(path.join(root, "p/s1/subagents"), { recursive: true });
  const f = path.join(root, "p/s1.jsonl");
  const refused = { type: "assistant", sessionId: "s1", timestamp: new Date(at(14, 40)).toISOString(), message: { id: "x", model: "<synthetic>", usage: { input_tokens: 0 } }, quotaLimits: { status: "rejected", rateLimitType: "five_hour", resetsAt: at(17) / 1000 } };
  fs.writeFileSync(f, [
    line("m1", "s1", at(10), { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 30, cache_creation: { ephemeral_1h_input_tokens: 20 }, output_tokens: 1 }),
    line("m1", "s1", at(10), { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 30, cache_creation: { ephemeral_1h_input_tokens: 20 }, output_tokens: 40 }),
    "not json \"usage\"", JSON.stringify(refused), line("m2", "s1", at(11), { input_tokens: 1, output_tokens: 2 }).slice(0, 60),
  ].join("\n"));
  fs.writeFileSync(path.join(root, "p/s1/subagents/a.jsonl"), line("m3", "s1", at(10), { input_tokens: 1, output_tokens: 2 }) + "\n");
  const a = scan(root);
  expect(a.rows.find((r) => r[0] === "m1")).toEqual(["m1", "s1", at(10), "claude-opus-5-6", 0, 5, 100, 10, 20, 40, "/work/x"]);
  expect(a.rows.find((r) => r[0] === "m3")![4]).toBe(1);
  expect(a.rows).toHaveLength(2); // the half-written line waits
  expect(a.full).toEqual([["five_hour", at(17), at(14, 40)]]);
  fs.appendFileSync(f, line("m2", "s1", at(11), { input_tokens: 1, output_tokens: 2 }).slice(60) + "\n");
  const b = scan(root, a.offsets);
  expect(b.rows.map((r) => r[0])).toEqual(["m2"]);
  expect(scan(root, { ...a.offsets, ...b.offsets }).rows).toEqual([]);
  expect(scan(root, {}, 1).leftBytes).toBeGreaterThan(0);
});

it("weighs by the price list; an unknown model has no weight instead of zero", () => {
  const c = { model: "claude-opus-5-6", fresh: 1e6, reread: 1e6, cached5m: 1e6, cached1h: 1e6, written: 1e6 };
  expect(weigh(c)).toBeCloseTo(4 + 0.2 + 5 + 8 + 20);
  expect(weigh({ ...c, model: "claude-haiku-5-5", fresh: 50_000, reread: 0, cached5m: 0, cached1h: 0, written: 0 })).toBeCloseTo(0.005);
  expect(weigh({ ...c, model: "claude-haiku-5-5", fresh: 200_000, reread: 0, cached5m: 0, cached1h: 0, written: 0 })).toBeCloseTo(0.1);
  expect(weigh({ ...c, model: "something-new" })).toBeNull();
});

it("reads Claude's limits from Claude Code's answer, or says why not", () => {
  const ok = `{"type":"system"}\n{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.22,"resetsAt":100},"seven_day":{"utilization":0.02,"resetsAt":200}}}}`;
  expect(claudeLimits(ok, 7)).toEqual([{ kind: "five_hour", used: 0.22, resets: 100_000, at: 7 }, { kind: "seven_day", used: 0.02, resets: 200_000, at: 7 }]);
  expect(claudeLimits(`{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","rateLimitType":"five_hour","resetsAt":100}}`, 7)).toEqual([{ kind: "five_hour", used: 1, resets: 100_000, at: 7 }]);
  expect(() => claudeLimits(`{"type":"result","is_error":true,"result":"Please run /login"}`, 7)).toThrow("Please run /login");
  expect(() => claudeLimits(`{"type":"result"}`, 7)).toThrow(/without saying/);
});

it("reads Grok's turns and its limit; a missing percentage is Grok's way of saying 0", async () => {
  const file = JSON.stringify({ sessionId: "g1", turns: [{ turnNumber: 1, endedAt: new Date(at(9)).toISOString(), inputTokens: 100, cachedReadTokens: 80, outputTokens: 7, costUsdTicks: 5e9, primaryModelId: "grok-4.7" }, { turnNumber: 2, endedAt: new Date(at(9)).toISOString() }] });
  expect(grokTurns(file)).toMatchObject([{ id: "grok:g1:1", fresh: 20, reread: 80, written: 7, weight: 0.5 }]);
  expect(() => grokTurns("{}")).toThrow(/another form/);
  const l = (p?: number) => JSON.stringify({ ts: new Date(at(9)).toISOString(), msg: "billing: fetched credits config", ctx: { config: { creditUsagePercent: p, currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end: new Date(at(12)).toISOString() } } } }).replace('"msg":"billing', '"msg":"billing');
  expect(grokLimits(`x\n${l(3)}\n${l(7)}\n`)).toEqual([{ kind: "weekly", used: 0.07, resets: at(12), at: at(9) }]);
  expect(grokLimits(l())[0]!.used).toBe(0);
  expect(grokLimits("nothing")).toEqual([]);
  expect(await readGrokCalls(path.join(tmp, "no-grok"), 0)).toEqual([]);
  fs.mkdirSync(path.join(tmp, "grok/sessions/p/s"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "grok/sessions/p/s/usage.json"), file);
  expect(await readGrokCalls(path.join(tmp, "grok"), 0)).toHaveLength(1);
});

it("services: a key file that can't be read shows, one without numbers says so", async () => {
  const f = path.join(tmp, "k.env");
  fs.writeFileSync(f, "ASSEMBLYAI_API_KEY=abc\nANTHROPIC_API_KEY=\"abc\"\n");
  const r = await readServices([f, path.join(tmp, "gone.env")]);
  expect(r).toMatchObject([{ name: "AssemblyAI, Anthropic API key", error: null, lines: [expect.stringMatching(/can't be asked/)] }, { name: "A key file", error: expect.stringMatching(/gone.env/) }]);
  expect(JSON.stringify(r)).not.toContain("abc");
});

// ---- the page
let s: Store, opts: UsageOpts, u: Usage, now: number, asked: number;
let limits: () => Promise<LimitRead>;
const call = (id: string, session: string, t: number, weight: number | null, more: Partial<StoredCall> = {}): StoredCall =>
  ({ id, source: "claude", session, at: t, model: "claude-opus-5-6", helper: 0, fresh: 10, reread: 80, cached5m: 0, cached1h: 0, written: 10, weight, place: "/tmp", ...more });
beforeEach(() => {
  now = NOW; asked = 0;
  s = new Store(new Database(":memory:"));
  const root = path.join(tmp, "empty");
  fs.mkdirSync(root, { recursive: true });
  limits = async () => [{ kind: "five_hour", used: 0.5, resets: at(20), at: now }];
  opts = { root, script, readers: () => ({ claude: () => (asked++, limits()) }), services: async () => [], grokCalls: async () => [] };
  u = new Usage(s, () => opts, () => now);
  u.chief = () => "thr_chief";
  const chat = s.db.prepare(`INSERT INTO chat_index (id, title, parent, job, job_name, created_at, updated_at) VALUES (?,?,?,?,?,0,0)`);
  chat.run("thr_chief", "Chief", null, null, null);
  chat.run("thr_a", "Build", "thr_chief", null, null);
  chat.run("thr_b", "Helper chat", "thr_a", null, null);
  chat.run("thr_c", "Loose", "thr_chief", null, null);
  chat.run("thr_j", "Run", "thr_chief", "auto_1", "Hourly check");
  const ses = s.db.prepare(`INSERT INTO chat_sessions (session, chat) VALUES (?,?)`);
  for (const [k, c] of [["sc", "thr_chief"], ["sa", "thr_a"], ["sb", "thr_b"], ["sl", "thr_c"], ["sj", "thr_j"]] as const) ses.run(k, c);
});

it("splits into tasks, chats and jobs that each add up to the whole", () => {
  const t = s.createTask({ title: "The app", priority: "now", responsible: "thr_a" }, "thr_a");
  s.db.prepare(`INSERT OR REPLACE INTO chats (thread_id, task_id, how, added_at) VALUES ('thr_a', ?, 'x', 0)`).run(t.id);
  // The chief is linked to a task, and the chat it started then inherited that link: neither is that task's work.
  const other = s.createTask({ title: "Something else", priority: "now" }, "thr_chief");
  s.db.prepare(`INSERT OR REPLACE INTO chats (thread_id, task_id, how, added_at) VALUES ('thr_chief', ?, 'link', 0), ('thr_c', ?, 'inherit', 0)`).run(other.id, other.id);
  u.add([call("1", "sc", at(9), 1), call("2", "sa", at(9), 2), call("3", "sb", at(10), 3, { helper: 1 }), call("4", "sl", at(10), 1), call("5", "sj", at(11), 2), call("6", "??", at(11), 1), call("7", "sa", at(11), null, { model: "new-model" })]);
  const v = u.view({ range: "today" });
  expect(v.total).toMatchObject({ weight: 10, total: 700, calls: 7 });
  expect(v.tasks.map((r) => [r.kind, r.title, r.weight])).toEqual([["task", "The app", 5], ["none", "Chats without a task", 3], ["outside", "Outside your chats", 1], ["chief", "Chief", 1]]);
  expect(v.jobs).toMatchObject([{ title: "Hourly check", weight: 2, runs: 1 }]);
  expect([...v.chats, ...v.jobs].reduce((n, r) => n + r.weight, 0)).toBe(10);
  expect(v.buckets.reduce((n, b) => n + b.weight, 0)).toBe(10);
  expect(v.tasks[0]).toMatchObject({ helpers: 3, runs: 2 });
  expect(v.tasks[2]!.chats[0]!.title).toBe("temporary folders");
  expect(v.unpriced).toEqual([{ model: "new-model", total: 100 }]);
  expect(v.uncounted).toBe(0);
  s.db.prepare(`UPDATE chat_index SET turn_at = ?`).run(at(12)); // all worked today; two of them have no call
  for (const [k, c] of [["sr", "thr_r"], ["sn", "thr_n"]]) {
    s.db.prepare(`INSERT INTO chat_index (id, title, created_at, updated_at, turn_at) VALUES (?, 'x', 0, 0, ?)`).run(c, at(12));
    s.db.prepare(`INSERT INTO chat_sessions (session, chat) VALUES (?,?)`).run(k, c);
  }
  s.db.prepare(`INSERT INTO usage_read (path, bytes) VALUES ('/x/sr.jsonl', 5)`).run(); // read, only refused calls in it: used nothing
  expect(u.view({ range: "today" }).uncounted).toBe(1);
  const p = u.view({ range: "today", part: { from: at(9), to: at(10) } });
  expect(p.total.weight).toBe(3);
  expect(p.buckets).toEqual(v.buckets);
  expect(placeName("/tmp/x/usage-run")).toBe("usage-run");
});

it("limits: a refused call means full, an ended window is unknown and not 0, days are the user's days", () => {
  u.add([call("1", "sa", at(9), 1), call("2", "sa", at(9) - 6 * D, 1), call("3", "sa", at(9) - 8 * D, 1)]);
  u.addLimits("claude", [{ kind: "five_hour", used: 0.8, resets: at(20), at: at(16) }, { kind: "seven_day", used: 0.3, resets: at(17), at: at(16) }]);
  s.db.prepare(`INSERT INTO usage_full (source, kind, resets, at) VALUES ('claude','five_hour',?,?)`).run(at(20), at(17, 30));
  const v = u.view({ range: "7" });
  expect(v.sources[0]!.limits).toMatchObject([{ label: "5 hours", used: 1, ended: false }, { label: "Week", used: null, ended: true }]);
  expect(v.full).toMatchObject([{ from: at(15), at: at(17, 30), resets: at(20) }]);
  expect(v.buckets).toHaveLength(7);
  expect(v.total.weight).toBe(2);
  expect(u.view({ range: "window" })).toMatchObject({ from: at(15) });
  now = at(21);
  expect(u.view({ range: "7" }).sources[0]!.limits[0]).toMatchObject({ used: null, ended: true });
});

it("asks for limits only after new work, not each minute, and a failure shows without hiding the rest", async () => {
  await u.read();
  expect(asked).toBe(0); // no work known: Claude isn't woken
  let grok = 0;
  opts = { ...opts, readers: () => ({ claude: () => (asked++, limits()), grok: async () => (grok++, [{ kind: "weekly", used: 0.1, resets: null, at: now }]) }) };
  u.add([call("0", "sa", now - 3 * H, 1), call("g", "sg", now - 3 * H, 1, { source: "grok" })]);
  await u.read();
  expect([asked, grok]).toEqual([0, 1]); // the first time: old work is reason enough to look at Grok, not to wake Claude
  u.add([call("1", "sa", now - 60_000, 1)]);
  await u.read();
  expect(asked).toBe(1);
  now += 10 * 60_000;
  await u.read();
  expect(asked).toBe(1); // nothing new since
  u.add([call("2", "sa", now, 1)]);
  now += 1000;
  limits = async () => { throw new Error("login expired"); };
  await u.read();
  await u.read();
  expect(asked).toBe(2);
  const v = u.view({ range: "today" });
  expect(v.sources[0]).toMatchObject({ limitError: "login expired", used: true });
  expect(v.sources[0]!.limits[0]!.used).toBe(0.5); // the old reading, with its time
  expect([...u.failed().keys()]).toEqual(["limit:claude"]);
});

it("a folder that is gone and a broken Grok file are errors on the page, not zeros", async () => {
  opts = { ...opts, root: path.join(tmp, "nowhere"), grokCalls: async () => { throw new Error("broken file"); } };
  await u.read();
  const v = u.view({ range: "today" });
  expect(v.sources.map((x) => [x.id, x.readError])).toEqual([["claude", expect.stringMatching(/doesn't exist/)], ["grok", "broken file"]]);
  expect(v.counting).toBe(false);
});

it("without Claude Code there is nothing to count, and a limit nobody allowed to ask for is said, not an error", async () => {
  opts = { ...opts, root: path.join(tmp, "nowhere"), optional: true };
  await u.read();
  expect(u.view({ range: "today" })).toMatchObject({ sources: [], counting: false });
  expect(u.failed().size).toBe(0);
  await expect(readClaudeLimits(async () => null, { on: false, model: "x" })).rejects.toThrow(NotAsked);
  limits = () => readClaudeLimits(async () => null, { on: false, model: "x" });
  u.add([call("1", "sa", now - 60_000, 1)]);
  await u.read();
  expect(u.view({ range: "today" }).sources[0]).toMatchObject({ limitError: null, limitNote: expect.stringMatching(/isn't known/) });
  expect(u.failed().size).toBe(0);
});
