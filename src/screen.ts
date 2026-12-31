// A card drawn as a whole screen by its agent: which of the card's answers the screen itself offers. What it doesn't
// offer, Desk shows under it as before, so no answer is ever out of reach. Used by the app and by `bb desk card new`.

/** A short fingerprint of a drawing, to tell whether the one on the user's screen is still the current one. */
export const stampOf = (html: string) => {
  let h = 0;
  for (let i = 0; i < html.length; i++) h = (h * 31 + html.charCodeAt(i)) | 0;
  return `${html.length}.${h}`;
};

type Shape = { options: string[]; items: { label: string }[]; drafts: { option: string | null; text: string }[]; hasPage: boolean };

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", ndash: "–", mdash: "—", hellip: "…", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß" };
const decode = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff))).replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff))).replace(/&(\w+);/g, (all, n: string) => ENT[n] ?? all);
const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();
/** The words on the screen, without tags, scripts and styles. */
export const wordsOf = (html: string) => squeeze(decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/?(b|i|em|strong|span|mark|a|u|small|code)\b[^>]*>/gi, "").replace(/<[^>]*>/g, " ")));

const attrs = (html: string, name: string) => new Set([...html.matchAll(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "gi"))].map((m) => squeeze(decode(m[1] ?? m[2] ?? ""))));

export function leftForDesk(html: string, c: Shape): { options: string[]; items: boolean; drafts: { option: string | null; text: string }[]; page: boolean } {
  const answers = attrs(html, "data-answer");
  const yes = attrs(html, "data-yes");
  const no = attrs(html, "data-no");
  const words = c.drafts.length ? wordsOf(html) : "";
  // A text that goes to someone is only taken as shown when it stands on the screen word for word.
  const shown = (t: string) => words.includes(squeeze(t));
  const drafts = c.drafts.filter((d) => !shown(d.text));
  return {
    options: c.options.filter((o) => !answers.has(squeeze(o)) || drafts.some((d) => d.option === o || d.option === null)),
    items: c.items.some((i) => !yes.has(squeeze(i.label)) || !no.has(squeeze(i.label))) || (c.items.length > 0 && !/\sdata-send-rows\b/i.test(html)),
    drafts,
    page: c.hasPage && !/\sdata-open-page\b/i.test(html),
  };
}
/** Buttons on the screen that name an answer the card doesn't have: they couldn't work. */
export function unknownAnswers(html: string, c: Shape): string[] {
  const known = new Set(c.options.map(squeeze));
  const rows = new Set(c.items.map((i) => squeeze(i.label)));
  return [...[...attrs(html, "data-answer")].filter((a) => !known.has(a)), ...[...attrs(html, "data-yes"), ...attrs(html, "data-no")].filter((a) => !rows.has(a))];
}
