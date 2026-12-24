// What Desk asks outside its own database for the usage page: how full Claude's and Grok's limits are, Grok Build's own
// files, and what pay-per-use services say was spent. Every reader throws with a plain reason when it can't.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { StoredCall } from "./usage.js";

export type Source = "claude" | "grok";
/** `window`: the provider has a 5-hour limit. */
export const SOURCES: { id: Source; name: string; window: boolean }[] = [
  { id: "claude", name: "Claude", window: true },
  { id: "grok", name: "Grok", window: false },
];
/** The limit can't be read without something the user has not allowed. */
export class NotAsked extends Error {}
/** used: 0 to 1. */
export type LimitRead = { kind: string; used: number; resets: number | null; at: number }[];

type Ran = { code: number | null; out: string; err: string };
function sh(cmd: string, args: string[], o: { cwd: string; env?: NodeJS.ProcessEnv; ms: number; signal?: NodeJS.Signals }): Promise<Ran> {
  return new Promise((ok, no) => {
    // Its own process group, so that ending it ends what it started too.
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? process.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let out = "", err = "";
    const kill = (s: NodeJS.Signals) => { try { process.kill(-p.pid!, s); } catch { /* already gone */ } };
    const t = setTimeout(() => (kill(o.signal ?? "SIGKILL"), setTimeout(() => kill("SIGKILL"), 2000).unref()), o.ms);
    p.stdout.on("data", (b: Buffer) => (out += out.length < 2_000_000 ? b.toString() : ""));
    p.stderr.on("data", (b: Buffer) => (err += err.length < 4000 ? b.toString() : ""));
    p.on("error", (e) => (clearTimeout(t), no((e as NodeJS.ErrnoException).code === "ENOENT" ? new Error(`the program ${cmd} isn't installed where Desk runs`) : e)));
    p.on("close", (code) => (clearTimeout(t), ok({ code, out, err })));
  });
}
const emptyDir = () => fs.mkdtemp(path.join(os.tmpdir(), "desk-usage-"));

// ------------------------------------------------------------------ Claude
/** From the lines `claude -p --output-format stream-json` prints: how full Anthropic says each window is. */
export function claudeLimits(out: string, at: number): LimitRead {
  let said = "";
  for (const line of out.split("\n")) {
    if (!line.startsWith("{")) continue;
    let j: { type?: string; is_error?: boolean; result?: string; rate_limit_info?: { status?: string; rateLimitType?: string; resetsAt?: number; unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> } };
    try { j = JSON.parse(line) as typeof j; } catch { continue; }
    if (j.type === "result" && j.is_error) said = String(j.result ?? "");
    const i = j.type === "rate_limit_event" ? j.rate_limit_info : undefined;
    if (!i) continue;
    const w = Object.entries(i.unifiedWindows ?? {}).filter(([, v]) => typeof v?.utilization === "number");
    if (w.length) return w.map(([kind, v]) => ({ kind, used: v.utilization!, resets: v.resetsAt ? v.resetsAt * 1000 : null, at }));
    if (i.status === "rejected" && i.rateLimitType) return [{ kind: i.rateLimitType, used: 1, resets: i.resetsAt ? i.resetsAt * 1000 : null, at }];
  }
  throw new Error(said || "Claude Code answered without saying how full the limits are");
}
/**
 * Two ways. bb reads the plan's usage itself when the sign-in allows it (free). A long-lived token (`claude
 * setup-token`) doesn't; then Desk, if its settings allow it, lets Claude Code make one tiny call with the smallest model (about 1,000 tokens)
 * and reads what Anthropic reports with the answer.
 */
export async function readClaudeLimits(viaBb: () => Promise<LimitRead | null>, call: { on: boolean; model: string }): Promise<LimitRead> {
  let why = "";
  try {
    const r = await viaBb();
    if (r?.length) return r;
  } catch (e) {
    why = e instanceof Error ? e.message : String(e);
  }
  if (!call.on) throw new NotAsked(`isn't known: bb can't read it with this sign-in${why ? ` (${why})` : ""}. A setting of Desk lets Claude Code ask for it with one tiny call`);
  const cwd = await emptyDir();
  try {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // the subscription's limits are asked for; a key would be billed and has none
    const r = await sh("claude", ["-p", "ok", "--model", call.model, "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--system-prompt", "Reply with ok."], { cwd, env, ms: 60_000 });
    if (!r.out.trim()) throw new Error(`Claude Code didn't answer (${r.code ?? "stopped after a minute"}): ${r.err.trim().slice(0, 300) || "no reason given"}`);
    return claudeLimits(r.out, Date.now());
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ Grok Build
type GrokTurn = { turnNumber: number; endedAt: string; inputTokens?: number; outputTokens?: number; cachedReadTokens?: number; cacheCreationTokens?: number; costUsdTicks?: number; primaryModelId?: string };
/** One session's usage.json: a call per turn. Its input count includes what was reread; the weight is Grok's own cost. */
export function grokTurns(text: string): StoredCall[] {
  const j = JSON.parse(text) as { sessionId?: string; turns?: GrokTurn[] };
  if (!j.sessionId || !Array.isArray(j.turns)) throw new Error("Grok's usage file has another form than Desk knows");
  return j.turns
    .filter((t) => (t.inputTokens ?? 0) + (t.outputTokens ?? 0) > 0)
    .map((t) => {
      const reread = t.cachedReadTokens ?? 0, cached = t.cacheCreationTokens ?? 0;
      return { id: `grok:${j.sessionId}:${t.turnNumber}`, source: "grok" as const, session: j.sessionId!, at: Date.parse(t.endedAt), model: t.primaryModelId ?? "grok", helper: 0, fresh: Math.max(0, (t.inputTokens ?? 0) - reread - cached), reread, cached5m: cached, cached1h: 0, written: t.outputTokens ?? 0, weight: typeof t.costUsdTicks === "number" ? t.costUsdTicks / 1e10 : null };
    });
}
/** Every turn Grok Build noted since then; nothing when it isn't installed. */
export async function readGrokCalls(home: string, since: number): Promise<StoredCall[]> {
  const root = path.join(home, "sessions");
  const dirs = async (d: string) => (await fs.readdir(d, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name));
  let projects: string[];
  try { projects = await dirs(root); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
  const out: StoredCall[] = [];
  for (const p of projects)
    for (const s of await dirs(p)) {
      const f = path.join(s, "usage.json");
      let st;
      try { st = await fs.stat(f); } catch { continue; } // a session without an answer has none
      if (st.mtimeMs >= since) out.push(...grokTurns(await fs.readFile(f, "utf8")).filter((c) => c.at >= since));
    }
  return out;
}
/** The newest line in Grok's own log saying how much of the plan is used. */
export function grokLimits(log: string): LimitRead {
  const line = log.split("\n").reverse().find((l) => l.includes('"billing: fetched credits config"'));
  if (!line) return [];
  const j = JSON.parse(line) as { ts: string; ctx?: { config?: { creditUsagePercent?: number; currentPeriod?: { type?: string; end?: string } } } };
  const c = j.ctx?.config;
  if (!c?.currentPeriod) return [];
  const kind = /WEEKLY/.test(c.currentPeriod.type ?? "") ? "weekly" : /MONTHLY/.test(c.currentPeriod.type ?? "") ? "monthly" : "plan";
  // Grok leaves the percentage out while it is 0.
  return [{ kind, used: (c.creditUsagePercent ?? 0) / 100, resets: c.currentPeriod.end ? Date.parse(c.currentPeriod.end) : null, at: Date.parse(j.ts) }];
}
async function tail(file: string, bytes: number): Promise<string> {
  const h = await fs.open(file, "r");
  try {
    const { size } = await h.stat();
    const n = Math.min(size, bytes);
    const b = Buffer.alloc(n);
    await h.read(b, 0, n, size - n);
    return b.toString("utf8");
  } finally {
    await h.close();
  }
}
/** Grok shows its limit only on its own screen, and asks for it when that opens: Desk opens it for a few seconds in an
 *  empty folder (no message, no model call) and reads the answer from Grok's log. `usedAt`: the last work with Grok. */
export async function readGrokLimits(home: string, usedAt: number): Promise<LimitRead> {
  const log = path.join(home, "logs", "unified.jsonl");
  const now = async () => grokLimits(await tail(log, 8 << 20));
  const before = await now().catch(() => [] as LimitRead);
  if (before[0] && before[0].at > usedAt) return before;
  const cwd = await emptyDir();
  try {
    const open = `stty cols 110 rows 50; exec ${JSON.stringify(path.join(home, "bin", "grok"))} --no-auto-update`;
    // macOS has another `script` than Linux.
    await sh("script", process.platform === "darwin" ? ["-q", "/dev/null", "/bin/sh", "-c", open] : ["-qec", open, "/dev/null"], { cwd, env: { ...process.env, TERM: "xterm-256color" }, ms: 12_000, signal: "SIGTERM" });
    const r = await now().catch((e) => { throw new Error(`Grok's log couldn't be read (${(e as NodeJS.ErrnoException).code ?? String(e)})`); });
    if (!r[0]) throw new Error("Grok's log doesn't say how much of the plan is used");
    if (before[0] && r[0].at <= before[0].at) throw new Error("Grok didn't ask for its limit when it was opened");
    return r;
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ pay per use
export type ServiceView = { name: string; /** dollars or credits */ lines: string[]; at: number; error: string | null };
const usd = (n: number) => `$${n.toFixed(2)}`;
const get = async (url: string, headers: Record<string, string>) => {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`it answered ${r.status}`);
  return (await r.json()) as Record<string, any>;
};
type Service = { name: string; vars: RegExp; read: ((key: string) => Promise<string[]>) | null };
const SERVICES: Service[] = [
  {
    name: "OpenRouter", vars: /^OPENROUTER_API_KEY$/,
    read: async (k) => {
      const h = { Authorization: `Bearer ${k}` };
      const [c, key] = await Promise.all([get("https://openrouter.ai/api/v1/credits", h), get("https://openrouter.ai/api/v1/key", h)]);
      const total = Number(c.data?.total_usage), bought = Number(c.data?.total_credits);
      if (!Number.isFinite(total) || !Number.isFinite(bought)) throw new Error("its answer has another form than Desk knows");
      return [`${usd(total)} used of ${usd(bought)} bought, in total over all keys`, `${usd(Number(key.data?.usage_monthly ?? 0))} this month with the key on this computer`];
    },
  },
  {
    name: "ElevenLabs", vars: /^ELEVENLABS_API_KEY$/,
    read: async (k) => {
      const r = await get("https://api.elevenlabs.io/v1/user/subscription", { "xi-api-key": k });
      if (typeof r.character_count !== "number") throw new Error("its answer has another form than Desk knows");
      return [`${r.character_count.toLocaleString("en-GB")} of ${Number(r.character_limit).toLocaleString("en-GB")} credits used this month`];
    },
  },
  // These have no way to ask with a normal key, so the page says that instead of leaving them out.
  { name: "AssemblyAI", vars: /^ASSEMBLYAI_API_KEY$/, read: null },
  { name: "Anthropic API key", vars: /^ANTHROPIC_API_KEY$/, read: null },
];
/** The services whose keys stand in the files named in Desk's settings. A key goes only to its own service. */
export async function readServices(files: string[]): Promise<ServiceView[]> {
  const keys = new Map<string, string>();
  const bad: ServiceView[] = [];
  for (const f of files) {
    try {
      for (const m of (await fs.readFile(f, "utf8")).matchAll(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*["']?([^"'\s]+)/gm)) if (!keys.has(m[1]!)) keys.set(m[1]!, m[2]!);
    } catch (e) {
      bad.push({ name: "A key file", lines: [], at: Date.now(), error: `${path.basename(f)} couldn't be read (${(e as NodeJS.ErrnoException).code ?? "error"})` });
    }
  }
  const silent: string[] = [];
  const views = await Promise.all(
    SERVICES.map(async (s): Promise<ServiceView | null> => {
      const key = [...keys].find(([k]) => s.vars.test(k))?.[1];
      if (!key) return null;
      if (!s.read) return void silent.push(s.name), null;
      try {
        return { name: s.name, lines: await s.read(key), at: Date.now(), error: null };
      } catch (e) {
        return { name: s.name, lines: [], at: Date.now(), error: `couldn't be read: ${e instanceof Error ? e.message : String(e)}` };
      }
    }),
  );
  const none: ServiceView[] = silent.length ? [{ name: silent.join(", "), lines: ["can't be asked what was used"], at: Date.now(), error: null }] : [];
  return [...views.filter((v): v is ServiceView => !!v), ...none, ...bad];
}
