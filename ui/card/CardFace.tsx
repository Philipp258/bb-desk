// A card's face written as HTML by its agent: drawn in the same sandbox as the answer pages (no access to bb or
// Desk; scripts and forms only), with Desk's parts (ui/card/kit.ts) and bb's colours and fonts. Its height is
// measured once while it settles, then fixed: nothing on the face can move Desk's buttons under the user's thumb later
// (a photo that loads late fills a box already sized). Until then Desk keeps its buttons hidden (onReady).
// Links open outside Desk (a new tab), so Desk stays where it is. A face that comes out empty says so.
import { useEffect, useRef, useState } from "react";
import { AlertBox } from "../bits.js";
import { openFrameLink } from "../filelink.js";
import { clampFrameHeight, frameDocument, frameResult, frameThemeMessage, readFrameContentHeight, readFrameLinkRequest } from "../page/frame.js";
import { appFontCss, useFrameTheme } from "../page/theme.js";
import { KIT_CSS, KIT_SCRIPT } from "./kit.js";

/** The face is fixed once its height has not changed for this long (layout, fonts, tables settle). */
const SETTLE_MS = 300;
/** At the latest this long after the face's document is in its frame, the face is fixed and Desk shows its buttons,
 * even if it still changes or never reported a height (a script broke it). */
const GIVE_UP_MS = 2000;
const EMPTY_BELOW = 24;

export function CardFace({ html, title, onReady }: { html: string; title: string; onReady: () => void }) {
  const theme = useFrameTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [fixed, setFixed] = useState(false);
  const [loads, setLoads] = useState(0);
  const [showSource, setShowSource] = useState(false);
  const quiet = useRef<number | null>(null);
  const ready = useRef(false);

  useEffect(() => {
    let gone = false;
    void appFontCss().then((fontCss) => {
      if (!gone) setSrcDoc(frameDocument(html, { theme, baseHref: new URL("/", window.location.href).href, fontCss: `${fontCss}\n${KIT_CSS}`, extraScript: KIT_SCRIPT }));
    });
    return () => {
      gone = true;
    };
    // The theme goes in by message after the first load; the document is built once per card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);

  useEffect(() => {
    if (loads) frameRef.current?.contentWindow?.postMessage(frameThemeMessage(theme), "*");
  }, [theme, loads]);

  const settle = () => {
    if (ready.current) return;
    ready.current = true;
    setFixed(true);
    onReady();
  };
  // Counted from when the face's document is in the frame (not from when the card appeared: fetching bb's fonts
  // first can take longer than this on a slow connection, and a face isn't empty just because it hasn't started).
  useEffect(() => {
    if (srcDoc === null) return;
    const t = window.setTimeout(settle, GIVE_UP_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcDoc !== null]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const h = readFrameContentHeight(event.data);
      if (h !== undefined) {
        if (ready.current) return; // fixed: the face never moves what is under it
        // Fixed only after the height stays the same for SETTLE_MS: the first report can come before the
        // document is laid out (a table measured 2, 242, then 416 px within half a second).
        if (quiet.current !== null) window.clearTimeout(quiet.current);
        quiet.current = window.setTimeout(settle, SETTLE_MS);
        setHeight(clampFrameHeight(h));
        return;
      }
      const link = readFrameLinkRequest(event.data);
      if (link) {
        // Only from the user's own tap in this face; opens outside Desk, which stays where it is.
        if (document.activeElement !== frame || navigator.userActivation?.isActive !== true) return;
        openFrameLink(link.url);
        frame.contentWindow?.postMessage(frameResult(link.id), "*");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (quiet.current !== null) window.clearTimeout(quiet.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const empty = fixed && (height === null || height < EMPTY_BELOW);
  return (
    <div className="flex flex-col gap-1">
      {/* Before it is fixed the face is drawn but hidden, at the height it reports; Desk's buttons wait. */}
      <div style={{ height: empty ? 0 : (height ?? 0), visibility: fixed ? "visible" : "hidden", overflow: "hidden" }}>
        {srcDoc !== null ? (
          <iframe
            ref={frameRef}
            title={title}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-forms"
            onLoad={() => setLoads((n) => n + 1)}
            className="block size-full border-0"
            style={{ colorScheme: loads ? theme.appearance : "light" }}
          />
        ) : null}
      </div>
      {empty ? (
        <AlertBox className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          This card's own content came out empty or couldn't be shown.{" "}
          <button type="button" className="underline" onClick={() => setShowSource(!showSource)}>
            {showSource ? "Hide what the agent wrote" : "Show what the agent wrote"}
          </button>
        </AlertBox>
      ) : null}
      {showSource ? <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-xs">{html}</pre> : null}
    </div>
  );
}
