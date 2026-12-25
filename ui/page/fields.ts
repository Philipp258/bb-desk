// What the user typed in the fields of a page (ui/page/Page.tsx), kept on this device until it is sent.
export type PageFields = Record<string, { v: string | boolean; text?: boolean }>;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
/**
 * What is still unsent after the page sent `text`: the text fields whose words aren't in it, and the ticks. A page with
 * several parts sends one of them and keeps the others. If none of the user's words are found in the text (the page rewrote
 * them), nothing counts as unsent: a text already sent must not come back.
 */
export function afterSend(fields: PageFields, text: string): PageFields {
  const t = flat(text);
  const all = Object.entries(fields);
  const words = all.filter(([, f]) => f.text && flat(String(f.v)));
  const left = words.filter(([, f]) => !t.includes(flat(String(f.v))));
  if (!left.length || left.length === words.length) return {};
  return Object.fromEntries(all.filter(([k, f]) => !f.text || left.some(([l]) => l === k)));
}
