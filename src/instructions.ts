// The instructions agents get that aren't notes, rules or skills (CHECKS 70): what bb's add-ons tell every agent, what is
// sent along with a message (hooks), the texts of the regular jobs, and the rule files of the project folders.
// The add-on texts are read from Claude Code's own record of the prompt a chat started with, so they are what an agent
// really received. Everything here is masked (`mask`) before it leaves this file: keys, passwords, private addresses.
import { open, readFile, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export type JobText = { id: string; name: string; enabled: boolean; trigger: { triggerType: string }; nextRunAt: number | null; execution?: { mode?: string; prompt?: string; storedScriptPath?: string; scriptFile?: string } };
export type InstructionSources = {
  /** Claude Code's session files (one folder per project). */
  sessionsDir: string;
  /** Parts of folder names under sessionsDir to leave out (chats of a test copy). */
  skipSessions: string[];
  /** Add-ons that are running now, by id; an older chat may still name one that is off. */
  addons: () => Promise<{ id: string; name: string }[]>;
  /** Claude Code settings files whose hooks add text to a message. */
  hookSettings: string[];
  jobs: () => Promise<JobText[]>;
  /** Where the job scripts are kept (scriptsDir/<job id>/<file>). */
  scriptsDir: string;
  projects: { name: string; dir: string; files: string[] }[];
  /** Files already shown elsewhere in Knowledge (the notes): not listed twice. */
  shownElsewhere: (path: string) => boolean;
};
/** One text: `path` is a file, or "/instructions/…" for a text that isn't a file of its own. */
export type Doc = { path: string; title: string; text: string; mtime: number; note?: string; plain?: boolean };
export type InstructionSet = { folders: { name: string; docs: Doc[] }[]; errors: string[] };

export const HIDDEN = "[hidden]";
/** Hides keys, passwords and private addresses. When in doubt it hides: a hidden harmless word costs less than a shown key. */
export function mask(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN)
    // A notification channel's name is all it takes to read and write it.
    .replace(/\b(ntfy\.sh\/)[\w-]+/g, `$1${HIDDEN}`)
    .replace(/(:\/\/)[^\s/:@"'`]+:[^\s/@"'`]+@/g, `$1${HIDDEN}@`)
    .replace(/\b(?:sk|pk|rk|xox[abprs]|apify_api|tskey|glpat|hf|npm|whsec)[-_][\w-]{10,}/g, HIDDEN)
    .replace(/\b(?:gh[pousr]_|github_pat_)\w{16,}/g, HIDDEN)
    .replace(/\bAIza[\w-]{20,}|\bAKIA[A-Z0-9]{12,}|\beyJ[\w-]{10,}\.[\w-]+(?:\.[\w-]+)?/g, HIDDEN)
    .replace(/\b(bearer|basic)(\s+)(?=[\w.+/=-]*\d)[\w.+/=-]{8,}/gi, `$1$2${HIDDEN}`)
    .replace(/((?:password|passwort|passwd|secret|token|api[_-]?key|access[_-]?key)["'`]?\s*(?:[:=]|\bis\b|\bist\b)\s*["'`]?)(?![$<{[/])([^\s"'`,;)]{6,})/gi, (all, head: string, v: string) => (/\d/.test(v) || /[^\w.()-]/.test(v) ? head + HIDDEN : all))
    // Any long run of mixed letters and digits, unless it is part of a path or a plain id.
    .replace(/(?<![\w/.-])[A-Za-z0-9_-]{28,}(?![\w/.])/g, (w) => (/[a-z]/.test(w) && /[A-Z]/.test(w) && /\d/.test(w) ? HIDDEN : w));
}

const V = "/instructions";
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- what chats were told (session files)
type Told = { at: number; base: string; tools: string; addons: Map<string, string>; hooks: Map<string, string> };
/** The prompt a chat started with is near the top of its file and never changes there, so each file is read once. */
const HEAD = 700_000;
const heads = new Map<string, Told | null>();
/** When each session file was made: asked once per file (there are thousands). */
const born = new Map<string, number>();

/** The add-ons' parts of a prompt. bb puts a fixed line before each part; the parts are the last item of the prompt. */
export function addonParts(prompt: string): Map<string, string> {
  const line = /^The following (?:dynamic )?instructions come from the BB plugin "([^"]+)"(?: for its tool "([^"]+)")?:$|^The following (?:user|folder) instructions come from .+:$|^You are working across these folders:$/gm;
  const at = [...prompt.matchAll(line)];
  const out = new Map<string, string>();
  for (const [i, m] of at.entries()) {
    if (!m[1]) continue;
    const body = prompt.slice(m.index + m[0].length, at[i + 1]?.index ?? prompt.length).trim();
    const text = m[2] ? `For its tool ${m[2]}:\n\n${body}` : body;
    out.set(m[1], out.has(m[1]) ? `${out.get(m[1])}\n\n${text}` : text);
  }
  return out;
}

/** Claude Code's own part of a prompt: everything before the first add-on's part. */
export function basePart(parts: string[], first?: string): string {
  const own: string[] = first ? [first] : [];
  for (const p of parts) {
    if (/^__[A-Z_]+__$/.test(p.trim())) continue; // a mark for the machine, no text
    const at = p.search(/^The following (?:dynamic )?instructions come from the BB plugin "/m);
    own.push((at < 0 ? p : p.slice(0, at)).trim());
    if (at >= 0) break;
  }
  return own.filter(Boolean).join("\n\n");
}

async function readHead(path: string): Promise<{ told: Told | null; whole: boolean }> {
  const f = await open(path, "r");
  let text: string;
  let whole: boolean;
  try {
    const b = Buffer.alloc(HEAD);
    const { bytesRead } = await f.read(b, 0, HEAD, 0);
    text = b.toString("utf8", 0, bytesRead);
    whole = bytesRead === HEAD;
  } finally {
    await f.close();
  }
  let told: Told | null = null;
  let tools = "";
  const hooks = new Map<string, string>();
  for (const l of text.split("\n")) {
    if (!l.includes('"prompt_snapshot"') && !l.includes('"hook_success"')) continue;
    let d: { timestamp?: string; attachment?: { type?: string; systemPrompt?: unknown[]; tools?: { name?: string; description?: string }[]; cliPrefix?: string; command?: string; stdout?: string; hookEvent?: string } };
    try {
      d = JSON.parse(l);
    } catch {
      continue; // the line cut by the end of the part read
    }
    const a = d.attachment;
    if (a?.type === "hook_success" && a.command && a.stdout?.trim()) hooks.set(a.command, a.stdout.trim());
    if (a?.type !== "prompt_snapshot" || !Array.isArray(a.systemPrompt)) continue;
    const parts = a.systemPrompt.filter((s): s is string => typeof s === "string");
    const addons = new Map(parts.flatMap((s) => [...addonParts(s)]));
    // Not every record of the prompt lists the tools (the first one of a chat doesn't).
    if (Array.isArray(a.tools) && a.tools.length) tools = a.tools.map((t) => `${t.name}\n\n${(t.description ?? "").trim()}`).join("\n\n――――――――\n\n");
    if (addons.size) told = { at: Date.parse(d.timestamp ?? "") || 0, base: basePart(parts, a.cliPrefix), tools, addons, hooks };
  }
  return { told, whole };
}

/** The newest chats' prompts, newest first. */
async function toldChats(dir: string, skip: string[], errors: string[]): Promise<Told[]> {
  const files: { path: string; born: number }[] = [];
  const unknown: string[] = [];
  for (const p of await readdir(dir, { withFileTypes: true })) {
    if (!p.isDirectory() || skip.some((s) => p.name.includes(s))) continue;
    for (const n of await readdir(join(dir, p.name)).catch(() => [] as string[])) {
      if (!n.endsWith(".jsonl")) continue;
      const path = join(dir, p.name, n);
      if (born.has(path)) files.push({ path, born: born.get(path)! });
      else unknown.push(path);
    }
  }
  for (let i = 0; i < unknown.length; i += 50)
    await Promise.all(
      unknown.slice(i, i + 50).map(async (path) => {
        const st = await stat(path).catch(() => null);
        if (!st) return;
        born.set(path, st.birthtimeMs || st.mtimeMs);
        files.push({ path, born: born.get(path)! });
      }),
    );
  if (born.size > 20_000) born.clear();
  files.sort((a, b) => b.born - a.born);
  const out: Told[] = [];
  const bad: string[] = [];
  // Many files are short helper runs without bb's part, so they are looked through until enough chats are found.
  for (const f of files.slice(0, 400)) {
    if (out.length >= 25) break;
    let t = heads.get(f.path);
    if (t === undefined) {
      try {
        const r = await readHead(f.path);
        t = r.told;
        // A chat that is just starting may not have its prompt written yet: looked at again next time.
        if (t || r.whole || Date.now() - f.born > 10 * 60_000) heads.set(f.path, t);
      } catch (e) {
        bad.push(why(e));
        continue;
      }
    }
    if (t) out.push(t);
  }
  if (heads.size > 3000) heads.clear();
  if (bad.length) errors.push(`${bad.length} chat record${bad.length === 1 ? "" : "s"} couldn't be read for what bb's add-ons say: ${bad[0]}`);
  return out.sort((a, b) => b.at - a.at);
}
export const forgetHeads = () => void (heads.clear(), born.clear());

// ---------------------------------------------------------------- the four kinds
const day = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** What Claude Code itself tells every agent: the basic text, and what it says about each tool. */
function baseDocs(told: Told[], errors: string[]): Doc[] {
  const out: Doc[] = [];
  const b = told.find((t) => t.base);
  const t = told.find((x) => x.tools);
  const vary = "It differs a little with the model and the chat.";
  if (b) out.push({ path: `${V}/claude-code/base.md`, title: "Base instructions", text: b.base, mtime: b.at, note: `What Claude Code, the program the agents run in, tells an agent before anything of yours. This is the text a chat got on ${day(b.at)}. ${vary}` });
  else errors.push("No chat record holds Claude Code's base instructions, so they aren't shown. (Claude Code may keep its records differently now.)");
  if (t) out.push({ path: `${V}/claude-code/tools.md`, title: "About each tool", text: t.tools, mtime: t.at, plain: true, note: `What Claude Code tells an agent about the tools it starts with, as a chat got it on ${day(t.at)}. ${vary}` });
  else errors.push("No chat record holds what Claude Code says about its tools, so it isn't shown.");
  return out;
}

async function addonDocs(s: InstructionSources, told: Told[], errors: string[]): Promise<Doc[]> {
  let running: { id: string; name: string }[];
  try {
    running = await s.addons();
  } catch (e) {
    errors.push(`bb's list of add-ons couldn't be read, so what they tell agents isn't shown: ${why(e)}`);
    return [];
  }
  const out: Doc[] = [];
  for (const a of running) {
    const t = told.find((x) => x.addons.has(a.id));
    if (!t) continue;
    out.push({ path: `${V}/add-ons/${a.id}.md`, title: a.name, text: t.addons.get(a.id)!, mtime: t.at, note: `Told to agents when their chat starts. This is the text a chat got on ${day(t.at)}; parts about the chat itself differ from chat to chat.` });
  }
  if (!out.length) errors.push("No chat record holds what bb's add-ons tell agents, so it isn't shown. (Claude Code may keep its records differently now.)");
  return out;
}

const EVENTS: Record<string, string> = {
  UserPromptSubmit: "Runs with every message a chat gets where this setting applies; what it prints is added to the message.",
  Stop: "Runs when a turn ends; it can send the agent back with a line of its own.",
  StopFailure: "Runs when a turn breaks off.",
  SessionStart: "Runs when a chat starts; what it prints is added to the chat.",
};
async function hookDocs(s: InstructionSources, told: Told[], errors: string[]): Promise<Doc[]> {
  const found = new Map<string, { events: string[]; command: string }>();
  for (const file of s.hookSettings) {
    let hooks: Record<string, { hooks?: { type?: string; command?: string; prompt?: string }[] }[]>;
    try {
      hooks = JSON.parse(await readFile(file, "utf8")).hooks ?? {};
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") errors.push(`${file} (what is sent with each message) couldn't be read: ${why(e)}`);
      continue;
    }
    for (const [event, list] of Object.entries(hooks))
      for (const h of (list ?? []).flatMap((x) => x.hooks ?? [])) {
        const command = h.command ?? h.prompt;
        if (!command) continue;
        const k = found.get(command) ?? { events: [], command };
        if (!k.events.includes(event)) k.events.push(event);
        found.set(command, k);
      }
  }
  const out: Doc[] = [];
  for (const h of found.values()) {
    const script = [...h.command.matchAll(/\/[^\s"';|&]+\.(?:py|sh|js|mjs|ts)\b/g)].map((m) => m[0]).pop();
    let code = h.command;
    let mtime = 0;
    if (script)
      try {
        code = await readFile(script, "utf8");
        mtime = (await stat(script)).mtimeMs;
      } catch (e) {
        errors.push(`${script} (sent with each message) couldn't be read: ${why(e)}`);
        continue;
      }
    const last = told.map((t) => t.hooks.get(h.command)).find(Boolean);
    const name = script ? basename(script).replace(/\.\w+$/, "") : "command";
    out.push({
      path: `${V}/with-each-message/${name}${out.some((d) => d.path.endsWith(`/${name}.md`)) ? `-${out.length + 1}` : ""}.md`,
      title: name.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()),
      plain: true,
      mtime,
      note: h.events.map((e) => EVENTS[e] ?? `Runs at ${e}.`).join(" "),
      text: `${last ? `An example of what it said:\n\n${last}\n\n\n` : ""}The program that writes it:\n\n${code}`,
    });
  }
  return out;
}

async function jobDocs(s: InstructionSources, errors: string[]): Promise<Doc[]> {
  let jobs: JobText[];
  try {
    jobs = await s.jobs();
  } catch (e) {
    errors.push(`bb's list of regular jobs couldn't be read, so their texts aren't shown: ${why(e)}`);
    return [];
  }
  const out: Doc[] = [];
  const listed = new Set<string>();
  // A job that ran once and is over instructs nobody any more.
  const live = jobs.filter((j) => j.enabled || j.trigger.triggerType !== "once").sort((a, b) => a.name.localeCompare(b.name));
  for (const j of live) {
    const short = j.name.replace(/\s*\(.*$/, "").trim() || j.name;
    let text = j.execution?.prompt;
    let mtime = 0;
    const script = text === undefined;
    if (text === undefined) {
      const file = j.execution?.storedScriptPath ?? join(s.scriptsDir, j.id, j.execution?.scriptFile ?? "script.sh");
      try {
        text = await readFile(file, "utf8");
        mtime = (await stat(file)).mtimeMs;
      } catch (e) {
        errors.push(`The text of the job “${j.name}” couldn't be read: ${why(e)}`);
        continue;
      }
    }
    out.push({ path: `${V}/jobs/${j.id}.md`, title: short + (j.enabled ? "" : " (off)"), text, mtime, plain: true, note: `${j.name}. ${script ? "A program, no agent: this is what it runs." : "What the agent of each run is told."}` });
    // The files a job sends its agent to are part of its instructions.
    for (const [ref] of text.matchAll(/(?<![\w:/.])\/[\w./-]+\.md\b/g)) {
      const real = await realpath(ref).catch(() => null);
      if (!real || !real.startsWith(`${homedir()}/`) || listed.has(real) || s.shownElsewhere(real)) continue;
      listed.add(real);
      const d = await fileDoc(real, `${short}: ${basename(real)}`, errors);
      if (d) out.push(d);
    }
  }
  return out;
}

async function fileDoc(path: string, title: string, errors: string[]): Promise<Doc | null> {
  try {
    const st = await stat(path);
    return { path, title, text: await readFile(path, "utf8"), mtime: st.mtimeMs };
  } catch (e) {
    errors.push(`${path} couldn't be read: ${why(e)}`);
    return null;
  }
}

/** A project's CLAUDE.md or AGENTS.md, the .md files those point to, and the files named in the setting. */
async function projectDocs(s: InstructionSources, errors: string[]): Promise<Doc[]> {
  const out: Doc[] = [];
  for (const p of s.projects) {
    const paths = new Set<string>();
    for (const n of ["CLAUDE.md", "AGENTS.md"]) {
      const file = join(p.dir, n);
      const text = await readFile(file, "utf8").catch((e) => ((e as NodeJS.ErrnoException).code !== "ENOENT" && errors.push(`${file} couldn't be read: ${why(e)}`), null));
      if (text === null) continue;
      paths.add(file);
      for (const m of text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) if (!/^\w+:/.test(m[1]!)) paths.add(resolve(dirname(file), m[1]!));
    }
    for (const f of p.files) paths.add(resolve(p.dir, f));
    if (!paths.size) errors.push(`No rule file was found for the project ${p.name} (${p.dir}).`);
    for (const f of paths) {
      const d = await fileDoc(f, `${p.name}: ${basename(f)}`, errors);
      if (d && !out.some((x) => x.path === d.path)) out.push(d);
    }
  }
  return out;
}

export async function readInstructions(s: InstructionSources): Promise<InstructionSet> {
  const errors: string[] = [];
  const told = await toldChats(s.sessionsDir, s.skipSessions, errors).catch((e) => (errors.push(`The records of the chats (${s.sessionsDir}) couldn't be read: ${why(e)}`), [] as Told[]));
  const [addons, hooks, jobs, projects] = await Promise.all([addonDocs(s, told, errors), hookDocs(s, told, errors), jobDocs(s, errors), projectDocs(s, errors)]);
  const folders = [
    { name: "From Claude Code itself", docs: baseDocs(told, errors) },
    { name: "From bb's add-ons", docs: addons },
    { name: "With each message", docs: hooks },
    { name: "Regular jobs", docs: jobs },
    { name: "Rules in project folders", docs: projects },
  ].map((f) => ({ ...f, docs: f.docs.map((d) => ({ ...d, text: mask(d.text), note: d.note && mask(d.note), title: mask(d.title) })) }));
  return { folders, errors: errors.map(mask) };
}

const AGAIN_AFTER_MS = 60_000;
/** The texts, kept: asking bb for its jobs and add-ons can take seconds when the server is busy. */
export class Instructions {
  private kept: { set: InstructionSet; at: number } | null = null;
  private running: Promise<InstructionSet> | null = null;
  constructor(private sources: () => InstructionSources) {}

  private read(): Promise<InstructionSet> {
    this.running ??= readInstructions(this.sources())
      .then((set) => {
        // A text that didn't change keeps its date (an add-on's text is seen again in every new chat).
        const before = new Map(this.kept?.set.folders.flatMap((f) => f.docs.map((d) => [d.path, d] as const)));
        for (const f of set.folders) f.docs = f.docs.map((d) => (before.get(d.path)?.text === d.text ? before.get(d.path)! : d));
        this.kept = { set, at: Date.now() };
        return set;
      })
      .finally(() => (this.running = null));
    return this.running;
  }
  async get(fresh = false): Promise<InstructionSet> {
    if (!this.kept || fresh) return this.read();
    if (this.kept.set.errors.length || Date.now() - this.kept.at >= AGAIN_AFTER_MS) void this.read().catch(() => {});
    return this.kept.set;
  }
  async doc(path: string): Promise<Doc | undefined> {
    const find = (s: InstructionSet) => s.folders.flatMap((f) => f.docs).find((d) => d.path === path);
    return find(await this.get()) ?? (path.startsWith(`${V}/`) ? find(await this.get(true)) : undefined);
  }
}
