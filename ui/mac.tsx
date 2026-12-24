// bb's Mac app draws no title bar: the window buttons lie on the page, and bb's own header is where the window is
// moved (app-region: drag). Desk covers that header, so Desk has a title bar of its own there, above every screen
// It holds Back too: the Mac app has no back gesture and
// no browser button (the user's "there's no way to go back as well"). Phone and browsers: none of this exists.
import { ChevronLeft } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";

type WindowState = { isFullScreen: boolean };
type BbDesktop = { platform?: string; getWindowState?: () => Promise<WindowState>; onWindowStateChange?: (f: (s: WindowState) => void) => (() => void) | void };
const desktop = () => (typeof window === "undefined" ? undefined : (window as unknown as { bbDesktop?: BbDesktop }).bbDesktop);
export const isMacApp = () => desktop()?.platform === "macos";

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

/** What Back does now, set by Desk (ui/Desk.tsx); null while there is nothing of Desk behind. */
let back: (() => void) | null = null;
const subs = new Set<() => void>();
export function setMacBack(f: (() => void) | null) {
  back = f;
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

/** Room for the window buttons, the place to move the window, and Back. In full screen only while there is a Back. */
export function MacTitleBar() {
  const full = useWindowFullScreen();
  const go = useSyncExternalStore(subscribe, () => back);
  if (!isMacApp() || (full && !go)) return null;
  return (
    <div
      data-desk-titlebar=""
      className="flex shrink-0 select-none items-center border-b bg-background"
      style={{
        ...DRAG,
        // bb's own measures; the buttons keep their size when bb is zoomed out, so the height never goes below them.
        height: full ? 36 : "max(var(--bb-window-title-bar-height, 44px), calc(32px / var(--bb-zoom, 1)))",
        paddingLeft: full ? 8 : "var(--bb-macos-traffic-light-reserve, 89px)",
      }}
    >
      <button type="button" aria-label="Back" title="Back" disabled={!go} onClick={() => go?.()} style={NO_DRAG} className="flex h-8 w-10 items-center justify-center rounded-lg hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent">
        <ChevronLeft className="size-5" />
      </button>
    </div>
  );
}
