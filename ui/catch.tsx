// The user's words: "when I click on that, I just stay there with the footer". While Desk is full screen (the user hasn't
// chosen bb's normal view with the footer's bb menu item),
// bb's own navigation to a chat (a parent link, an @thread link in a message, anything that opens bb's chat page) is
// turned into Desk's Chat tab with that chat, replacing the entry, so Desk and its footer stay.
// bb's SDK gives no route hook to an app-wide layer, so the address is watched (history changes and a short poll).
import { useEffect } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { OPEN_FILE_EVENT, serverFile } from "./filelink.js";
import { isFullScreen } from "./full.js";
import { openOutside } from "./mac.js";

const THREAD_ROUTE = /\/threads\/(thr_[a-z0-9]+)(?:\/|$)/;

export function DeskCatch() {
  const bbNav = useBbNavigate();
  useEffect(() => {
    let last = "";
    const check = () => {
      const path = window.location.pathname;
      if (path === last) return;
      last = path;
      if (!isFullScreen() || path.startsWith("/plugins/desk/")) return;
      // bb opened at its start page: straight into Desk's Inbox.
      if (path === "/") {
        try {
          bbNav.toPluginPanel("desk", { subPath: "inbox", replace: true });
        } catch (e) {
          console.error("Desk: couldn't open Desk at bb's start", e);
        }
        return;
      }
      const m = THREAD_ROUTE.exec(path);
      if (!m) return;
      try {
        bbNav.toPluginPanel("desk", { subPath: `chat/${m[1]}`, replace: true });
      } catch (e) {
        console.error("Desk: couldn't keep the chat in Desk", path, e);
      }
    };
    // Over where the user is; back returns.
    const openFile = (path: string) => {
      const at = /^\/plugins\/desk\/desk\/(.+)$/.exec(window.location.pathname);
      const chat = THREAD_ROUTE.exec(window.location.pathname);
      const params = new URLSearchParams(at ? window.location.search : "");
      params.delete("o");
      params.delete("leave");
      params.set("file", path);
      try {
        bbNav.toPluginPanel("desk", { subPath: at ? decodeURI(at[1]!) : chat ? `chat/${chat[1]}` : "chat", experimental_search: `?${params.toString()}` });
      } catch (err) {
        console.error("Desk: couldn't open the file", path, err);
      }
    };
    const onOpenFile = (e: Event) => openFile((e as CustomEvent<string>).detail);
    // A tap on a link to a chat (bb's parent link, an @thread link): opened in Desk's Chat tab before bb handles it,
    // so Desk never leaves the screen and back returns to the chat before (a new history entry, like any chat Desk opens).
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a) return;
      const file = serverFile(a.getAttribute("href")!, window.location.origin);
      if (!file && !isFullScreen()) return;
      let url: URL;
      try {
        url = new URL(a.getAttribute("href")!, window.location.href);
      } catch {
        return;
      }
      // A link to a file on the server ([name](/abs/page.html) in a chat, on a card, in a task): no browser opens it from a web page, so
      // Desk shows it on a screen of its own over where the user is; back returns.
      if (file) {
        e.preventDefault();
        e.stopPropagation();
        openFile(file);
        return;
      }
      if (url.origin !== window.location.origin) {
        // The Mac app would open it in bb's side panel, over half of Desk. A phone and a browser open a new tab anyway.
        if (!/^https?:$/.test(url.protocol) || !openOutside(url.href)) return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const m = THREAD_ROUTE.exec(url.pathname);
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        bbNav.toPluginPanel("desk", { subPath: `chat/${m[1]}` });
      } catch (err) {
        console.error("Desk: couldn't open the chat in Desk", url.pathname, err);
      }
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener(OPEN_FILE_EVENT, onOpenFile);
    // Anything else that takes bb to a chat page (not a link): the address is replaced by Desk's Chat tab.
    const t = window.setInterval(check, 150);
    window.addEventListener("popstate", check);
    check();
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(OPEN_FILE_EVENT, onOpenFile);
      window.clearInterval(t);
      window.removeEventListener("popstate", check);
    };
  }, [bbNav]);
  return null;
}
