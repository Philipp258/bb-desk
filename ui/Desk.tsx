// The Desk app: four tabs with a footer (Inbox opens first, then Chat, Tasks, Knowledge). Each tab is mounted on
// first visit and kept, so switching tabs never loses the user's place (the card the user was on, the chat, the open task).
// A problem bar at the top says when something failed (open problems from the server, or the server unreachable).
import { useBbNavigate, useRealtimeConnectionState, type PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { recoverableLazy } from "./recover.js";
import { isMacApp, setMacMoves } from "./mac.js";
import { nameOnHover } from "./mouse.js";
import { onFrameHistoryKey } from "./page/frame.js";
import { AlertTriangle, BookOpen, Inbox as InboxIcon, ListChecks, Maximize2, MessageCircle, PanelLeft, Sprout } from "lucide-react";
import { enterFullScreen, exitFullScreen, takeRedraw, useCanFullScreen, useFullScreen } from "./full.js";
import { Component, Suspense, useCallback, useEffect, useMemo, useState, useRef, type ErrorInfo, type ReactNode } from "react";
import { AlertBox, cn, when } from "./bits.js";
import { readAhead } from "./knowledge/tree.js";
import { NavContext, useNav, useDeskRpc, useLive, errText, type DeskNav, isNetworkError } from "./data.js";
import { useKeepFailed } from "./drafts.js";
import { LEAVE_WINDOW_MS, entryAhead, entryBack, guardBehind, guardOf, historyIndex, isGuard, loc, locKey, locPath, locSearch, noteArrival, noteAt, noteEntry, nothingBehind, parseLoc, realOf, stepsBackTo, withoutOverlay, type Loc, type Tab } from "./route.js";
import { FileScreen } from "./FileScreen.js";
import { UsageTitle } from "./usage/words.js";
import type { Overview } from "../src/views";

// A tab's code comes from its own file. A file that can't be loaded (a release replaced it while the page was
// open) says so plainly and is tried again by itself, instead of crashing Desk.
const Inbox = recoverableLazy(() => import("./tabs/Inbox.js").then((m) => ({ default: m.Inbox })), "The Inbox");
const Chat = recoverableLazy(() => import("./tabs/Chat.js").then((m) => ({ default: m.Chat })), "The Chat tab");
const Tasks = recoverableLazy(() => import("./tabs/Tasks.js").then((m) => ({ default: m.Tasks })), "The Tasks tab");
const Knowledge = recoverableLazy(() => import("./tabs/Knowledge.js").then((m) => ({ default: m.Knowledge })), "The Knowledge tab");
const Improve = recoverableLazy(() => import("./tabs/Improve.js").then((m) => ({ default: m.Improve })), "The Improve tab");

const UsageScreen = recoverableLazy(() => import("./usage/UsageScreen.js").then((m) => ({ default: m.UsageScreen })), "The usage page");

const TABS: { id: Tab; label: string; icon: typeof InboxIcon }[] = [
  { id: "inbox", label: "Inbox", icon: InboxIcon },
  { id: "chat", label: "Chat", icon: MessageCircle },
  { id: "tasks", label: "Tasks", icon: ListChecks },
  { id: "knowledge", label: "Knowledge", icon: BookOpen },
  { id: "improve", label: "Improve", icon: Sprout },
];

/** Which tab Desk opens on when it is opened without an address (from bb's menu): the last one the user had open, kept in
 * this browser. If storage is blocked, it opens on the Inbox. */
const TAB_KEY = "desk:tab";
function savedTab(): Tab {
  try {
    const t = window.localStorage.getItem(TAB_KEY);
    return TABS.some((x) => x.id === t) ? (t as Tab) : "inbox";
  } catch {
    return "inbox";
  }
}
function saveTab(t: Tab) {
  try {
    window.localStorage.setItem(TAB_KEY, t);
  } catch {
    /* storage blocked: the tab just isn't remembered */
  }
}

/** The top screen of a tab (a tap on the tab the user is on goes there): the Inbox and a chat stay as they are, a task or
 * file goes back to its list (keeping the Tasks filter). */
function tabTop(t: Tab, here: Loc): Loc {
  if (t === "tasks") return loc("tasks", [], here.params.f ? { f: here.params.f } : {});
  if (t === "knowledge") return loc("knowledge");
  if (t === "improve") return loc("improve", [], here.params.v ? { v: here.params.v } : {});
  if (t === "inbox") return loc("inbox", here.rest.slice(0, 1));
  if (here.params.file || here.params.usage) return loc(t, here.rest);
  return withoutOverlay(here);
}

/** The tab in the browser's address right now (it can be ahead of what React has drawn). */
function tabInAddress(): Tab | null {
  const m = /\/plugins\/desk\/desk\/([^/?#]+)/.exec(window.location.pathname);
  return m && TABS.some((t) => t.id === m[1]) ? (m[1] as Tab) : null;
}

/** A tap on a tab while the browser is still going back is ignored for this long at most (a double tap on ‹ must not
 * go back twice and leave Desk). */
const BACK_SETTLE_MS = 800;
/** Taps on the on-screen ‹ closer together than this count as one. */
const UP_SETTLE_MS = 500;

export function DeskApp({ subPath, experimental_search }: PluginNavPanelProps) {
  const bbNav = useBbNavigate();
  const parsed = parseLoc(subPath, experimental_search);
  // Opened without an address (or a wrong one): the last tab, written into the address without a new history entry.
  const fallback = useMemo(() => loc(savedTab()), [parsed === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const raw: Loc = parsed ?? fallback;
  const onGuard = isGuard(raw);
  const rawKey = locKey(raw);
  /** The last screen shown (not the "press back again" entry). On that entry the tabs keep showing it, so landing
   * there never changes what is on screen (the card the user moved to, the filter, the task). */
  const lastShown = useRef<Loc | null>(null);
  /** Shown while upKeepingForward moves through the history under it. */
  const holding = useRef<Loc | null>(null);
  const rawNow = useRef(rawKey);
  rawNow.current = rawKey;
  const here: Loc = holding.current ?? (onGuard ? (lastShown.current ?? realOf(raw)) : raw);
  if (!onGuard && !holding.current) lastShown.current = withoutOverlay(raw);
  const hereKey = locKey(here);
  const [moved, setMoved] = useState(0);
  const tab = here.tab;

  // bb refusing a move (it throws) is said in the Problems bar with bb's words, never a tap that silently does nothing.
  const [navError, setNavError] = useState<string | null>(null);
  const go = useCallback(
    (l: Loc, opts?: { replace?: boolean }) => {
      try {
        bbNav.toPluginPanel("desk", { subPath: locPath(l), replace: opts?.replace, experimental_search: locSearch(l) || undefined });
        setNavError(null);
      } catch (e) {
        console.error("Desk: bb refused to open", locPath(l) + locSearch(l), e);
        setNavError(`Couldn't open that screen (${locPath(l)}): ${errText(e)}`);
      }
    },
    [bbNav],
  );

  /** Desk came on screen at this entry: noted, and if nothing of Desk's lies behind, the "press back again" entry
   * is put under it (this entry becomes it, the screen is pushed on top). */
  const arrive = (l: Loc) => {
    // Drawn again by the full-screen switch, not opened: nothing to work out about what lies behind.
    if (takeRedraw()) return noteEntry(l);
    noteArrival(l);
    if (guardBehind() || !nothingBehind()) return;
    const i = historyIndex();
    go(guardOf(l), { replace: true });
    go(l);
    // Noted here: the screen's address is the same as before, so the effect below may not see a change.
    if (i !== null) {
      noteAt(i, guardOf(l));
      noteAt(i + 1, l);
    }
  };
  // The first address: a bare /desk becomes /desk/<tab>; a sheet left open in the address (a reload with it open, a
  // copied address) is closed, since a reload starts the screen fresh: by going back if the screen under it is the
  // entry behind, else by replacing it. A reload on the "press back again" entry starts from the screen itself.
  /** Whether the effects below have run once (their first run is Desk's arrival, handled just above). */
  const guardRan = useRef(false);
  const noteRan = useRef(false);
  useEffect(() => {
    const clean = withoutOverlay(realOf(raw));
    if (parsed && !parsed.overlay && !onGuard) return arrive(clean);
    const prev = entryBack(1);
    if (parsed?.overlay && !onGuard && prev && locKey(prev) === locKey(clean)) {
      window.history.back();
      return;
    }
    go(clean, { replace: true });
    arrive(clean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back from Desk's first screen landed on the "press back again" entry.
  const [leaveHint, setLeaveHint] = useState(false);
  const leaveUntil = useRef(0);
  const hintTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
  }, []);
  useEffect(() => {
    const firstRun = !guardRan.current;
    guardRan.current = true;
    if (!onGuard || firstRun) return;
    if (Date.now() < leaveUntil.current) {
      // The second back within the window: on, out of Desk.
      leaveUntil.current = 0;
      setLeaveHint(false);
      window.history.back();
      return;
    }
    leaveUntil.current = Date.now() + LEAVE_WINDOW_MS;
    setLeaveHint(true);
    // Its own timer (not this effect's cleanup: stepping forward again changes the address at once).
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => {
      hintTimer.current = null;
      setLeaveHint(false);
    }, LEAVE_WINDOW_MS);
    // Forward again to the screen the user was on (not the one Desk opened on).
    go(here);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawKey]);

  // Each new address: noted in Desk's history, the tab remembered, the place in this tab remembered for its footer tap.
  const tabLocs = useRef<Partial<Record<Tab, Loc>>>({});
  const backing = useRef<number | null>(null);
  const lastUp = useRef(0);
  /** Where to go once the browser has gone back (a sheet closed, then a place in the screen under it). */
  const afterBack = useRef<Loc | null>(null);
  const lastKey = useRef<string | null>(null);
  if (lastKey.current !== hereKey) {
    lastKey.current = hereKey;
    tabLocs.current[tab] = withoutOverlay(here);
  }
  useEffect(() => {
    const firstRun = !noteRan.current;
    noteRan.current = true;
    if (!parsed || onGuard || firstRun) return;
    noteEntry(holding.current ? raw : here);
    if (holding.current) return;
    saveTab(tab);
    if (backing.current !== null) {
      window.clearTimeout(backing.current);
      backing.current = null;
    }
    const then = afterBack.current;
    afterBack.current = null;
    if (then && then.tab === tab && locKey(then) !== hereKey) go(then, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawKey]);

  const [seen, setSeen] = useState<Set<Tab>>(() => new Set([tab]));
  if (!seen.has(tab)) setSeen(new Set([...seen, tab]));

  /** Goes `n` entries back in the browser's history (-1: forward); repeated taps while it is under way do nothing. */
  const historyBack = useCallback((n: number) => {
    if (backing.current !== null) return;
    backing.current = window.setTimeout(() => (backing.current = null), BACK_SETTLE_MS);
    window.history.go(-n);
  }, []);

  /**
   * On the Mac, up a level puts the screen being left ahead in the browser's history, so › and Cmd+] lead back to it: this
   * entry becomes the screen above, the screen left is put on top, then one back. One after the other, each once the one
   * before is drawn (bb notes its own history then, and Cmd+[ goes by it); on screen is the screen above all the while.
   */
  const upKeepingForward = useCallback((above: Loc) => {
    const left = withoutOverlay(here);
    if (historyIndex() === null || locKey(left) === locKey(above)) return go(above, { replace: true });
    const drawn = async (l: Loc) => {
      for (const from = Date.now(); rawNow.current !== locKey(l); ) {
        if (Date.now() - from > BACK_SETTLE_MS) throw new Error(`${locPath(l)} wasn't drawn`);
        await new Promise((r) => window.setTimeout(r, 10));
      }
      await new Promise((r) => window.setTimeout(r, 30));
    };
    void (async () => {
      const busy = window.setTimeout(() => {}, 0);
      backing.current = busy;
      holding.current = above;
      try {
        go(above, { replace: true });
        await drawn(above);
        go(left);
        await drawn(left);
        window.history.back();
        await drawn(above);
      } catch (e) {
        console.error("Desk: › won't lead back to the screen left", e);
        if (rawNow.current !== locKey(above)) go(above, { replace: true });
      } finally {
        holding.current = null;
        if (backing.current === busy) backing.current = null;
        setMoved((n) => n + 1);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, hereKey]);

  /** Where the on-screen ‹ leads: the entry behind, if it is Desk's and in this tab; else `fallback` (the screen above). */
  const backTarget = useCallback((fallback: Loc): Loc => {
    const prev = entryBack(1);
    return prev && prev.tab === tab ? prev : fallback;
  }, [tab]);

  const [width, setWidth] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const boxRef = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    ro.current = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.current.observe(el);
  }, []);
  const overview = useLive((rpc) => rpc.call("overview", null) as Promise<Overview>, [], 20_000);
  const conn = useRealtimeConnectionState();
  // Knowledge's code and list are fetched once Desk's own first screen is up, so the tab opens without waiting.
  const rpc = useDeskRpc();
  const up = !!overview.data;
  useEffect(() => {
    if (!up) return;
    const t = window.setTimeout(() => {
      readAhead(rpc);
      // A file that can't be loaded is said when the tab is opened (recoverableLazy).
      import("./tabs/Knowledge.js").catch(() => {});
    }, 1500);
    return () => window.clearTimeout(t);
  }, [up, rpc]);

  const nav: DeskNav = useMemo(() => {
    // Also a short pause after each on-screen ‹: a double tap on it is one step back, not two.
    const busy = () => backing.current !== null || Date.now() - lastUp.current < UP_SETTLE_MS;
    /** A new screen. From a sheet, the sheet's entry becomes the new screen, so back doesn't reopen the sheet. */
    const push = (l: Loc) => {
      if (busy()) return;
      go(l, { replace: !!here.overlay });
    };
    /** Back to `target` if it is a few entries behind (inside Desk), else a new entry for it. */
    const goBackTo = (target: Loc) => {
      if (busy()) return;
      const k = stepsBackTo(target);
      if (k !== null) historyBack(k);
      else go(target, { replace: !!here.overlay });
    };
    return {
      tab,
      here,
      locOf: (t: Tab) => (t === tab ? here : (tabLocs.current[t] ?? loc(t))),
      remember: (l: Loc) => {
        if (l.tab !== tab) tabLocs.current[l.tab] = withoutOverlay(l);
      },
      go: (l, opts) => {
        if (busy()) return;
        // A tab writing its own place (the Inbox's card, the Chat's last chat) after the user already switched tabs: kept
        // for that tab's footer tap, never put on screen over the tab the user went to.
        const now = tabInAddress();
        if (opts?.replace && now && l.tab !== now) {
          tabLocs.current[l.tab] = withoutOverlay(l);
          return;
        }
        go(l, opts);
      },
      push,
      goBackTo,
      backTarget,
      up: (fallback) => {
        if (busy()) return;
        lastUp.current = Date.now();
        const prev = entryBack(1);
        if (prev && prev.tab === tab) historyBack(1);
        else if (isMacApp()) upKeepingForward(fallback);
        else go(fallback, { replace: true });
      },
      overlay: here.overlay,
      openOverlay: (id) => {
        if (busy() || here.overlay === id) return;
        // One sheet at a time: a sheet opened from a sheet takes its place.
        go({ ...here, overlay: id }, { replace: !!here.overlay });
      },
      closeOverlay: (then) => {
        if (busy() || !here.overlay) return;
        const prev = entryBack(1);
        if (prev && locKey(prev) === locKey(withoutOverlay(here))) {
          afterBack.current = then ?? null;
          historyBack(1);
        } else go(then ?? withoutOverlay(here), { replace: true });
      },
      setTab: (t) => {
        if (t === tab) {
          // The tab the user is on: back to its top screen.
          const top = tabTop(t, here);
          if (locKey(top) !== locKey(here)) goBackTo(top);
          return;
        }
        push(tabLocs.current[t] ?? loc(t));
      },
      openChat: (threadId) => push(loc("chat", [threadId])),
      openTask: (taskId) => push(loc("tasks", [taskId])),
      openJobs: () => push(loc("tasks", [], { f: "jobs" })),
      openCard: (cardId) => push(loc("inbox", [cardId])),
      wide: width >= 900,
      chief: overview.data?.chief ?? "",
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hereKey, go, historyBack, backTarget, width, overview.data?.chief]);

  // The Mac app's ‹ and › (ui/mac.tsx) are the browser's back and forward, one entry, while that entry is Desk's. bb's own
  // Cmd+[ and Cmd+] do the same; Cmd+] is held back while › is grey (it would open a closed sheet, say).
  useEffect(() => {
    if (!isMacApp() || holding.current) return;
    const ahead = !!entryAhead();
    setMacMoves({ back: entryBack(1) ? () => historyBack(1) : null, forward: ahead ? () => historyBack(-1) : null });
    const hold = (e: KeyboardEvent) => {
      if (ahead || !e.metaKey || (e.key !== "]" && e.code !== "BracketRight")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", hold, true);
    return () => {
      window.removeEventListener("keydown", hold, true);
      setMacMoves(null);
    };
  }, [historyBack, rawKey, moved]);

  useEffect(() => {
    window.addEventListener("message", onFrameHistoryKey);
    return () => window.removeEventListener("message", onFrameHistoryKey);
  }, []);
  // On a computer, Escape closes a sheet or menu, like back on the phone.
  const closeRef = useRef(nav.closeOverlay);
  closeRef.current = nav.closeOverlay;
  const overlayOpen = !!here.overlay;
  useEffect(() => {
    if (!overlayOpen) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [overlayOpen]);

  const setTab = nav.setTab;
  const count = overview.data?.counts.cards ?? 0;
  const full = useFullScreen();
  const canFull = useCanFullScreen();
  // Problems take no space while there are none: a red mark in the footer only when something is wrong; it opens the list.
  const keepFailed = useKeepFailed();
  const problemsN = (overview.data?.problems.length ?? 0) + (navError ? 1 : 0) + (keepFailed ? 1 : 0);
  const problemsConn = overview.error ? (isNetworkError(overview.error) || !navigator.onLine ? "No connection to Desk" : "Desk's server can't be reached") : conn === "reconnecting" ? "No live connection to bb" : null;
  const problemsBad = problemsN > 0 || !!problemsConn;
  const problemsOpen = here.overlay === "problems";
  const problemsLabel = [problemsConn, problemsN ? `${problemsN} problem${problemsN === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
  return (
    <NavContext.Provider value={nav}>
      <div ref={boxRef} data-desk-root="" onMouseOver={nameOnHover} className="flex h-full min-h-0 flex-col bg-background text-foreground">
        {/* No microphone in Desk. bb's chat composer has no switch for it, so it is hidden by its label,
            only inside Desk. If bb renames the button, the mic simply shows again; nothing else changes. */}
        <style>{`[data-desk-root] button[aria-label*="voice input" i]{display:none!important}@media (hover:hover) and (pointer:fine){[data-desk-root] :where(button:not(:disabled),summary){cursor:pointer}}`}</style>
        {leaveHint ? (
          <div className="pointer-events-none relative z-40 h-0">
            <div role="status" className="absolute top-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background shadow-lg">
              Press back again to leave Desk
            </div>
          </div>
        ) : null}
        <div className="relative min-h-0 flex-1">
          {TABS.map((t) =>
            seen.has(t.id) ? (
              // The Chat tab keeps its size while another tab is shown (invisible, not display:none): bb's chat measures
              // itself, and with every size 0 it takes its top for visible and reads older messages over and over.
              <section key={t.id} className={cn("absolute inset-0 flex min-h-0 flex-col", tab !== t.id && (t.id === "chat" ? "invisible pointer-events-none" : "hidden"))} aria-hidden={tab !== t.id} inert={tab !== t.id}>
                <TabGuard>
                  <Suspense fallback={<div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>}>
                    <TabBody id={t.id} />
                  </Suspense>
                </TabGuard>
              </section>
            ) : null,
          )}
          {here.params.usage ? (
            // Over the tab it was opened from, like a file. Its choices (provider, time, list) stand in the address.
            <Suspense fallback={<div className="absolute inset-0 z-20 bg-background p-8 text-center text-sm text-muted-foreground">Loading {UsageTitle}…</div>}>
              <UsageScreen
                params={here.params}
                onChange={(p: Record<string, string>) => nav.go({ ...withoutOverlay(here), params: { ...here.params, ...p } }, { replace: true })}
                onBack={() => {
                  const { usage: _u, src: _s, by: _b, part: _p, ...params } = here.params;
                  nav.up({ ...withoutOverlay(here), params });
                }}
              />
            </Suspense>
          ) : null}
          {here.params.file ? (
            <FileScreen
              key={here.params.file}
              path={here.params.file}
              onKnowledge={(f) => go(loc("knowledge", f.path.split("/").filter(Boolean), { t: f.title }), { replace: true })}
              onBack={() => {
                const { file: _file, ...params } = here.params;
                nav.up({ ...withoutOverlay(here), params });
              }}
            />
          ) : null}
          <ProblemSheet overview={overview.data} error={overview.error} offline={conn === "reconnecting"} navError={navError} onDismissNav={() => setNavError(null)} />
        </div>
        <nav className="shrink-0 pb-[env(safe-area-inset-bottom)]" aria-label="Desk">
          {/* Symbols only: low, with the way back to bb's normal view as the last item while full screen. */}
          <div className="mx-auto flex h-11 w-full max-w-2xl items-stretch border-t bg-card">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={active ? "page" : undefined}
                aria-label={t.label}
                title={t.label}
                className={cn("relative flex flex-1 items-center justify-center", active ? "text-blue-500 dark:text-blue-400" : "text-muted-foreground hover:text-foreground")}
              >
                <span className="relative">
                  <Icon className="size-[22px]" strokeWidth={active ? 2.2 : 1.8} />
                  {t.id === "inbox" && count > 0 ? (
                    <span className="absolute -right-3 -top-1.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white" aria-label={`${count} cards`}>
                      {count > 99 ? "99+" : count}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
          {problemsBad ? (
            <button type="button" onClick={() => (problemsOpen ? nav.closeOverlay() : nav.openOverlay("problems"))} aria-expanded={problemsOpen} aria-label={problemsLabel} title={problemsLabel} className="flex flex-1 items-center justify-center text-destructive">
              <span className="relative">
                <AlertTriangle className="size-[22px]" strokeWidth={2} />
                {problemsN > 0 ? (
                  <span className="absolute -right-3 -top-1.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white">{problemsN > 99 ? "99+" : problemsN}</span>
                ) : null}
              </span>
            </button>
          ) : null}
          {canFull ? (
            full ? (
              <button type="button" onClick={() => exitFullScreen(() => {
                const mark = { ...withoutOverlay(here), params: { ...here.params, bb: "1" } };
                nav.go(mark);
              })} aria-label="bb menu" title="bb's normal view, with its header and menu (tap again or back: full screen)" className="flex flex-1 items-center justify-center text-muted-foreground hover:text-foreground">
                <PanelLeft className="size-[22px]" strokeWidth={1.8} />
              </button>
            ) : (
              <button type="button" onClick={enterFullScreen} aria-label="Full screen" title="Desk full screen again" className="flex flex-1 items-center justify-center text-muted-foreground hover:text-foreground">
                <Maximize2 className="size-[20px]" strokeWidth={1.8} />
              </button>
            )
          ) : null}
          </div>
        </nav>
      </div>
    </NavContext.Provider>
  );
}

/** What a tab shows when it stopped with an error: what happened in plain words, Try again, Reload, and the browser's text. */
function TabFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const text = error instanceof Error ? `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}` : String(error);
  return (
    <div className="mx-auto w-full max-w-2xl p-4">
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm text-destructive">
        <div className="font-semibold">This tab stopped with an error.</div>
        <div className="mt-1 text-foreground/80">The other tabs still work. Try again redraws this tab; Reload starts Desk again.</div>
        <div className="mt-3 flex gap-2">
          <button type="button" className="min-h-10 rounded-full bg-destructive px-4 text-sm font-semibold text-white" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" className="min-h-10 rounded-full border px-4 text-sm" onClick={onRetry}>
            Try again
          </button>
        </div>
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">What the browser said</summary>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words">{text}</pre>
        </details>
      </div>
    </div>
  );
}

/** Keeps an error in one tab inside that tab: the problem bar, the footer and the other tabs go on working. */
class TabGuard extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error("Unknown error") };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Desk tab crashed", error, info.componentStack);
  }
  render() {
    return this.state.error ? <TabFailed error={this.state.error} onRetry={() => this.setState({ error: null })} /> : this.props.children;
  }
}

function TabBody({ id }: { id: Tab }): ReactNode {
  if (id === "inbox") return <Inbox />;
  if (id === "chat") return <Chat />;
  if (id === "tasks") return <Tasks />;
  if (id === "improve") return <Improve />;
  return <Knowledge />;
}

/**
 * Failures the user should see. Nothing takes space while all is well: a red mark appears in the footer only when there is a problem or
 * no connection, and a tap on it opens this sheet over the tab, above the footer: each problem with what failed, why,
 * how often, first/last, and Dismiss. Nothing is hidden without the user's tap.
 */
function ProblemSheet({ overview, error, offline, navError, onDismissNav }: { overview?: Overview; error: string | null; offline: boolean; navError: string | null; onDismissNav: () => void }) {
  const rpc = useDeskRpc();
  const nav = useNav();
  // A sheet with its own history entry (?o=problems): back closes it.
  const open = nav.overlay === "problems";
  const setOpen = (o: boolean) => (o ? nav.openOverlay("problems") : nav.closeOverlay());
  const [dismissing, setDismissing] = useState<number | null>(null);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const problems = [...(overview?.problems ?? [])].sort((a, b) => b.lastAt - a.lastAt);
  const keepFailed = useKeepFailed();
  const n = problems.length + (navError ? 1 : 0) + (keepFailed ? 1 : 0);
  const bad = !!error || offline || n > 0;
  const showSheet = open && bad;
  // A network failure (or an offline device) is said as such; only a real refusal from the server is "can't be reached".
  const conn = error ? (isNetworkError(error) || !navigator.onLine ? "No connection to Desk" : "Desk's server can't be reached") : offline ? "No live connection to bb" : null;
  if (!showSheet) return null;
  return (
    <div className="absolute inset-0 z-30">
        <>
          <button type="button" aria-label="Close the problems" className="absolute inset-0 cursor-default bg-black/50" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Problems" className="absolute bottom-0 left-0 right-0 mx-auto flex max-h-[70%] w-full max-w-2xl flex-col rounded-t-xl border-t border-destructive/40 bg-background text-foreground shadow-lg">
            <div className="flex h-11 shrink-0 items-center border-b px-3">
              <span className="text-[15px] font-semibold">{n ? "Problems" : "Connection"}</span>
              <span className="ml-2 text-sm text-muted-foreground">{n ? `${n}, newest first` : ""}</span>
              <button type="button" className="ml-auto min-h-10 min-w-10 rounded-full text-lg hover:bg-accent" onClick={() => setOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            {conn ? (
              <div className="shrink-0 border-b px-3 py-2.5 text-sm">
                <div className="font-medium text-destructive">{conn}</div>
                <div className="text-xs text-muted-foreground">{error ? `${error}. What you see is what was read last.` : "bb's live updates are reconnecting; what you see may be out of date."}</div>
              </div>
            ) : null}
            <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
              {navError ? (
                <li className="px-3 py-2.5 text-sm">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-destructive">{navError}</div>
                      <div className="text-xs text-muted-foreground">In this app only; details in the browser's console.</div>
                    </div>
                    <button type="button" className="min-h-9 shrink-0 rounded-full border px-3 text-xs hover:bg-accent" onClick={onDismissNav}>
                      Dismiss
                    </button>
                  </div>
                </li>
              ) : null}
              {keepFailed ? (
                <li className="px-3 py-2.5 text-sm">
                  <div className="font-medium text-destructive">What you type isn't kept on this device: it is gone after a reload</div>
                  <div className="text-xs text-muted-foreground">Sending works as always. The browser says: {keepFailed}</div>
                </li>
              ) : null}
              {problems.map((p) => (
                <li key={p.id} className="px-3 py-2.5 text-sm">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-destructive">{p.what}</div>
                      <div className="text-xs text-muted-foreground">{p.count > 1 ? `${p.count} times, first ${when(p.firstAt)}, last ${when(p.lastAt)}` : when(p.lastAt)}</div>
                    </div>
                    <button
                      type="button"
                      disabled={dismissing === p.id}
                      className="min-h-9 shrink-0 rounded-full border px-3 text-xs hover:bg-accent disabled:opacity-50"
                      onClick={() => {
                        setDismissing(p.id);
                        rpc
                          .call("problemDismiss", { id: p.id })
                          .then(() => setDismissError(null))
                          .catch((e) => setDismissError(`Couldn't dismiss “${p.what}”: ${errText(e)}`))
                          .finally(() => setDismissing(null));
                      }}
                    >
                      {dismissing === p.id ? "Dismissing…" : "Dismiss"}
                    </button>
                  </div>
                  {p.detail ? <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs text-foreground/80">{p.detail}</pre> : null}
                </li>
              ))}
            </ul>
            {dismissError ? <AlertBox className="shrink-0 border-t px-3 py-2 text-xs text-destructive">{dismissError}</AlertBox> : null}
          </div>
        </>
    </div>
  );
}
