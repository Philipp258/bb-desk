// Desk is always full screen, over bb's header, as bb's app-wide plugin layer
// (experimental_appOverlay). Desk itself stays bb's panel (its address, back, everything as before); the panel draws
// itself into the layer instead of into bb's page. The layer is empty and hidden when Desk isn't open (another bb
// page). The footer's bb menu item goes to bb's normal view ("normal bb", kept in this browser); opening Desk again
// from bb's menu (Desk's bare address) makes it full screen again. While the user has chosen normal bb, nothing brings them
// back into Desk by itself (ui/catch.tsx is off too).
import { type ComponentType, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useOver } from "./over.js";
import { MacTitleBar, NoDragBelow, NO_DRAG } from "./mac.js";

/** Set while the user has chosen bb's normal view with the bb menu item. */
const KEY = "desk.normalBb";
let host: HTMLElement | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  window.addEventListener("storage", f);
  return () => {
    subs.delete(f);
    window.removeEventListener("storage", f);
  };
};
function readFull(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "1";
  } catch {
    return true;
  }
}
const REDRAW_KEY = "desk.redraw";
/** Whether this mount of Desk is only the full-screen switch drawing it again (read once). */
export function takeRedraw(): boolean {
  try {
    const v = window.sessionStorage.getItem(REDRAW_KEY);
    window.sessionStorage.removeItem(REDRAW_KEY);
    return v !== null && Date.now() - Number(v) < 3000;
  } catch {
    return false;
  }
}
function setFull(on: boolean) {
  // Switching while Desk is open draws its panel again (in the layer or in bb's page): Desk is told it wasn't opened anew.
  if (panels > 0 && on !== getFull()) {
    try {
      window.sessionStorage.setItem(REDRAW_KEY, String(Date.now()));
    } catch {
      /* storage blocked: Desk may add its "press back again" entry once more */
    }
  }
  try {
    if (on) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, "1");
  } catch {
    /* private mode: it still switches for this page */
  }
  memo = on;
  emit();
}
let memo: boolean | null = null;
const getFull = () => (memo ??= readFull());
/** Whether Desk is full screen (the user hasn't chosen bb's normal view): for ui/catch.tsx. */
export const isFullScreen = getFull;
const getHost = () => host;

/** For Desk's footer: whether Desk is full screen right now, and its way back to bb's normal view (as the bb menu button). */
export function useFullScreen(): boolean {
  const full = useSyncExternalStore(subscribe, getFull);
  const target = useSyncExternalStore(subscribe, getHost);
  return full && !!target;
}
/** Whether Desk could be full screen (the layer is there), whatever the user chose: for the footer's toggle. */
export function useCanFullScreen(): boolean {
  return !!useSyncExternalStore(subscribe, getHost);
}

// The footer's item is a toggle: full screen ->
// bb's normal view -> full screen. Leaving full screen also leaves a history entry (`pushMark`, the same screen),
// and back from it (to the entry where the user switched, or further) brings full screen back: back undoes the switch.
const MARK_KEY = "desk.normalBbAt";
function readMark(): number | null {
  try {
    const v = window.sessionStorage.getItem(MARK_KEY);
    return v === null ? null : Number(v);
  } catch {
    return null;
  }
}
function writeMark(i: number | null) {
  try {
    if (i === null) window.sessionStorage.removeItem(MARK_KEY);
    else window.sessionStorage.setItem(MARK_KEY, String(i));
  } catch {
    /* storage blocked: back then doesn't undo the switch; the footer item still does */
  }
}
const histIdx = () => {
  const s = window.history.state as { idx?: unknown } | null;
  return s && typeof s.idx === "number" ? s.idx : null;
};
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    const mark = readMark();
    if (mark === null || getFull()) return;
    const i = histIdx();
    if (i !== null && i <= mark) {
      writeMark(null);
      setFull(true);
    }
  });
}
/** To bb's normal view. `pushMark` adds the history entry that back undoes (Desk's own push of the same screen). */
export function exitFullScreen(pushMark: () => void) {
  const before = histIdx();
  try {
    pushMark();
  } catch (e) {
    console.error("Desk: couldn't add the history entry for back to full screen", e);
  }
  writeMark(before);
  // A moment later: Desk notes its new entry first, so the panel drawn again in bb's page knows it as its own.
  window.setTimeout(() => setFull(false), 60);
}
export function enterFullScreen() {
  writeMark(null);
  setFull(true);
}

/** How many Desk panels are mounted: the layer shows only while one is. */
let panels = 0;
const getPanels = () => panels;

/** The layer: registered once for the whole app; shown only while Desk is open and full screen is on. */
export function DeskLayer() {
  const full = useSyncExternalStore(subscribe, getFull);
  const open = useSyncExternalStore(subscribe, getPanels) > 0;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    host = el;
    emit();
    return () => {
      if (host === el) host = null;
      emit();
    };
  }, [el]);
  const shown = full && open;
  const room = useOver(shown);
  return (
    <div
      ref={setEl}
      className="bg-background text-foreground"
      style={{
        ...NO_DRAG,
        position: "fixed",
        inset: 0,
        right: room.right,
        // Over bb's header and its floating sidebar button (z-index 46), under bb's own menus and popovers (50), which the
        // chat inside opens (the model picker was hidden behind the layer at a higher value).
        // bb's side panel (45) opened over the phone's screen: Desk goes under it, with everything in it as it was.
        zIndex: room.over ? 44 : 48,
        display: shown ? "flex" : "none",
        flexDirection: "column",
        height: "100dvh",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    />
  );
}

/** Desk's panel: inline as before, or drawn into the layer while full screen is on. */
export function withFullScreen<P extends object>(Panel: ComponentType<P>): ComponentType<P> {
  return function DeskPanel(props: P) {
    const full = useSyncExternalStore(subscribe, getFull);
    const target = useSyncExternalStore(subscribe, getHost);
    useEffect(() => {
      panels++;
      emit();
      return () => {
        panels--;
        emit();
      };
    }, []);
    // Opened from bb's menu (Desk's bare address, no tab yet): full screen again, after bb's normal view.
    const bare = !(props as { subPath?: string }).subPath;
    useEffect(() => {
      if (bare && !getFull()) setFull(true);
    }, [bare]);
    if (full && target) {
      return (
        <>
          <div className="p-6 text-sm text-muted-foreground">Desk is open full screen.</div>
          {createPortal(
            <>
              <NoDragBelow />
              <div className="relative flex min-h-0 flex-1 flex-col">
                <Panel {...props} />
              </div>
              <MacTitleBar />
            </>,
            target,
          )}
        </>
      );
    }
    return (
      <div className="relative flex h-full min-h-0 flex-col">
        <Panel {...props} />
      </div>
    );
  };
}
