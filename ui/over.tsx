// What bb itself opens while Desk is full screen: its right panel (files, terminals, in the Mac app web pages) and its
// dialogs (an image, a message's actions). Desk's layer lies over bb's page (ui/full.tsx), so the panel opened under it,
// its ✕ too, and in the Mac app the web page in it lay on Desk without any bar.
// Now Desk makes room for the panel, and on a touch screen the phone's back closes panel or dialog and nothing else.
// bb's SDK says nothing about either, so they are looked for by bb's own names for them; if bb renames them, it is as before.
import { useEffect, useState } from "react";

const SIDE = "#thread-detail-secondary-panel";
// An image's dialog carries no data-state at all; closed ones stay in the page, inert.
const DIALOG = '[role="dialog"]:not([data-state="closed"]):not([inert]):not([data-sidebar])';
const HIDE = 'button[aria-label^="Hide right panel"], button[aria-label^="Close right panel"]';

const shown = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 40 && r.height > 40 && r.left < window.innerWidth - 20 && getComputedStyle(e).visibility !== "hidden";
};
const inDesk = (e: Element) => !!e.closest("[data-desk-root]");
const all = () => [...document.querySelectorAll(DIALOG)].filter((e) => !inDesk(e) && shown(e));
/** bb's right panel as a sheet over the whole phone screen. */
const drawer = () => all().find((e) => e.querySelector(HIDE)) ?? null;
const dialogs = () => all().filter((e) => !e.querySelector(HIDE));

function closeTop() {
  const d = dialogs().at(-1);
  if (d) {
    (d.contains(document.activeElement) ? document.activeElement! : d).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    return;
  }
  const p = drawer();
  if (!p) return;
  const b = p.querySelector<HTMLButtonElement>(HIDE) ?? document.querySelector<HTMLButtonElement>(HIDE);
  if (b) b.click();
  else console.error("Desk: bb's side panel has no button to close it any more");
}

/** The room bb's panel takes: "over" (a phone: it covers the screen, Desk goes under it) or its width at the right. */
export type Room = { over: boolean; right: number };
const NONE: Room = { over: false, right: 0 };

const MARK = "deskOver";
const marked = () => !!(window.history.state as Record<string, unknown> | null)?.[MARK];

export function useOver(active: boolean): Room {
  const [room, setRoom] = useState<Room>(NONE);
  useEffect(() => {
    if (!active) return setRoom(NONE);
    const touch = window.matchMedia("(pointer: coarse)").matches;
    let open = false;
    let settling = 0;
    const look = () => {
      const p = drawer();
      const s = p ? null : [...document.querySelectorAll(SIDE)].find((e) => !inDesk(e) && shown(e));
      const right = s ? Math.max(0, Math.round(window.innerWidth - s.getBoundingClientRect().left)) : 0;
      setRoom((r) => (r.over === !!p && r.right === right ? r : { over: !!p, right }));
      if (!touch || Date.now() < settling) return;
      const now = !!p || dialogs().length > 0;
      if (now && !open && !marked()) {
        // An entry of the same screen (same number for bb's router): back takes it away and so closes what is open.
        window.history.pushState({ ...(window.history.state as object | null), [MARK]: true }, "");
      } else if (!now && marked()) {
        // Closed by its own ✕, or come back to later: the entry has done its work.
        settling = Date.now() + 400;
        window.history.back();
      }
      open = now;
    };
    const onPop = () => {
      if (!open || marked()) return;
      settling = Date.now() + 400; // its closing takes a moment; what is still open then gets an entry of its own again
      closeTop();
      open = false;
    };
    const t = window.setInterval(look, 150);
    const seen = new MutationObserver(look);
    seen.observe(document.body, { childList: true });
    window.addEventListener("popstate", onPop);
    window.addEventListener("resize", look);
    look();
    return () => {
      window.clearInterval(t);
      seen.disconnect();
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("resize", look);
    };
  }, [active]);
  return active ? room : NONE;
}
