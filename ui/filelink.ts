// Links that mean a file on the server. In a chat bb draws [name](/abs/x.txt) as file:///abs/…; on a card or a task
// it stays /abs/…, which a browser takes for a page of this site: a tap would open a new tab with nothing in it.
// Both open on Desk's file screen (ui/catch.tsx).

import { openOutside } from "./mac.js";

/** The folders Desk opens files from (src/files.ts, ROOTS); bb has no pages of its own under them. */
const SERVER_FOLDER = /^\/(root|home|Users|tmp|opt|srv|var\/www)\//;
export const OPEN_FILE_EVENT = "desk-open-file";

/** The file a link means, or null for any other link. */
export function serverFile(href: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.protocol !== "file:" && !(url.origin === origin && SERVER_FOLDER.test(url.pathname))) return null;
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return url.pathname;
  }
}

/** An outside page: in the Mac app the user's normal browser, else a new tab (an installed app on the phone shows it over itself). */
export function openWeb(url: string) {
  if (!/^https?:/i.test(url) || !openOutside(url)) window.open(url, "_blank", "noopener,noreferrer");
}

/** A link tapped inside a drawn card or a page: a file on the server in Desk, everything else in a new tab. */
export function openFrameLink(url: string) {
  const file = serverFile(url, window.location.origin);
  if (file) window.dispatchEvent(new CustomEvent(OPEN_FILE_EVENT, { detail: file }));
  else openWeb(url);
}
