// Text written for agents or as Markdown, turned into plain lines the user can read in a list.

/** One Markdown line as plain text: no **, `, [[links]], [text](url), list or heading marks, front-matter keys. */
export function plainLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "") // list marks
    .replace(/^\s*#{1,6}\s+/, "") // headings
    .replace(/^\s*>\s?/, "") // quotes
    .replace(/^(?:name|description|summary|title|type|metadata|tags?):\s*/i, "") // front matter keys
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => (b ?? a).replace(/-/g, " ")) // [[wiki-links]]
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // [text](url), images
    .replace(/(\*\*|__)(.*?)\1/g, "$2") // bold
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, "$1$2") // italics
    .replace(/`([^`]*)`/g, "$1") // code
    // A line cut inside a bold, italic or code run leaves an unpaired marker: drop what is left of them.
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)[*_]+(?=\S)/g, "$1") // "*word" at a word's start
    .replace(/(\S)[*_]+(?=\s|[.,;:!?)]|$)/g, "$1") // "word*" at a word's end
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“](.*)["”]$/, "$1");
}

/** "chief-of-staff" → "Chief of staff"; "bb-coordinator" stays lower case at the start ("bb coordinator"). */
export function humanName(name: string): string {
  const s = name.replace(/[-_]+/g, " ").trim();
  if (/^bb\b/.test(s)) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Ends a text that was cut at a fixed length on the last whole word, with "…". */
function endOnWord(s: string, cutAt?: number): string {
  if (cutAt === undefined || s.length < cutAt) return s;
  const k = s.lastIndexOf(" ");
  return (k > 40 ? s.slice(0, k) : s).replace(/[\s,;:(–-]+$/, "") + "…";
}

/**
 * A skill's purpose from its description, in the skill's own words (it is written to agents; Desk doesn't rewrite it):
 * quotes and Markdown off, the "Use when …" sentences off. `cutAt`: the length the server cuts descriptions at, so a cut one ends on a whole word.
 */
export function skillPurpose(description: string | undefined, cutAt = 200): string | null {
  if (!description) return null;
  let s = plainLine(description.replace(/^["']|["']$/g, ""));
  const cut = description.length >= cutAt;
  const sentences = s.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((x) => !/^(use|trigger|invoke|call) (it |this )?(when|whenever|for|before|after|if)\b/i.test(x));
  const first = (kept.length ? kept : sentences)[0] ?? s;
  const wasCut = cut && first === sentences[sentences.length - 1];
  s = first;
  return wasCut ? endOnWord(s, 0) : s;
}

/**
 * A snippet around the first match, cut only at word boundaries, with "…" where text was left out. `wasCut`: the
 * line itself was already cut by the server (it ends mid-text).
 */
export function snippet(text: string, q: string, max = 120, wasCut = false): { lead: boolean; before: string; match: string; after: string; tail: boolean } {
  const k = text.toLowerCase().indexOf(q.toLowerCase());
  const at = k < 0 ? 0 : k;
  const len = k < 0 ? 0 : q.length;
  // Start: up to ~45 characters before the match, moved forward to the start of a word.
  let start = Math.max(0, at - 45);
  if (start > 0) {
    const sp = text.indexOf(" ", start);
    start = sp >= 0 && sp < at ? sp + 1 : at;
  }
  // End: within `max` characters of the start, moved back to the end of a word (never into the match).
  let end = Math.min(text.length, Math.max(start + max, at + len));
  if (end < text.length) {
    const sp = text.lastIndexOf(" ", end);
    end = sp > at + len ? sp : at + len;
  } else if (wasCut) {
    const sp = text.lastIndexOf(" ");
    if (sp > at + len) end = sp;
  }
  return {
    lead: start > 0,
    before: text.slice(start, at),
    match: text.slice(at, at + len),
    after: text.slice(at + len, end).replace(/[\s,;:(–-]+$/, ""),
    tail: end < text.length,
  };
}
