// The Chat tab: bb's real chat (ThreadChat) for the chat the user last had open, under one small header for switching
// chats: ☰ for all chats (on a wide screen they are the left column), ‹ from the chief back to the chat before.
// Which chat was open last is kept on Desk's server, so a reload or another device opens the same one.
import { ThreadChat, experimental_useSidebarThreads as useSidebarThreads, useSdk } from "@get-bb/plugin-sdk/app";
import { Archive, ChevronLeft, Menu, MoreHorizontal, Plus, Star } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatLinks } from "../../src/views";
import { ChatList } from "../chat/ChatList.js";
import { NewChat, useNewChatFailed } from "../chat/NewChat.js";
import { ArchiveChat } from "../chat/parts.js";
import { buildTree, chatInfo } from "../chat/tree.js";
import { AlertBox, cn, ErrorLine } from "../bits.js";
import { errText, useDeskRpc, useLive, useNav, withTimeout } from "../data.js";
import { loc } from "../route.js";

export function Chat() {
  const nav = useNav();
  const rpc = useDeskRpc();
  // The open chat is in the address (chat/<threadId>, ui/route.ts): opening another chat is a new screen, so the
  // phone's back returns to the chat before. The list of chats and the ⋯ menu are sheets: back closes them first.
  const here = nav.locOf("chat");
  const [initial, setInitial] = useState<string | null>(null);
  const creating = here.rest[0] === "new";
  const current = creating ? null : (here.rest[0] ?? initial);
  const [prev, setPrev] = useState<string | null>(null);
  const listOpen = !nav.wide && nav.tab === "chat" && here.overlay === "chats";
  // The chat's ⋯ menu (archiving lives here, not on the list rows) and its confirm step.
  const menu: "closed" | "open" | "archive" = nav.tab === "chat" && here.overlay === "menu" ? "open" : nav.tab === "chat" && here.overlay === "archive" ? "archive" : "closed";
  const setMenu = (m: "closed" | "open" | "archive") => (m === "closed" ? nav.closeOverlay() : nav.openOverlay(m === "open" ? "menu" : "archive"));
  const setListOpen = (o: boolean) => (o ? nav.openOverlay("chats") : nav.closeOverlay());
  const [lastError, setLastError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const chosen = useRef(false);
  const tabRef = useRef(nav.tab);
  tabRef.current = nav.tab;
  const overlayRef = useRef(here.overlay);
  const paramsRef = useRef(here.params);
  paramsRef.current = here.params;
  overlayRef.current = here.overlay;

  const live = useSidebarThreads();
  const sdk = useSdk();
  const links = useLive((r) => r.call("chatLinks", null) as Promise<ChatLinks>, [], 60_000);
  const tree = useMemo(() => buildTree(live.threads, nav.chief), [live.threads, nav.chief]);
  const info = useMemo(() => chatInfo(links.data?.links), [links.data]);

  // A small thing in the background: it tries again by itself, later and later, and only for the newest chat. After
  // three tries a small line says so; once it works, what went wrong goes into Desk's log.
  const saving = useRef<{ timer?: number }>({});
  const save = useCallback(
    (threadId: string) => {
      window.clearTimeout(saving.current.timer);
      const mine: { timer?: number } = (saving.current = {});
      let tries = 0;
      let why = "";
      const go = () =>
        withTimeout(rpc.call("setLastChat", { threadId, ...(why ? { late: `${tries} tries failed, the last one: ${why}`.slice(0, 500) } : {}) }), 15_000, "remembering the open chat").then(
          () => saving.current === mine && setSaveError(null),
          (e) => {
            if (saving.current !== mine) return;
            tries++;
            why = errText(e);
            if (tries >= 3) setSaveError(why);
            mine.timer = window.setTimeout(go, [2_000, 8_000][tries - 1] ?? 60_000);
          },
        );
      void go();
    },
    [rpc],
  );
  useEffect(
    () => () => {
      window.clearTimeout(saving.current.timer);
      saving.current = {};
    },
    [],
  );

  // Each chat that comes on screen: remembered on Desk's server (a reload or another device opens it), and the one
  // before it kept for the chief's Back.
  const shownChat = useRef<string | null>(null);
  useEffect(() => {
    if (!current || shownChat.current === current) return;
    if (shownChat.current) setPrev(shownChat.current);
    const first = shownChat.current === null;
    shownChat.current = current;
    if (!first || here.rest[0]) save(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const open = (id: string) => {
    chosen.current = true;
    if (id === current) {
      if (here.overlay) nav.closeOverlay();
      return;
    }
    nav.push(loc("chat", [id]));
  };

  // Without a chat in the address: the chat the user last had open (the chief when there is none, or when it can't be
  // read), written into the address without a new history entry (only while the user is on this tab).
  const bare = !here.rest[0];
  useEffect(() => {
    // "+" or a chat opened meanwhile: the late answer must not replace it.
    if (!bare) {
      chosen.current = true;
      return;
    }
    chosen.current = false;
    let timer: number | undefined;
    // Right after a ‹ or Cancel Desk drops every move for a moment (a double tap), this one too when the answer comes
    // fast: written again until it stands.
    const name = (id: string) => {
      if (!id || chosen.current || tabRef.current !== "chat") return; // no chat yet and no chief: nothing to name
      nav.go(loc("chat", [id], paramsRef.current, overlayRef.current ?? null), { replace: true }); // ☰ tapped meanwhile, or a page over the tab (Usage, a file), stays open
      timer = window.setTimeout(() => name(id), 250);
    };
    withTimeout(rpc.call("lastChat", null) as Promise<{ threadId: string | null }>, 15_000, "reading the last open chat")
      .then((r) => {
        if (chosen.current) return;
        const id = r.threadId ?? nav.chief;
        setInitial(id);
        name(id);
      })
      .catch((e) => {
        setLastError(errText(e));
        if (!chosen.current) setInitial(nav.chief);
      });
    return () => window.clearTimeout(timer);
    // On opening the tab, and after leaving a new chat that was opened by its address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare]);

  const isChief = current === nav.chief;
  const activeThread = current ? (tree.byId.get(current) ?? live.threads.find((t) => t.id === current)) : undefined;
  // Not among the active chats: ask bb for that one chat directly (reading the whole archived list took up to 40 s).
  type Lookup = { id: string; state: "loading" | "found" | "archived" | "missing" | "error"; title?: string | null; error?: string };
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [lookupTry, setLookupTry] = useState(0);
  const needLookup = !!current && live.status === "ready" && !activeThread ? current : null;
  useEffect(() => {
    if (!needLookup) return;
    let alive = true;
    setLookup({ id: needLookup, state: "loading" });
    withTimeout(sdk.threads.get({ threadId: needLookup } as never) as Promise<unknown>, 15_000, "looking up this chat")
      .then((r) => {
        const o = r as Record<string, unknown>;
        const t = (o && typeof o === "object" && "thread" in o && o.thread ? o.thread : o) as { title?: string | null; titleFallback?: string | null; archivedAt?: number | null; deletedAt?: number | null } | null;
        if (!alive) return;
        if (!t || t.deletedAt) setLookup({ id: needLookup, state: "missing" });
        else setLookup({ id: needLookup, state: t.archivedAt ? "archived" : "found", title: t.title ?? t.titleFallback ?? null });
      })
      .catch((e) => {
        if (!alive) return;
        // bb answers a missing chat with HTTP 404 {"code":"thread_not_found"} (a BbHttpError: status, code). Anything
        // else (timeout, offline, another error) is an error the user sees, with Try again.
        const err = e as { status?: unknown; code?: unknown } | null;
        const gone = !!err && typeof err === "object" && err.status === 404 && err.code === "thread_not_found";
        setLookup(gone ? { id: needLookup, state: "missing" } : { id: needLookup, state: "error", error: errText(e) });
      });
    return () => {
      alive = false;
    };
  }, [needLookup, lookupTry, sdk]);
  const look = lookup && lookup.id === current ? lookup : null;
  const thread = activeThread ? { displayTitle: activeThread.displayTitle, isArchived: false } : look?.state === "archived" || look?.state === "found" ? { displayTitle: look.title ?? "Chat", isArchived: look.state === "archived" } : undefined;
  const i = current ? info.get(current) : undefined;
  const missing = !!current && live.status === "ready" && !activeThread && look?.state === "missing";
  const lookingUp = !!current && !activeThread && (live.status !== "ready" || !look || look.state === "loading");

  const newFailed = useNewChatFailed();
  const startNew = () => nav.push(loc("chat", ["new"]));
  const list = (
    <ChatList tree={tree} status={live.status} info={info} linksError={links.error} chief={nav.chief} current={current} onOpen={open} onNew={startNew} newFailed={newFailed} onUsage={() => nav.push({ ...here, overlay: null, params: { ...here.params, usage: "today" } })} onClose={nav.wide ? undefined : () => setListOpen(false)} />
  );

  const header = (
    <div className="shrink-0 border-b">
      {/* One small line, only for switching chats: ☰ all chats, the title in full (it wraps, never
          cut off), Back from the chief to the chat before, ⋯ for archiving. */}
      <div className="flex min-h-9 items-center gap-0.5 px-1">
        {!nav.wide ? (
          <button type="button" onClick={() => setListOpen(true)} aria-label="All chats" className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-accent">
            <Menu className="size-4" />
          </button>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1 px-1 py-1">
          {isChief ? <Star className="size-3.5 shrink-0 fill-current text-amber-500" aria-label="the chief" /> : null}
          <span className="min-w-0 break-words text-[14px] font-semibold leading-tight">{thread?.displayTitle ?? (isChief ? "Chief of staff" : current ? "Chat" : "")}</span>
        </div>
        {!nav.wide && !creating ? (
          <button type="button" onClick={startNew} aria-label="New chat" className="relative flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-accent">
            <Plus className="size-4" />
            {newFailed ? <span className="absolute right-0.5 top-0.5 size-2.5 rounded-full bg-red-600" aria-label="the last start failed" /> : null}
          </button>
        ) : null}
        {isChief && prev ? (
          <button
            type="button"
            onClick={() => nav.goBackTo(loc("chat", [prev]))}
            aria-label={`Back to ${(tree.byId.get(prev)?.displayTitle ?? live.threads.find((t) => t.id === prev)?.displayTitle) || "the chat before"}`}
            title={(tree.byId.get(prev)?.displayTitle ?? live.threads.find((t) => t.id === prev)?.displayTitle) || "Back"}
            className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-accent"
          >
            <ChevronLeft className="size-4" />
          </button>
        ) : null}
        {activeThread && !isChief ? (
          <button type="button" onClick={() => setMenu(menu === "closed" ? "open" : "closed")} aria-expanded={menu !== "closed"} aria-label="More for this chat" className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-accent">
            <MoreHorizontal className="size-4" />
          </button>
        ) : null}
      </div>
      {activeThread && menu === "open" ? (
        <div className="border-t px-1 py-0.5">
          <button type="button" onClick={() => setMenu("archive")} className="flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-[13px] hover:bg-accent">
            <Archive className="size-3.5 text-muted-foreground" /> Archive this chat…
          </button>
        </div>
      ) : null}
      {activeThread && menu === "archive" ? (
        <div className="border-t pt-2">
          <ArchiveChat t={activeThread} below={countBelow(live.threads, activeThread.id)} responsible={!!i?.tasks.some((l) => l.responsible && l.state === "open")} onDone={() => setMenu("closed")} onCancel={() => setMenu("closed")} />
        </div>
      ) : null}
      {missing ? <div className="px-4 pb-1.5 text-[13px] text-muted-foreground">This chat doesn't exist in bb any more (deleted, or from another bb).</div> : null}
      {lookingUp ? <div className="px-4 pb-1.5 text-[13px] text-muted-foreground" role="status">Looking up this chat…</div> : null}
      {look?.state === "error" ? (
        <ErrorLine className="mx-3 mb-2">
          Couldn't look up this chat: {look.error}{" "}
          <button type="button" className="underline" onClick={() => setLookupTry((n) => n + 1)}>
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {lastError ? <AlertBox role="status" closeKey="read" className="px-4 pb-1.5 text-xs text-muted-foreground">{nav.chief ? "The chief's chat is open: which" : "Which"} chat you had open last couldn't be read.</AlertBox> : null}
      {saveError ? <AlertBox role="status" closeKey="save" className="px-4 pb-1.5 text-xs text-muted-foreground">Not remembered yet as your last chat, trying again.</AlertBox> : null}
    </div>
  );

  const chat = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {header}
      {current ? <ThreadChat key={current} threadId={current} variant={nav.wide ? "full" : "compact"} className="min-h-0 flex-1" /> : <div className="p-8 text-center text-sm text-muted-foreground">Opening your last chat…</div>}
    </div>
  );

  const pane = creating ? (
    <NewChat hasChief={!!nav.chief} onLeave={() => nav.up(loc("chat", []))} onOpen={(id) => nav.go(loc("chat", [id]), { replace: true })} onScreen={nav.tab === "chat"} />
  ) : (
    chat
  );

  if (nav.wide)
    return (
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[340px] shrink-0 flex-col border-r" aria-label="All chats">
          {list}
        </aside>
        {pane}
      </div>
    );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {pane}
      <div
        className={cn("absolute inset-0 z-20 flex flex-col overflow-hidden bg-background transition-transform duration-200 ease-out", listOpen ? "translate-x-0" : "pointer-events-none -translate-x-full")}
        aria-hidden={!listOpen}
        inert={!listOpen}
      >
        {list}
      </div>
    </div>
  );
}

/** How many chats sit under a chat (at any depth), among the threads bb listed. */
function countBelow(threads: readonly { id: string; parentThreadId: string | null; isArchived: boolean }[], id: string): number {
  const kids = new Map<string, string[]>();
  for (const t of threads) if (t.parentThreadId && !t.isArchived) kids.set(t.parentThreadId, [...(kids.get(t.parentThreadId) ?? []), t.id]);
  let n = 0;
  const walk = (x: string) => (kids.get(x) ?? []).forEach((k) => (n++, walk(k)));
  walk(id);
  return n;
}
