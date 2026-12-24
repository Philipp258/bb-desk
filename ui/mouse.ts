// What a computer with a mouse and a keyboard expects, and a phone doesn't have.
import type { KeyboardEvent, MouseEvent, WheelEvent } from "react";

export const withMouse = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/** Enter sends, Shift+Enter is a new line, as in bb's own chat field. On a phone Enter stays a new line. */
export function enterSends(e: KeyboardEvent<HTMLTextAreaElement>, send: () => void) {
  if (e.key !== "Enter" || e.shiftKey || e.altKey || e.nativeEvent.isComposing || !withMouse()) return;
  e.preventDefault();
  send();
}

/** A button that is only a symbol says what it is when the mouse rests on it. */
export function nameOnHover(e: MouseEvent) {
  const b = (e.target as Element).closest?.<HTMLElement>("button[aria-label]");
  if (!b || (b.title && !b.dataset.named) || !withMouse()) return;
  b.dataset.named = "1";
  b.title = b.getAttribute("aria-label")!;
}

/** The wheel beside a narrow column scrolls the column. */
export function scrollBeside(e: WheelEvent, column: HTMLElement | null) {
  if (!column || e.ctrlKey || column.parentElement?.contains(e.target as Node)) return;
  column.scrollTop += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
}
