// Knowledge, read only: the user's profile and the chief's rules ("always in mind"), the notes by folder, and their skills.
// Only files under the configured folders can be read (paths are checked after resolving links).
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { hostFile, type HostFile } from "./files.js";
import type { Instructions } from "./instructions.js";

/** A skill agents are given, as bb lists it (bb skill list: its SKILL.md and where it comes from). */
export type ListedSkill = { name: string; filePath: string; scope: string };
export type KnowledgeRoots = {
  memoryDir: string;
  rulesFile: string;
  skillsDir: string;
  /** The chief's own memory (Claude Code's per-project memory folder), shown as its own folder. */
  chiefMemoryDir?: string;
  /** Every skill agents get, from bb (the user's own, bb's and its plugins'); without it only skillsDir is shown. */
  listSkills?: () => Promise<ListedSkill[]>;
  /** What agents are told besides: add-ons, hooks, jobs, project rules (masked texts, src/instructions.ts). */
  instructions?: Instructions;
};
/** `page`: the HTML page this entry opens as (named in the note's header, `page: name.html`, beside the note); an HTML file no
 * note names is an entry of its own. `pageError`: why it can't be shown. */
export type KFile = { path: string; title: string; sub?: string; size: number; mtime: number; page?: string; pageError?: string };
export type KSkill = { name: string; title: string; sub?: string; path: string; files: KFile[] };
export type KTree = {
  always: KFile[];
  folders: { name: string; files: KFile[] }[];
  /** The user's own skills' SKILL.md (kept for older pages; skillGroups has them with every file). */
  skills: KFile[];
  /** Skills by where they come from, each a folder with all its .md files (SKILL.md first). */
  skillGroups: { name: string; skills: KSkill[] }[];
  /** Add-ons, hooks, jobs, project rules. A path under /instructions/ isn't a file; its text comes from knowledgeFile all the same. */
  instructions: { name: string; files: KFile[] }[];
  errors: string[];
  /** When these files were read (KnowledgeList). */
  readAt?: number;
};

const MAX_FILE = 2 * 1024 * 1024;

/** The first "# heading" (or the front matter's name), else the file name. */
function titleOf(text: string, file: string): { title: string; sub?: string; page?: string } {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  const name = fm ? /^name:\s*(.+)$/m.exec(fm[1]!)?.[1]?.trim() : undefined;
  const desc = fm ? /^description:\s*(.+)$/m.exec(fm[1]!)?.[1]?.trim() : undefined;
  const h = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  const page = fm ? /^page:[ \t]*(.+)$/m.exec(fm[1]!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2") : undefined;
  return { title: name ?? h ?? basename(file, ".md"), ...(desc ? { sub: desc.slice(0, 200) } : {}), ...(page ? { page: resolve(dirname(file), page) } : {}) };
}

/** Each file's line in the list, kept while the file is unchanged, so only changed files are read again. */
const infoCache = new Map<string, KFile>();
async function fileInfo(path: string): Promise<KFile> {
  const st = await stat(path);
  const kept = infoCache.get(path);
  if (kept && kept.mtime === st.mtimeMs && kept.size === st.size) return kept;
  const head = (await readFile(path, "utf8")).slice(0, 4000);
  const t = titleOf(head, path);
  const info: KFile = { path, title: t.title, ...(t.sub ? { sub: t.sub } : {}), ...(t.page ? { page: t.page } : {}), size: st.size, mtime: st.mtimeMs };
  if (infoCache.size > 5000) infoCache.clear();
  infoCache.set(path, info);
  return info;
}

async function walk(dir: string, out: string[], depth = 0, ext = /\.md$/) {
  if (depth > 6) return;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out, depth + 1, ext);
    else if (e.isFile() && ext.test(e.name)) out.push(p);
  }
}

const HTML = /\.html?$/i;
/** Why a note's page can't be shown, or null. */
async function pageProblem(r: KnowledgeRoots, page: string): Promise<string | null> {
  if (!HTML.test(page)) return `${basename(page)} isn't an HTML file`;
  const real = await realpath(page).catch((e: NodeJS.ErrnoException) => e);
  if (typeof real !== "string") return real.code === "ENOENT" ? `${basename(page)} isn't there any more (moved, renamed or deleted)` : real.message;
  const top = await realpath(r.memoryDir).catch(() => r.memoryDir);
  if (!real.startsWith(top + sep)) return `${basename(page)} lies outside the notes`;
  return null;
}
/** An HTML file among the notes that no note names: shown all the same, under its own title. */
async function loosePage(path: string): Promise<KFile> {
  const f = await open(path);
  try {
    const st = await f.stat();
    const head = (await f.read(Buffer.alloc(8192), 0, 8192, 0)).buffer.toString("utf8");
    const title = /<title[^>]*>([^<]+)</i.exec(head)?.[1]?.replace(/&amp;/g, "&").trim();
    return { path, title: title || basename(path).replace(HTML, ""), size: st.size, mtime: st.mtimeMs, page: path };
  } finally {
    await f.close();
  }
}
/** The notes' entries with their pages checked, plus the pages without a note. What is broken is said in `errors`. */
async function withPages(r: KnowledgeRoots, files: KFile[], html: string[], named: Set<string>, errors: string[]): Promise<KFile[]> {
  const out = await Promise.all(files.map(async (f): Promise<KFile> => {
    if (!f.page) return f;
    const pageError = await pageProblem(r, f.page);
    if (!pageError) return f;
    errors.push(`The page of the note “${f.title}” (${relative(r.memoryDir, f.path)}) can't be shown: ${pageError}.`);
    return { ...f, pageError };
  }));
  for (const p of html) {
    if (named.has(p)) continue;
    try {
      out.push(await loosePage(p));
      errors.push(`The page ${relative(r.memoryDir, p)} has no note, so agents don't find it.`);
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  return out;
}

export async function knowledgeTree(r: KnowledgeRoots, fresh = false): Promise<KTree> {
  const errors: string[] = [];
  const always: KFile[] = [];
  const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
  try {
    always.push({ ...(await fileInfo(join(r.memoryDir, "profile.md"))), title: "About you", sub: "the profile" });
  } catch (e) {
    if (!isMissing(e)) errors.push(`The profile (${join(r.memoryDir, "profile.md")}) couldn't be read: ${(e as Error).message}`);
  }
  if (r.rulesFile) try {
    always.push({ ...(await fileInfo(r.rulesFile)), title: "How the chief behaves", sub: "the chief's core rules" });
  } catch (e) {
    errors.push(`The chief's rules (${r.rulesFile}) couldn't be read: ${(e as Error).message}`);
  }
  const principles = join(dirname(r.rulesFile), "PRINCIPLES.md");
  if (r.rulesFile) try {
    always.push({ ...(await fileInfo(principles)), title: "The principles", sub: "the chief's principles, next to its core rules" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") errors.push(`The principles (${principles}) couldn't be read: ${(e as Error).message}`);
  }
  const folders: KTree["folders"] = [];
  try {
    const all: { name: string; files: KFile[]; html: string[] }[] = [];
    // Notes at the top of the notes folder (besides the profile, which is "About you").
    const inTop = (await readdir(r.memoryDir, { withFileTypes: true })).filter((e) => e.isFile() && !e.name.startsWith("."));
    const top = inTop.filter((e) => e.name.endsWith(".md") && e.name !== "profile.md");
    const topHtml = inTop.filter((e) => HTML.test(e.name)).map((e) => join(r.memoryDir, e.name));
    if (top.length || topHtml.length) {
      const files = await Promise.all(top.map((e) => fileInfo(join(r.memoryDir, e.name)).catch((x) => (errors.push(`${e.name}: ${(x as Error).message}`), null))));
      all.push({ name: "At the top of the notes", files: files.filter((f): f is KFile => !!f), html: topHtml });
    }
    for (const e of (await readdir(r.memoryDir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const paths: string[] = [];
      await walk(join(r.memoryDir, e.name), paths, 0, /\.(md|html?)$/i);
      const [html, notes] = [paths.filter((p) => HTML.test(p)), paths.filter((p) => p.endsWith(".md"))];
      if (!html.length && !notes.length) continue;
      const files = await Promise.all(notes.map((p) => fileInfo(p).catch((x) => (errors.push(`${p}: ${(x as Error).message}`), null))));
      all.push({ name: e.name, files: files.filter((f): f is KFile => !!f), html });
    }
    const named = new Set(all.flatMap((f) => f.files.flatMap((x) => x.page ?? [])));
    for (const f of all) folders.push({ name: f.name, files: (await withPages(r, f.files, f.html, named, errors)).sort((a, b) => a.title.localeCompare(b.title)) });
  } catch (e) {
    if (!isMissing(e)) errors.push(`The notes folder (${r.memoryDir}) couldn't be read: ${(e as Error).message}`);
  }
  // When the chief's folder is only a link to the notes, they aren't listed twice.
  if (r.chiefMemoryDir && (await realpath(r.chiefMemoryDir).catch(() => r.chiefMemoryDir)) !== (await realpath(r.memoryDir).catch(() => r.memoryDir))) {
    try {
      const paths: string[] = [];
      await walk(r.chiefMemoryDir, paths);
      const files = await Promise.all(paths.map((p) => fileInfo(p).catch((x) => (errors.push(`${p}: ${(x as Error).message}`), null))));
      if (files.length) folders.push({ name: "The chief's own memory", files: files.filter((f): f is KFile => !!f).sort((a, b) => a.title.localeCompare(b.title)) });
    } catch (e) {
      errors.push(`The chief's own memory (${r.chiefMemoryDir}) couldn't be read: ${(e as Error).message}`);
    }
  }
  const skills: KFile[] = [];
  try {
    for (const e of await readdir(r.skillsDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = join(r.skillsDir, e.name, "SKILL.md");
      try {
        skills.push(await fileInfo(p));
      } catch {
        /* a folder without SKILL.md isn't a skill */
      }
    }
    skills.sort((a, b) => a.title.localeCompare(b.title));
  } catch (e) {
    if (!isMissing(e)) errors.push(`The skills folder (${r.skillsDir}) couldn't be read: ${(e as Error).message}`);
  }
  const skillGroups = await skillTree(r, errors);
  const told = await r.instructions?.get(fresh);
  errors.push(...(told?.errors ?? []));
  const instructions = (told?.folders ?? []).map((f) => ({ name: f.name, files: f.docs.map((d): KFile => ({ path: d.path, title: d.title, size: Buffer.byteLength(d.text), mtime: d.mtime })) }));
  return { always, folders, skills, skillGroups, instructions, errors };
}

const rootsKey = ({ instructions: _, ...r }: KnowledgeRoots) => JSON.stringify(r);
/** Older than this, the list is checked again behind the answer. */
const CHECK_AFTER_MS = 5_000;
/**
 * The list, kept ready. Building it takes hundreds of file reads, and bb's server gives each its turn between everything
 * else it does: 0.2 s when idle, seconds when busy. So the last list is answered at once and checked behind the answer;
 * `changed` tells the open pages when the check found a difference (a failure to read is one: it is in `errors`).
 */
export class KnowledgeList {
  private kept: { tree: KTree; text: string; roots: string } | null = null;
  private running: Promise<KTree> | null = null;
  constructor(private roots: () => KnowledgeRoots, private changed: () => void) {}

  /** Reads the files now. */
  private build(fresh = false): Promise<KTree> {
    this.running ??= (async () => {
      const r = this.roots();
      const at = Date.now();
      const tree = await knowledgeTree(r, fresh);
      const text = JSON.stringify(tree);
      const before = this.kept;
      this.kept = { tree: { ...tree, readAt: at }, text, roots: rootsKey(r) };
      if (before && before.text !== text) this.changed();
      return this.kept.tree;
    })().finally(() => (this.running = null));
    return this.running;
  }

  /** Where Knowledge shows this file (knowledgeEntry): from the list at hand; only a file it doesn't have is looked for anew. */
  async entry(path: string) {
    return (this.kept && knowledgeEntry(this.kept.tree, path)) || knowledgeEntry(await this.build(), path);
  }

  /** `fresh`: the user asked to read again, so the files are read after this moment and waited for. */
  async get(fresh = false): Promise<KTree> {
    if (fresh) {
      await this.running?.catch(() => {});
      return this.build(true);
    }
    const k = this.kept;
    // A list with something missing isn't answered from memory: it may be readable by now (bb just started, say).
    if (!k || k.tree.errors.length || k.roots !== rootsKey(this.roots())) return this.build();
    if (Date.now() - k.tree.readAt! >= CHECK_AFTER_MS)
      this.build().catch((e) => {
        const line = `The files couldn't be read again, so an older list is shown: ${(e as Error).message}`;
        if (this.kept?.tree.errors.includes(line)) return;
        this.kept = { ...k, tree: { ...k.tree, errors: [...k.tree.errors, line] }, text: "" };
        this.changed();
      });
    return k.tree;
  }
}

/** Every skill as a folder of .md files, grouped: the user's own (the skills folder), then bb's and its plugins'. */
async function skillTree(r: KnowledgeRoots, errors: string[]): Promise<KTree["skillGroups"]> {
  const listed = await listedSkills(r, errors);
  const own: KSkill[] = [];
  const bb: KSkill[] = [];
  const skillsReal = await realpath(r.skillsDir).catch(() => r.skillsDir);
  for (const l of listed) {
    const dir = dirname(l.filePath);
    try {
      const paths: string[] = [];
      await walk(dir, paths);
      const files = (await Promise.all(paths.map((p) => fileInfo(p).catch((x) => (errors.push(`${p}: ${(x as Error).message}`), null))))).filter((f): f is KFile => !!f);
      const main = files.find((f) => f.path === l.filePath) ?? (await fileInfo(l.filePath));
      const rest = files.filter((f) => f.path !== l.filePath).sort((a, b) => a.path.localeCompare(b.path)).map((f) => ({ ...f, title: relative(dir, f.path) }));
      const k: KSkill = { name: l.name, title: main.title, ...(main.sub ? { sub: main.sub } : {}), path: l.filePath, files: [{ ...main, title: "SKILL.md" }, ...rest] };
      const real = await realpath(dir).catch(() => dir);
      (real.startsWith(skillsReal + sep) || l.scope === "bb-user" ? own : bb).push(k);
    } catch (e) {
      errors.push(`The skill ${l.name} (${l.filePath}) couldn't be read: ${(e as Error).message}`);
    }
  }
  const by = (a: KSkill, b: KSkill) => a.name.localeCompare(b.name);
  return [
    { name: "Your skills", skills: own.sort(by) },
    ...(bb.length ? [{ name: "Skills from bb and its plugins", skills: bb.sort(by) }] : []),
  ];
}

let skillCache: { at: number; list: ListedSkill[]; error?: string } | null = null;
let skillAsk: Promise<void> | null = null;
/** Asks bb for its skills, one request at a time (bb takes seconds for it when the server is busy). */
function askSkills(list: () => Promise<ListedSkill[]>): Promise<void> {
  skillAsk ??= list()
    .then((l) => void (skillCache = { at: Date.now(), list: l.filter((s) => s.filePath && s.filePath.endsWith(".md")) }))
    .finally(() => (skillAsk = null));
  return skillAsk;
}
/** Only for tests: forgets bb's list. */
export const forgetSkills = () => void ((skillCache = null), (skillAsk = null));

/** bb's list of skills. Older than 60 s: the last list is used at once and a new one is asked for behind it; if that
 * failed, the reason is in errors. Without any list yet it is waited for; if bb can't be asked, the skills folder only. */
async function listedSkills(r: KnowledgeRoots, errors: string[]): Promise<ListedSkill[]> {
  let fromBb: ListedSkill[] = [];
  if (r.listSkills) {
    if (skillCache) {
      if (Date.now() - skillCache.at >= 60_000) askSkills(r.listSkills).catch((e) => skillCache && (skillCache.error = (e as Error).message));
      if (skillCache.error) errors.push(`bb's list of skills couldn't be read again, so an older list is shown: ${skillCache.error}`);
      fromBb = skillCache.list;
    } else
      try {
        await askSkills(r.listSkills);
        fromBb = skillCache!.list;
      } catch (e) {
        errors.push(`bb's list of skills couldn't be read, so only the skills folder is shown: ${(e as Error).message}`);
      }
  }
  // The user's skills folder too, whatever bb lists (one entry per SKILL.md).
  const out: ListedSkill[] = [...fromBb];
  for (const e of await readdir(r.skillsDir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const p = join(r.skillsDir, e.name, "SKILL.md");
    if (!out.some((x) => x.filePath === p) && (await stat(p).then(() => true, () => false))) out.push({ name: e.name, filePath: p, scope: "bb-user" });
  }
  return out;
}

async function allowed(r: KnowledgeRoots, path: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(path);
  } catch (e) {
    throw new Error(`${path} doesn't exist (${(e as Error).message}).`);
  }
  const under = async (dirs: string[]) =>
    (await Promise.all(dirs.map((d) => realpath(d).catch(() => d)))).some((d) => {
      const rel = relative(d, real);
      return rel && !rel.startsWith("..") && !rel.startsWith(sep);
    });
  const files = await Promise.all((r.rulesFile ? [r.rulesFile, join(dirname(r.rulesFile), "PRINCIPLES.md")] : []).map((f) => realpath(f).catch(() => f)));
  // The rules, the notes and the user's own skills open without asking bb; only a file elsewhere needs bb's list of skills.
  if (files.includes(real) || (await under([r.memoryDir, r.skillsDir, ...(r.chiefMemoryDir ? [r.chiefMemoryDir] : [])]))) return real;
  const errors: string[] = [];
  if (await under((await listedSkills(r, errors)).map((s) => dirname(s.filePath)))) return real;
  throw new Error(`${path} is outside the knowledge folders.${errors.length ? ` (${errors.join("; ")})` : ""}`);
}

export async function knowledgeFile(r: KnowledgeRoots, path: string) {
  let real = "";
  let refused: unknown;
  if (!path.startsWith("/instructions/"))
    try {
      real = await allowed(r, path);
    } catch (e) {
      refused = e;
    }
  if (!real) {
    // What agents are told: only the masked text ever leaves the server, also when it is a file.
    const doc = await r.instructions?.doc(path);
    if (doc) return { path, text: doc.text, size: Buffer.byteLength(doc.text), mtime: doc.mtime, folder: null, ...(doc.note ? { note: doc.note } : {}), ...(doc.plain ? { plain: true } : {}), ...(path.startsWith("/instructions/") ? { made: true } : {}) };
    throw refused ?? new Error("This text isn't there any more (the job, add-on or program behind it may be gone).");
  }
  const st = await stat(real);
  if (!st.isFile()) throw new Error(`${path} isn't a file.`);
  // A page without a note: only its page is shown, never its code as text.
  if (HTML.test(real)) return { path, text: "", size: st.size, mtime: st.mtimeMs, folder: relative(r.memoryDir, real).split(sep)[0] ?? null, page: path, note: "This page has no note, so agents don't find it." };
  if (st.size > MAX_FILE) throw new Error(`${path} is ${Math.round(st.size / 1024)} KB, too big to show here (at most ${MAX_FILE / 1024 / 1024} MB).`);
  const folder = relative(r.memoryDir, real).split(sep)[0] ?? null;
  const text = await readFile(real, "utf8");
  // A page belongs to a note, so only a file among the notes has one.
  const page = folder?.startsWith("..") ? undefined : titleOf(text.slice(0, 4000), path).page;
  const pageError = page ? await pageProblem(r, page) : null;
  return { path, text, size: st.size, mtime: st.mtimeMs, folder, ...(page ? { page } : {}), ...(pageError ? { pageError } : {}) };
}

/** A page of the notes, to be drawn in its frame (ui/knowledge/PageView.tsx). Its pictures come only from the notes folder. */
export async function knowledgePage(r: KnowledgeRoots, path: string): Promise<HostFile> {
  const no = await pageProblem(r, path);
  if (no) throw new Error(`${no}.`);
  return hostFile(path, await realpath(r.memoryDir));
}

/** Where Knowledge shows a file somebody linked to: a note, or a page under its note. Null: not one of the notes. */
export function knowledgeEntry(tree: KTree, path: string): { path: string; title: string } | null {
  const files = [...tree.always, ...tree.folders.flatMap((f) => f.files)];
  const f = files.find((x) => x.path === path) ?? files.find((x) => x.page === path && !x.pageError);
  return f ? { path: f.path, title: f.title } : null;
}

/** Plain text search over the notes, the rules and the skills: file title and the matching lines. */
export async function knowledgeSearch(tree: KTree, q: string, told?: Instructions) {
  const docs = new Map((await told?.get())?.folders.flatMap((f) => f.docs.map((d) => [d.path, d.text] as const)));
  const seen = new Set<string>();
  const files = [...tree.always, ...tree.folders.flatMap((f) => f.files), ...tree.instructions.flatMap((f) => f.files), ...tree.skillGroups.flatMap((g) => g.skills.flatMap((k) => k.files.map((f, i) => (i === 0 ? { ...f, title: k.title } : { ...f, title: `${k.name}: ${f.title}` }))))].filter((f) => !seen.has(f.path) && seen.add(f.path));
  const needle = q.toLowerCase();
  const hits: { path: string; title: string; lines: string[]; page?: "ok" | "broken" }[] = [];
  const errors = [...tree.errors];
  const texts = await Promise.all(files.map((f) => HTML.test(f.path) ? "" : docs.has(f.path) ? docs.get(f.path)! : readFile(f.path, "utf8").catch((e) => ((e as NodeJS.ErrnoException).code !== "ENOENT" && errors.push(`${f.path}: ${(e as Error).message}`), ""))));
  for (const [i, f] of files.entries()) {
    const text = texts[i]!;
    const lines = text.split("\n").filter((l) => l.toLowerCase().includes(needle));
    if (lines.length || f.title.toLowerCase().includes(needle)) hits.push({ path: f.path, title: f.title, lines: lines.slice(0, 3).map((l) => l.trim().slice(0, 200)), ...(f.page ? { page: f.pageError ? "broken" as const : "ok" as const } : {}) });
    if (hits.length >= 80) break;
  }
  return { q, hits, errors };
}
