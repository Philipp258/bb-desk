// A card drawn as a whole screen by its agent: any HTML, from under Desk's header line to its footer, scrolling in
// itself, with the card's answers inside (ui/card/screen.ts). The same sandbox as every page an agent writes: no
// access to bb or Desk, and an answer only goes out right after the user's own tap in it, one per tap.
import { useEffect, useRef, useState } from "react";
import { dropDraft, readDraft, writeDraft } from "../drafts.js";
import { errText, useDeskRpc, withTimeout } from "../data.js";
import { openFrameLink } from "../filelink.js";
import { frameDocument, frameResult, frameThemeMessage, readFrameLinkRequest } from "../page/frame.js";
import { IMAGE_CSS, IMAGE_SCRIPT, serveImages } from "../page/images.js";
import { appFontCss, useFrameTheme } from "../page/theme.js";
import { KIT_CSS, KIT_SCRIPT } from "./kit.js";
import { SCREEN_CSS, SCREEN_SCRIPT } from "./screen.js";
import { started, starting } from "./stuck.js";

export type ScreenAnswer = { text: string } | { rows: Record<string, "yes" | "no"> };
/** At the latest this long after the screen is in its frame it counts as failed if it hasn't drawn anything. */
const GIVE_UP_MS = 4000;

export function ScreenFrame({ html, title, cardId, onAnswer, onOpenPage, onMore, onBroken, onNote }: { html: string; title: string; cardId: string; onAnswer: (a: ScreenAnswer) => string | null; onOpenPage: () => void; onMore: (more: boolean) => void; onBroken: (why: string) => void; onNote: (text: string) => void }) {
  const rpc = useDeskRpc();
  const theme = useFrameTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const [saved, setSaved] = useState<{ value: unknown } | null>(null);
  const live = useRef({ lastGesture: -1, drawn: false, saving: Promise.resolve() as Promise<unknown>, timer: 0 });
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
  const calls = useRef({ onAnswer, onOpenPage, onMore, onBroken, onNote });
  calls.current = { onAnswer, onOpenPage, onMore, onBroken, onNote };
  const post = (d: unknown) => frameRef.current?.contentWindow?.postMessage(d, "*");

  useEffect(() => {
    let gone = false;
    void appFontCss().catch(() => "").then((fontCss) => {
      if (gone) return;
      starting(cardId, html);
      // A moment later, so the browser has put that note down before a drawing can freeze this page.
      window.setTimeout(() => {
        if (!gone) setSrcDoc(frameDocument(html, { theme, baseHref: new URL("/", window.location.href).href, fontCss: `${fontCss}\n${KIT_CSS}\n${SCREEN_CSS}\n${IMAGE_CSS}`, extraScript: `${SCREEN_SCRIPT}\n${KIT_SCRIPT}\n${IMAGE_SCRIPT}` }));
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
    if (loads && saved) post({ jsonrpc: "2.0", method: "bb/screen-state", params: { saved: saved.value } });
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
      } else if (d.method === "bb/more") calls.current.onMore(p.more === true);
      else if (d.method === "bb/open-page") tappedHere && calls.current.onOpenPage();
      else if (d.method === "bb/page-error") calls.current.onNote(`This card's screen had an error: ${String(p.message ?? "unknown").slice(0, 300)}`);
      else if (d.method === "bb/save") {
        writeDraft(key, { value: p.value ?? null });
        window.clearTimeout(live.current.timer);
        live.current.timer = window.setTimeout(saveNow, 400);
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
