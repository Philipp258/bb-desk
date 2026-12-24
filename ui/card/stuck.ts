// A drawing whose script never ends freezes the whole page (its frame shares the page's thread), and since the inbox
// opens on the same card again, it would freeze it every time. So the card is noted before its drawing starts and the
// note is taken away once it has drawn (or the user leaves). A note still there at the next opening means it got stuck: the
// card is shown plainly, with the reason.
const KEY = "desk.screen.starting";
const sum = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}.${h}`;
};
const mark = (cardId: string, html: string) => `${cardId}:${sum(html)}`;

/** Whether this drawing was started before and never got to the end. Another drawing of the same card starts afresh. */
export function gotStuck(cardId: string, html: string): boolean {
  try {
    return window.localStorage.getItem(KEY) === mark(cardId, html);
  } catch {
    return false; // no storage: no guard
  }
}
export function starting(cardId: string, html: string): void {
  try {
    window.localStorage.setItem(KEY, mark(cardId, html));
  } catch {
    /* no storage: no guard */
  }
}
export function started(cardId: string, html: string): void {
  try {
    if (window.localStorage.getItem(KEY) === mark(cardId, html)) window.localStorage.removeItem(KEY);
  } catch {
    /* no storage: no guard */
  }
}
