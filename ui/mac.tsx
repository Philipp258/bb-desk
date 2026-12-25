// bb's Mac app draws no title bar: the window buttons lie on the page, and bb's own header is where the window is
// moved (app-region: drag). Desk covers that header, so Desk has a title bar of its own there, above every screen
// It holds Back too: the Mac app has no back gesture and
// no browser button. Phone and browsers: none of this exists.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";

type WindowState = { isFullScreen: boolean };
type BbDesktop = { platform?: string; getWindowState?: () => Promise<WindowState>; onWindowStateChange?: (f: (s: WindowState) => void) => (() => void) | void; openExternalUrl?: (url: string) => unknown };
const desktop = () => (typeof window === "undefined" ? undefined : (window as unknown as { bbDesktop?: BbDesktop }).bbDesktop);
export const isMacApp = () => desktop()?.platform === "macos";
/** An outside link in the user's normal browser, as bb's own "Open in browser" does; false where there is no Mac app. */
export function openOutside(url: string): boolean {
  const d = desktop();
  if (!d?.openExternalUrl) return false;
  d.openExternalUrl(url);
  return true;
}

/** In full screen macOS takes the window buttons away; bb keeps its variables set, so the state is asked for, as bb does. */
function useWindowFullScreen(): boolean {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const d = desktop();
    let told = false;
    const off = d?.onWindowStateChange?.((s) => {
      told = true;
      setFull(s.isFullScreen);
    });
    d?.getWindowState?.()
      .then((s) => !told && setFull(s.isFullScreen))
      .catch((e: unknown) => console.error("Desk: couldn't ask whether the window is full screen", e));
    return () => {
      told = true;
      off?.();
    };
  }, []);
  return full;
}

/** What ‹ and › do now, set by Desk (ui/Desk.tsx); null while there is nothing of Desk behind or ahead. */
type Moves = { back: (() => void) | null; forward: (() => void) | null };
const NONE: Moves = { back: null, forward: null };
let moves = NONE;
const subs = new Set<() => void>();
export function setMacMoves(m: Moves | null) {
  moves = m ?? NONE;
  subs.forEach((s) => s());
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

export const DRAG = { WebkitAppRegion: "drag", appRegion: "drag" } as CSSProperties;
export const NO_DRAG = { WebkitAppRegion: "no-drag", appRegion: "no-drag" } as CSSProperties;

/**
 * A drag area takes the clicks of whatever lies over it, also from under Desk (only the lowest 4 px of Improve's tabs
 * reacted). While Desk covers bb, bb's drag areas are switched off; Desk's title bar is the only one.
 */
export function NoDragBelow() {
  return isMacApp() ? <style>{`[class*="app-region:drag"]{-webkit-app-region:no-drag!important;app-region:no-drag!important}`}</style> : null;
}

const MOVE = "flex h-8 w-10 items-center justify-center rounded-lg hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent";

/** Room for the window buttons, the place to move the window, Back and Forward. In full screen only while there is one of them. */
export function MacTitleBar() {
  const full = useWindowFullScreen();
  const { back, forward } = useSyncExternalStore(subscribe, () => moves);
  if (!isMacApp() || (full && !back && !forward)) return null;
  return (
    <div
      data-desk-titlebar=""
      className="flex shrink-0 select-none items-center border-b bg-background"
      style={{
        ...DRAG,
        // Drawn on top but last in the page: the later area wins, and a scrolled chat reaches invisibly up under the bar
        // (drag areas aren't clipped), which took the window's handle away.
        order: -1,
        // bb's own measures; the buttons keep their size when bb is zoomed out, so the height never goes below them.
        height: full ? 36 : "max(var(--bb-window-title-bar-height, 44px), calc(32px / var(--bb-zoom, 1)))",
        paddingLeft: full ? 8 : "var(--bb-macos-traffic-light-reserve, 89px)",
      }}
    >
      <button type="button" aria-label="Back" title="Back" disabled={!back} onClick={() => back?.()} style={NO_DRAG} className={MOVE}>
        <ChevronLeft className="size-5" />
      </button>
      <button type="button" aria-label="Forward" title="Forward" disabled={!forward} onClick={() => forward?.()} style={NO_DRAG} className={MOVE}>
        <ChevronRight className="size-5" />
      </button>
    </div>
  );
}
