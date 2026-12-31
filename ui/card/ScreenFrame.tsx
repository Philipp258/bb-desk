// A card drawn as a whole screen by its agent: any HTML, from under Desk's header line to its footer, scrolling in
// itself, with the card's answers inside (ui/card/screen.ts). The same sandbox as every page an agent writes: no
// access to bb or Desk, and an answer only goes out right after the user's own tap in it, one per tap.
// When the agent changes the card while it is open, the new drawing is made ready behind the one on screen and takes its
// place in one go, with what was filled in, the scroll position and what was unfolded. While the user
// has the keyboard in a field of the card, it waits until they leave the field or tap "Show it". Right after they touched the
// card, it waits for a moment of quiet (QUIET_MS).
import { useEffect, useRef, useState } from "react";
import { dropDraft, readDraft, writeDraft } from "../drafts.js";
import { errText, useDeskRpc, withTimeout } from "../data.js";
import { openFrameLink } from "../filelink.js";
import { frameDocument, frameResult, frameThemeMessage, readFrameLinkRequest } from "../page/frame.js";
import { IMAGE_CSS, IMAGE_SCRIPT, serveImages } from "../page/images.js";
import { appFontCss, useFrameTheme } from "../page/theme.js";
import { KIT_CSS, KIT_SCRIPT } from "./kit.js";
import { NO_FOCUS_SCRIPT, SCREEN_CSS, SCREEN_SCRIPT } from "./screen.js";
import { started, starting } from "./stuck.js";

export type ScreenAnswer = { text: string } | { rows: Record<string, "yes" | "no"> };
/** At the latest this long after the screen is in its frame it counts as failed if it hasn't drawn anything. */
const GIVE_UP_MS = 4000;
/** This long after the user last touched the card, a changed one may take its place. */
const QUIET_MS = 2000;
/** This long until the next try when what the user filled in couldn't be read for a new drawing. */
const RETRY_MS = 5000;

/** How the card looks in its frame: whether a text field has the keyboard, how far it is scrolled, what is unfolded. */
type View = { field: boolean; top: number; open: string[]; /** Its fields, by name, id or place. */ keys: string[] };
/** A changed card that waits for the user: `show` shows it now. `lost`: it has no field for something they wrote. */
export type Waiting = { lost: boolean; show: () => void };
type DrawingProps = {
  html: string;
  title: string;
  cardId: string;
  onAnswer: (a: ScreenAnswer) => string | null;
  onOpenPage: () => void;
  onMore: (more: boolean) => void;
  onBroken: (why: string) => void;
  onNote: (text: string) => void;
};

/** `onWaiting`: a changed card waits (null: no longer). `onShown`: it is on screen now; `lost`: what the user wrote in fields it doesn't have. */
export function ScreenFrame({ onWaiting, onShown, ...props }: DrawingProps & { onWaiting: (w: Waiting | null) => void; onShown: (html: string, lost: string[]) => void }) {
  const { html } = props;
  const box = useRef<HTMLDivElement>(null);
  /** The drawing on screen, and the one being made ready behind it. */
  const [frames, setFrames] = useState([{ html, n: 0, view: null as View | null }]);
  const [shown, next] = frames as [(typeof frames)[0], (typeof frames)[0] | undefined];
  const touched = useRef({ at: 0, savedAt: 0, view: { field: false, top: 0, open: [], keys: [] } as View });
  /** What the drawing behind reported meanwhile: counts once it is on screen. */
  const held = useRef<(() => void)[]>([]);
  /** The drawing the user asked for with "Show it". */
  const asked = useRef<string | null>(null);
  const startedAt = useRef(0);
  const broken = useRef<string | null>(null);
  const lostIn = useRef<string | null>(null);
  const out = useRef({ onWaiting, onShown });
  out.current = { onWaiting, onShown };

  const typing = () => touched.current.view.field && document.activeElement === box.current?.querySelector("iframe");
  const drop = () => {
    setFrames(([on]) => [on!]);
    return false;
  };
  const start = () => {
    held.current = [];
    startedAt.current = Date.now();
    setFrames(([on]) => [on!, { html, n: on!.n + 1 + (next ? next.n - on!.n : 0), view: touched.current.view }]);
  };
  const ready = (f: (typeof frames)[0], lost: string[]) => {
    if (f.html !== html) return drop();
    // Something was filled in since this one read it: made ready once more, with that.
    if (touched.current.savedAt > startedAt.current) return drop();
    const wanted = asked.current === html;
    if (!wanted && (typing() || touched.current.at > startedAt.current)) return drop();
    if (!wanted && lost.length) {
      lostIn.current = html;
      return drop();
    }
    setFrames([f]);
    touched.current = { at: 0, savedAt: 0, view: { ...touched.current.view, field: false } };
    out.current.onWaiting(null);
    out.current.onShown(html, lost);
    held.current.splice(0).forEach((h) => h());
    return true;
  };
  useEffect(() => {
    if (html === shown.html) {
      out.current.onWaiting(null);
      if (next) drop();
      return;
    }
    if (next?.html === html) return;
    let said = "";
    const show = () => {
      asked.current = html;
      start();
    };
    const look = () => {
      // While the card can't be seen (another tab of Desk, the phone asleep), it waits: the user should see it change.
      if (broken.current === html || document.hidden || !box.current?.offsetWidth) return;
      if (asked.current === html) return start();
      const lost = lostIn.current === html;
      const now = lost ? "lost" : typing() ? "typing" : "";
      if (now !== said) out.current.onWaiting(now ? { lost, show } : null);
      said = now;
      if (!now && Date.now() - touched.current.at > QUIET_MS) start();
    };
    look();
    const t = window.setInterval(look, 400);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, frames]);
  useEffect(() => () => out.current.onWaiting(null), []);

  return (
    <div ref={box} className="relative size-full">
      {frames.map((f) => {
        const behind = f !== shown;
        const later = <A extends unknown[]>(fn: (...a: A) => void) => (behind ? (...a: A) => void held.current.push(() => fn(...a)) : fn);
        return (
          <div key={f.n} className={behind ? "pointer-events-none absolute inset-0 opacity-0" : "absolute inset-0"} aria-hidden={behind || undefined}>
            <Drawing
              {...props}
              html={f.html}
              view={f.view}
              onAnswer={behind ? () => "This version isn't on screen yet." : props.onAnswer}
              onMore={later(props.onMore)}
              onNote={later(props.onNote)}
              onBroken={
                behind
                  ? (why) => {
                      broken.current = f.html;
                      drop();
                      out.current.onWaiting(null);
                      props.onNote(`This card was changed, but its new version couldn't be shown (${why}). This is the one before.`);
                    }
                  : props.onBroken
              }
              onUnread={() => {
                touched.current.at = Date.now() + RETRY_MS - QUIET_MS;
                asked.current = null;
                drop();
              }}
              hold={(save) => {
                if (behind) return void held.current.push(save);
                touched.current.savedAt = Date.now();
                save();
              }}
              onView={behind ? () => {} : (view, byUser) => (touched.current = { ...touched.current, view, at: byUser ? Date.now() : touched.current.at })}
              onReady={behind ? (lost) => ready(f, lost) : () => false}
            />
          </div>
        );
      })}
    </div>
  );
}

/** One drawing in its frame. `view`: it replaces one the user is looking at, which looked like this. `onReady`: it is drawn and filled in; true: it is on screen from now on. */
function Drawing({ html, title, cardId, view, onAnswer, onOpenPage, onMore, onBroken, onNote, onView, onReady, onUnread, hold }: DrawingProps & { view: View | null; onView: (v: View, byUser: boolean) => void; /** What the user filled in couldn't be read. */ onUnread: () => void; /** Keeps what is filled in: now, or once this drawing is on screen. */ hold: (save: () => void) => void; onReady: (lost: string[]) => boolean }) {
  const rpc = useDeskRpc();
  const theme = useFrameTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const [saved, setSaved] = useState<{ value: unknown } | null>(null);
  const live = useRef({ lastGesture: -1, drawn: false, lost: null as string[] | null, saving: Promise.resolve() as Promise<unknown>, timer: 0 });
  // What the user fills in is on this device at once (ui/drafts.ts) and with the card in Desk a moment later; the copy here goes
  // when Desk has it, so what is left here is always newer than what Desk has.
  const key = `screen:${cardId}`;
  const saveNow = () => {
    window.clearTimeout(live.current.timer);
    live.current.timer = 0;
    live.current.saving = live.current.saving.then(() => {
      const d = readDraft<{ value: unknown }>(key);
      if (!d) return;
      return withTimeout(rpc.call("screenSave", { id: cardId, value: (d.value ?? null) as never }), 15_000, "keeping what you filled in")
        .then(() => readDraft(key) === d && dropDraft(key))
        .catch((e) => calls.current.onNote(`What you filled in is only kept on this device: ${errText(e)}`));
    });
  };
  const calls = useRef({ onAnswer, onOpenPage, onMore, onBroken, onNote, onView, onReady, onUnread, hold });
  calls.current = { onAnswer, onOpenPage, onMore, onBroken, onNote, onView, onReady, onUnread, hold };
  const post = (d: unknown) => frameRef.current?.contentWindow?.postMessage(d, "*");
  /** What this drawing has no field for (`lost`) moves to the answer field at the bottom (onShown). Then it saves its state again, so that is no longer kept with the card. */
  const nowReady = (lost: string[]) => calls.current.onReady(lost) && lost.length > 0 && post({ jsonrpc: "2.0", method: "bb/keep" });

  useEffect(() => {
    let gone = false;
    void appFontCss().catch(() => "").then((fontCss) => {
      if (gone) return;
      starting(cardId, html);
      // A moment later, so the browser has put that note down before a drawing can freeze this page.
      window.setTimeout(() => {
        if (!gone) setSrcDoc(frameDocument(html, { theme, baseHref: new URL("/", window.location.href).href, fontCss: `${fontCss}\n${KIT_CSS}\n${SCREEN_CSS}\n${IMAGE_CSS}`, extraScript: `${view ? NO_FOCUS_SCRIPT : ""}\n${SCREEN_SCRIPT}\n${KIT_SCRIPT}\n${IMAGE_SCRIPT}` }));
      }, 60);
    });
    const here = readDraft<{ value: unknown }>(key);
    if (here) {
      setSaved(here);
      saveNow();
    } else withTimeout(rpc.call("screenSaved", { id: cardId }) as Promise<{ value: unknown }>, 15_000, "reading what you filled in")
      .then((r) => !gone && setSaved(r))
      .catch((e) => {
        if (gone) return;
        // The drawing on screen still shows what the user filled in, so this one doesn't replace it without that.
        if (view) return calls.current.onUnread();
        setSaved({ value: null });
        calls.current.onNote(`What you filled in here before couldn't be read: ${errText(e)}`);
      });
    const leaving = () => started(cardId, html);
    window.addEventListener("pagehide", leaving);
    return () => {
      gone = true;
      if (live.current.timer) saveNow();
      leaving();
      window.removeEventListener("pagehide", leaving);
    };
    // Built once per card; the theme follows by message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, cardId]);
  useEffect(() => {
    if (loads) post(frameThemeMessage(theme));
  }, [theme, loads]);
  useEffect(() => {
    if (loads && saved) post({ jsonrpc: "2.0", method: "bb/screen-state", params: { saved: saved.value, view } });
  }, [loads, saved]);
  useEffect(() => {
    // Also counted while the frame is still being put together, so nothing before it can leave the card blank.
    const t = window.setTimeout(() => {
      if (!live.current.drawn) calls.current.onBroken(srcDoc === null ? "it couldn't be prepared" : "it didn't draw anything");
    }, GIVE_UP_MS);
    return () => window.clearTimeout(t);
  }, [srcDoc]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const d = event.data as { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> } | null;
      if (serveImages(d, frame, (key) => withTimeout(rpc.call("cardImage", { id: cardId, key }) as Promise<{ url: string }>, 40_000, "loading a picture").then((r) => r.url))) return;
      const tappedHere = document.activeElement === frame && navigator.userActivation?.isActive === true;
      const link = readFrameLinkRequest(d);
      if (link) {
        if (!tappedHere) return;
        openFrameLink(link.url);
        return post(frameResult(link.id));
      }
      if (!d || d.jsonrpc !== "2.0") return;
      const p = d.params ?? {};
      if (d.method === "bb/drawn") {
        live.current.drawn = true;
        started(cardId, html);
        if (p.empty === true) calls.current.onBroken("it came out empty");
        else if (live.current.lost) nowReady(live.current.lost);
      } else if (d.method === "bb/restored") {
        live.current.lost = Array.isArray(p.lost) ? p.lost.map(String) : [];
        if (live.current.drawn) nowReady(live.current.lost);
      } else if (d.method === "bb/view") {
        calls.current.onView({ field: p.field === true, top: Number(p.top) || 0, open: Array.isArray(p.open) ? p.open.map(String) : [], keys: Array.isArray(p.keys) ? p.keys.map(String) : [] }, p.touched === true);
      } else if (d.method === "bb/more") calls.current.onMore(p.more === true);
      else if (d.method === "bb/open-page") tappedHere && calls.current.onOpenPage();
      else if (d.method === "bb/page-error") calls.current.onNote(`This card's screen had an error: ${String(p.message ?? "unknown").slice(0, 300)}`);
      else if (d.method === "bb/save") {
        calls.current.hold(() => {
          writeDraft(key, { value: p.value ?? null });
          window.clearTimeout(live.current.timer);
          live.current.timer = window.setTimeout(saveNow, 400);
        });
      } else if (d.method === "bb/answer" && typeof d.id === "string") {
        const refuse = (message: string) => post({ jsonrpc: "2.0", id: d.id, error: { code: -32000, message } });
        const gesture = typeof p.gesture === "number" ? p.gesture : -1;
        if (!tappedHere) return refuse("Answering only works right after a tap on the card.");
        if (gesture <= live.current.lastGesture) return refuse("A second answer from the same tap.");
        live.current.lastGesture = gesture;
        const rows = p.rows && typeof p.rows === "object" ? (Object.fromEntries(Object.entries(p.rows as Record<string, unknown>).filter(([, v]) => v === "yes" || v === "no")) as Record<string, "yes" | "no">) : null;
        const no = calls.current.onAnswer(rows ? { rows } : { text: typeof p.text === "string" ? p.text.trim() : "" });
        if (no) return refuse(no);
        post({ jsonrpc: "2.0", id: d.id, result: {} });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [rpc, cardId, html]);

  return srcDoc === null ? null : (
    <iframe ref={frameRef} title={title} srcDoc={srcDoc} sandbox="allow-scripts allow-forms" onLoad={() => setLoads((n) => n + 1)} className="block size-full border-0" style={{ colorScheme: loads ? theme.appearance : "light" }} />
  );
}
