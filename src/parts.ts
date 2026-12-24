// The library of parts for cards: one Markdown file per part in the skill "desk-cards" (parts/<name>.md), and in a
// folder of your own (setting partsDir), so the library grows without a release. A file's first line after the title says what it is for; its ```css and
// ```js blocks are the part itself, its ```html block an example. A card that uses a part (its name, k-<name>, anywhere
// in the HTML) gets a copy of that part written into it, so a card never changes when a part does.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export type Part = { name: string; what: string; css: string; js: string; example: string; path: string };

export function parsePart(name: string, text: string, path = ""): Part {
  const block = (lang: string) => [...text.matchAll(new RegExp("^```" + lang + "[^\\n]*\\n([\\s\\S]*?)^```", "gm"))].map((m) => m[1]!.trim()).join("\n");
  const what = text.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#") && !l.startsWith("```")) ?? "";
  return { name, what, css: block("css"), js: block("js"), example: block("html"), path };
}

/** The parts of several folders; a part in a later folder replaces one of the same name. A folder that isn't there has none. */
export function readParts(...dirs: string[]): Part[] {
  const all = new Map(dirs.filter((d) => d && existsSync(d)).flatMap((d) => read(d).map((p) => [p.name, p] as const)));
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function read(dir: string): Part[] {
  return readdirSync(dir)
    .filter((f) => /^[a-z][a-z0-9-]*\.md$/.test(f))
    .sort()
    .map((f) => parsePart(f.slice(0, -3), readFileSync(join(dir, f), "utf8"), join(dir, f)));
}

/** The HTML with the parts it uses written in front of it, and their names. */
export function withParts(html: string, parts: Part[]): { html: string; used: string[] } {
  const used = parts.filter((p) => new RegExp(`(^|[^\\w-])k-${p.name}(?![\\w])`).test(html));
  // A part may use another one.
  for (let again = true; again; ) {
    again = false;
    for (const p of parts) if (!used.includes(p) && used.some((u) => new RegExp(`(^|[^\\w-])k-${p.name}(?![\\w])`).test(u.js))) (used.push(p), (again = true));
  }
  if (!used.length) return { html, used: [] };
  const css = used.map((p) => p.css).filter(Boolean).join("\n").replace(/<\/style/gi, "<\\/style");
  const js = used.filter((p) => p.js).map((p) => `(function(){${p.js.replace(/<\/script/gi, "<\\/script")}\n})();`).join("\n");
  const add = `<style data-parts="${used.map((p) => p.name).join(" ")}">${css}</style>${js ? `<script>document.addEventListener("DOMContentLoaded",function(){${js}});</script>` : ""}`;
  const at = /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
  const i = at ? at.index + at[0].length : 0;
  return { html: html.slice(0, i) + add + html.slice(i), used: used.map((p) => p.name) };
}
