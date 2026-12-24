// A file on this server, opened from a link in a chat (bb draws [name](/abs/page.html) as a file:// link, which no
// browser opens from a web page). Read only. Files that hold secrets, and hidden folders, are refused.
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { imageType, takeImages } from "./images.js";

export type HostFile = {
  path: string;
  name: string;
  kind: "html" | "md" | "text" | "image" | "other";
  size: number;
  mtime: number;
  text?: string;
  /** HTML: its pictures, by key (data-desk-img). An image: itself, under "self". */
  images?: Record<string, string>;
  /** A note or a page of the notes: Knowledge shows it, under this path. */
  knowledge?: { path: string; title: string };
};
const MAX_FILE = 30 * 1024 * 1024;
const MAX_PLAIN = 1024 * 1024;
/** The home folder of the user bb runs as, and where servers usually keep files. */
const ROOTS = [`${homedir()}/`, "/tmp/", "/private/tmp/", "/private/var/folders/", "/opt/", "/srv/", "/var/www/"];
/** The one hidden folder with files made for the user: bb's own (chats' files, workspaces, skills). */
const BB_OPEN = ["thread-storage", "skills", "plugins/environment-personal-workspace"];
let bbDir = join(homedir(), ".bb");
/** bb's data folder, told once at the start (server.ts). */
export const setBbDir = (dir: string) => void (bbDir = dir);
const SECRET_DIR = /^(\.?secrets?|mac-secrets|credentials?|private-keys?)$/i;
const SECRET_FILE = /(^\.|\.env$|\.(pem|key|p12|pfx|jks|keystore|kdbx|p8)$|(^|[._-])(token|tokens|secret|secrets|password|passwords|credential|credentials|cookies?)([._-]|$)|^auth)/i;

/** `within`: the notes folder (a real path). It can be anywhere, also hidden: the user named it as their notes. */
export function refusal(real: string, within?: string): string | null {
  const notes = within && real.startsWith(`${within}/`) ? `${within}/` : null;
  if (!notes && !ROOTS.some((r) => real.startsWith(r))) return "it is outside the folders Desk opens files from";
  const open = notes ?? BB_OPEN.map((f) => join(bbDir, f) + "/").find((f) => real.startsWith(f));
  const rest = open ? `/${real.slice(open.length)}` : real;
  const segs = rest.split("/").filter(Boolean);
  const dirs = segs.slice(0, -1);
  if (dirs.some((s) => SECRET_DIR.test(s)) || SECRET_FILE.test(basename(real))) return "its name or folder says it may hold passwords or keys";
  if (dirs.some((s) => s.startsWith("."))) return "it is in a hidden folder";
  return null;
}

/** The path a link means: file://, a trailing :12 (line) or #part taken off. */
export function linkPath(href: string): string {
  let p = href.replace(/^file:\/\/(localhost)?/i, "").split("#")[0]!.split("?")[0]!;
  try {
    p = decodeURIComponent(p);
  } catch {
    /* as written */
  }
  return p.replace(/:\d+(-\d+)?(:\d+)?$/, "");
}

/** `within`: the notes folder, for one of its pages: it may lie anywhere, and the page's pictures come only from there. */
export async function hostFile(raw: string, within?: string): Promise<HostFile> {
  const path = linkPath(raw);
  if (!path.startsWith("/")) throw new Error(`“${raw}” isn't a full path, so Desk doesn't know which file is meant.`);
  let real: string;
  try {
    real = await realpath(path);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(code === "ENOENT" ? `There is no such file on the server (moved, deleted, or on another machine): ${path}` : `${path}: ${(e as Error).message}`);
  }
  const no = refusal(real, within);
  if (no) throw new Error(`Desk doesn't open ${path}: ${no}.`);
  const st = await stat(real);
  if (st.isDirectory()) throw new Error(`${path} is a folder, not a file.`);
  if (!st.isFile()) throw new Error(`${path} isn't a file.`);
  const base = { path, name: basename(path), size: st.size, mtime: st.mtimeMs };
  if (st.size > MAX_FILE) throw new Error(`${path} is ${Math.round(st.size / 1048576)} MB, too big to show here (at most ${MAX_FILE / 1048576} MB).`);
  const data = await readFile(real);
  if (/\.html?$/i.test(path)) {
    const t = takeImages(data.toString("utf8"), { dir: dirname(real), strict: false, ...(within ? { within } : {}) });
    return { ...base, kind: "html", text: t.html, images: Object.fromEntries(t.images.map((i) => [i.key, `data:${i.mime};base64,${i.data.toString("base64")}`])) };
  }
  const mime = imageType(data);
  if (mime) return { ...base, kind: "image", images: { self: `data:${mime};base64,${data.toString("base64")}` } };
  if (data.subarray(0, 8000).includes(0)) return { ...base, kind: "other" };
  const text = data.subarray(0, MAX_PLAIN).toString("utf8") + (data.length > MAX_PLAIN ? "\n\n… (only the first 1 MB is shown)" : "");
  return { ...base, kind: /\.(md|markdown)$/i.test(path) ? "md" : "text", text };
}
