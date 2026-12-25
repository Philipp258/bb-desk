// Answer pages: an agent writes an HTML page in a ```reply-page fence and bb shows it inside the reply, in the same
// locked frame as bb's inline pages (no access to bb, the user's login or storage). Unlike those, the page gets a small
// bridge, window.bb:
//   bb.send(text)  sends text into the thread as a normal message from the user (queued if the agent is busy); only right
//                  after the user's own tap or key press in this page, at most one send per tap, and every send is listed
//                  under the page.
//   bb.save(value) keeps a JSON value for this page on the thread (e.g. what the user filled in), bb.saved reads it back
//                  after a reload; bb.sent lists the texts already sent from this page; bb.ready() resolves once both
//                  are loaded.
// Besides, what the user types in the page's own fields is kept on this device until it is sent (./fields.ts).
// Nothing waits meanwhile: the thread is idle and the page never expires. Everything is kept in this plugin's metadata
// on the thread, under "page:<base>:sent" and ":saved" (base = "<message id>#<fence index>", or "context:<thread>").
// Refusals, the page's own script errors and failed or hanging requests show under the page.
import { MAX_WRITTEN } from "../../src/limits.js";
import { experimental_WideBlock as WideBlock, useSdk, type ExperimentalCodeFenceRendererProps } from "@get-bb/plugin-sdk/app";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { openFrameLink } from "../filelink.js";
import { FRAME_HEIGHT_BEFORE_FIRST_REPORT, clampFrameHeight, frameDocument, frameThemeMessage, readFrameContentHeight, readFrameLinkRequest, frameResult } from "./frame.js";
import { IMAGE_SCRIPT, serveImages } from "./images.js";
import { appFontCss, useFrameTheme } from "./theme.js";
import { readMerged } from "../legacy.js";
import { TapError } from "../data.js";
import { dropDraft, readDraft, writeDraft } from "../drafts.js";
import { afterSend, type PageFields } from "./fields.js";

export const PAGE_LANGUAGE = "reply-page";
const MAX_TEXT = MAX_WRITTEN;
export const MAX_SAVED_BYTES = 16 * 1024;
/** The sent list keeps the newest marks, each cut to this length (the full text is in the chat). */
const MAX_MARKS = 20;
const MARK_TEXT = 500;
const SEND_TIMEOUT_MS = 30_000;
const SAVE_TIMEOUT_MS = 15_000;

export type Mark = { text: string; at: string; queued?: boolean };
export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };
const asMarks = (v: unknown): Mark[] => (Array.isArray(v) ? v : []).filter((m): m is Mark => !!m && typeof (m as Mark).text === "string" && typeof (m as Mark).at === "string");
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Union of two mark lists by time, newest MAX_MARKS kept. */
const mergeMarks = (a: Mark[], b: Mark[]) => {
  const byAt = new Map<string, Mark>();
  for (const m of [...a, ...b]) byAt.set(m.at + m.text.slice(0, 40), m);
  return [...byAt.values()].sort((x, y) => x.at.localeCompare(y.at)).slice(-MAX_MARKS);
};
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((res, rej) => {
    const t = window.setTimeout(() => rej(new Error(`no answer from bb after ${ms / 1000} s (${what})`)), ms);
    p.then(
      (v) => (window.clearTimeout(t), res(v)),
      (e) => (window.clearTimeout(t), rej(e)),
    );
  });
}

// Runs inside the frame before the page's own scripts. A form submit never navigates the frame away (that would
// blank the page); the page's own submit handlers still run. The page can't add history entries (pushState becomes
// replaceState), so the phone's back always leaves the page instead of stepping through the page's own states. Script errors are reported so they show under the page.
const BRIDGE = `(function(){if(window.parent===window)return;var n=0,pend={},sent=[],saved=null,ready=false,waiters=[];
function post(m,p,id){var o={jsonrpc:"2.0",method:m,params:p};if(id)o.id=id;window.parent.postMessage(o,"*");}
function call(m,p){return new Promise(function(res,rej){var id="bbp-"+(++n);pend[id]={res:res,rej:rej};post(m,p,id);});}
var g=0;["pointerdown","keydown"].forEach(function(t){window.addEventListener(t,function(e){if(e.isTrusted)g++;},true);});
document.addEventListener("submit",function(e){e.preventDefault();},true);
function own(){return Array.prototype.filter.call(document.querySelectorAll("textarea,select,input"),function(x){return x.tagName!=="INPUT"||!/^(password|hidden|file|submit|button|reset|image|range|color)$/.test(x.type);});}
function tick(x){return x.type==="checkbox"||x.type==="radio";}
function key(x){return (x.name||(x.id?"#"+x.id:"~"+own().indexOf(x)))+(x.type==="checkbox"?"="+x.value:"");}
["input","change"].forEach(function(t){document.addEventListener(t,function(e){var x=e.target;if(!e.isTrusted||own().indexOf(x)<0||(x.type==="radio"&&!x.checked))return;post("bb/field",{key:key(x),value:x.type==="checkbox"?x.checked:x.value,text:!tick(x)&&x.tagName!=="SELECT"});},true);});
var back={};function fill(){own().forEach(function(x){var k=key(x),v=back[k];if(!Object.prototype.hasOwnProperty.call(back,k))return;if(x.type==="radio"&&x.value!==v)return;delete back[k];if(x.type==="checkbox"){if(x.checked===v)return;x.checked=v;}else if(x.type==="radio"){if(x.checked)return;x.checked=true;}else{if(x.value===v||(x.tagName!=="SELECT"&&x.value!==x.defaultValue))return;x.value=v;}x.dispatchEvent(new Event("input",{bubbles:true}));x.dispatchEvent(new Event("change",{bubbles:true}));});}
try{HTMLFormElement.prototype.submit=function(){if(this.requestSubmit)this.requestSubmit();};}catch(x){}
try{var rs=history.replaceState.bind(history);history.pushState=function(a,b,c){try{rs(a,b,c);}catch(x){}};}catch(x){}
window.addEventListener("error",function(e){post("bb/page-error",{message:String(e.message||"script error")});});
window.addEventListener("unhandledrejection",function(e){var r=e.reason;post("bb/page-error",{message:String(r&&r.message||r)});});
window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||d.jsonrpc!=="2.0")return;
if(d.method==="bb/measure"){var r=document.documentElement;post("ui/notifications/size-changed",{height:Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height)});return;}
if(d.method==="bb/page-state"){var p=d.params||{};sent=p.sent||[];if(!ready){saved=p.saved===undefined?null:p.saved;ready=true;var w=waiters;waiters=[];w.forEach(function(f){f();});back=p.fields||{};setTimeout(fill,60);setTimeout(fill,600);}return;}
if(typeof d.id==="string"&&pend[d.id]){var q=pend[d.id];delete pend[d.id];if(d.error)q.rej(new Error(d.error.message));else q.res(d.result);}});
window.bb={send:function(t){var s=String(t).trim();return call("bb/send",{text:s,gesture:g}).then(function(r){sent.push(s);return r;});},
save:function(v){var c=v===undefined?null:JSON.parse(JSON.stringify(v));saved=c;return call("bb/save",{value:c});},
get sent(){return sent.slice();},get saved(){return saved;},
ready:function(){return ready?Promise.resolve():new Promise(function(r){waiters.push(r);});}};})();`;

/** Last known height per page, so a page shown again (scrolling, the other view) doesn't jump. */
const heights = new Map<string, number>();

export function AnswerPage({ code, status, index, message, Original }: ExperimentalCodeFenceRendererProps) {
  if (status === "streaming") return <div role="status" className="my-2 text-xs text-muted-foreground">Writing page…</div>;
  if (!code.trim()) return <Original />;
  if (status === "unclosed")
    return (
      <div className="my-2">
        <Original />
        <div className="text-xs text-amber-700 dark:text-amber-300">This page wasn't finished (the reply ended before its closing ```), so it's shown as source.</div>
      </div>
    );
  return <PageFrame code={code} base={`page:${message.id}#${index}`} threadId={message.threadId} Original={Original} />;
}

/** Where a page keeps what it sent and saved, and where its sends go. Default: the thread (answer pages). */
export type PageStore = {
  load(): Promise<{ sent: Mark[]; saved: JsonValue }>;
  send(text: string): Promise<{ delivery: "sent" | "queued" }>;
  save(value: JsonValue): Promise<void>;
  /** One of the page's pictures (src/images.ts). */
  image?(key: string): Promise<string>;
};

export function PageFrame({ code, base, threadId, Original, title = "Answer page", store }: { code: string; base: string; threadId: string; Original?: ExperimentalCodeFenceRendererProps["Original"]; title?: string; store?: PageStore }) {
  const sdk = useSdk();
  const theme = useFrameTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const sentKey = `${base}:sent`;
  const savedKey = `${base}:saved`;
  /** What the user typed in the page's fields, on this device; and what went into a send Desk hasn't confirmed. */
  const fieldsKey = `fields:${base}`;
  const outKey = `pagesent:${base}`;
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [height, setHeight] = useState(() => heights.get(base) ?? FRAME_HEIGHT_BEFORE_FIRST_REPORT);
  /** Counts the frame's loads: state and theme go to the page again after every load. */
  const [loads, setLoads] = useState(0);
  const [stored, setStored] = useState<{ sent: Mark[]; saved: JsonValue } | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warns, setWarns] = useState<string[]>([]);
  /** Warnings stay until the page is shown again; the newest three are shown. */
  const setWarn = (w: string) => setWarns((all) => [...all.filter((x) => x !== w), w].slice(-3));
  const [showSource, setShowSource] = useState(false);
  const live = useRef({ sent: [] as Mark[], saved: null as JsonValue, sendBusy: false, lastGesture: -1, savedByPage: false, saving: Promise.resolve() as Promise<unknown> });

  // What was sent and saved before (a reload, another view). A slow read lets the page start empty after a while.
  useEffect(() => {
    let gone = false;
    const slow = window.setTimeout(() => {
      if (gone) return;
      setWarn("Still loading what was already sent or filled in on this page; it starts empty until that arrives.");
      setStored((s) => s ?? { sent: live.current.sent, saved: live.current.saved });
    }, 8000);
    (store ? store.load().then((x) => ({ [sentKey]: x.sent, [savedKey]: x.saved }) as Record<string, unknown>) : readMerged(sdk, threadId))
      .finally(() => window.clearTimeout(slow))
      .then((m) => {
        if (gone) return;
        const r = m as Record<string, unknown>;
        live.current.sent = mergeMarks(asMarks(r[sentKey]), live.current.sent);
        // A save the page made while this was loading is newer than what's stored.
        if (!live.current.savedByPage) live.current.saved = (r[savedKey] ?? null) as JsonValue;
        setWarns((w) => w.filter((x) => !x.startsWith("Still loading")));
        setStored({ sent: live.current.sent, saved: live.current.saved });
        const out = readDraft<{ text: string }>(outKey);
        if (out && live.current.sent.some((m) => m.text.slice(0, MARK_TEXT) === out.text.slice(0, MARK_TEXT))) dropDraft(outKey);
        else if (out) setError(`This was being sent when the page closed, and may have arrived: “${out.text}” Look in the chat before sending it again.`);
      })
      .catch((e) => {
        if (gone) return;
        setWarn(`Couldn't load what was already sent or filled in on this page: ${msg(e)}`);
        setStored({ sent: live.current.sent, saved: live.current.saved });
      });
    return () => {
      gone = true;
      window.clearTimeout(slow);
    };
  }, [sdk, threadId, sentKey, savedKey]);

  useEffect(() => {
    let gone = false;
    void appFontCss().then((fontCss) => {
      if (!gone) setSrcDoc(frameDocument(code, { theme, baseHref: new URL("/", window.location.href).href, fontCss, extraScript: `${BRIDGE}\n${IMAGE_SCRIPT}` }));
    });
    return () => {
      gone = true;
    };
    // The theme follows live through messages; rebuilding the page on a theme change would lose what the user filled in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const post = (data: unknown) => frameRef.current?.contentWindow?.postMessage(data, "*");
  useEffect(() => {
    if (loads) post(frameThemeMessage(theme));
  }, [theme, loads]);
  // The page reports its own height, but a report can be missed (the chat mounting or moving it), so ask again after
  // each load, after a moment, and whenever it comes into view.
  useEffect(() => {
    const frame = frameRef.current;
    if (!loads || !frame) return;
    const measure = () => post({ jsonrpc: "2.0", method: "bb/measure" });
    measure();
    const t = window.setTimeout(measure, 1500);
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && measure());
    io.observe(frame);
    return () => {
      window.clearTimeout(t);
      io.disconnect();
    };
  }, [loads]);
  useEffect(() => {
    if (loads && stored) post({ jsonrpc: "2.0", method: "bb/page-state", params: { sent: stored.sent.map((m) => m.text), saved: live.current.saved, fields: Object.fromEntries(Object.entries(readDraft<PageFields>(fieldsKey) ?? {}).map(([k, f]) => [k, f.v])) } });
  }, [loads, stored]);

  useLayoutEffect(() => {
    const reply = (id: unknown, result: unknown, err?: string) =>
      post(err ? { jsonrpc: "2.0", id, error: { code: -32000, message: err } } : { jsonrpc: "2.0", id, result });
    /** A refusal: the page gets the reason, and the user sees it under the page. */
    const refuse = (id: unknown, why: string) => {
      setWarn(`The page tried to send but it was refused: ${why}`);
      reply(id, null, why);
    };

    const send = async (id: unknown, raw: unknown) => {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!text) return refuse(id, "the text was empty.");
      if (text.length > MAX_TEXT) return refuse(id, `it was too long (${text.length} characters, at most ${MAX_TEXT}).`);
      if (/^[/$]/.test(text)) return refuse(id, "it starts with / or $, which could run as a command.");
      if (live.current.sendBusy) return refuse(id, "a send from this page was still in progress.");
      live.current.sendBusy = true;
      setSending(text);
      setError(null);
      // From here on what is in this text is being sent, no longer unsent.
      const before = readDraft<PageFields>(fieldsKey);
      const left = before && afterSend(before, text);
      if (left && Object.keys(left).length) writeDraft(fieldsKey, left);
      else dropDraft(fieldsKey);
      writeDraft(outKey, { text });
      try {
        const r = (await withTimeout(store ? store.send(text) : sdk.threads.send({ threadId, input: [{ type: "text", text, mentions: [] }], mode: "queue-if-active" }), SEND_TIMEOUT_MS, "send")) as { delivery?: string };
        dropDraft(outKey);
        const queued = r?.delivery === "queued";
        const mark: Mark = { text: text.length > MARK_TEXT ? text.slice(0, MARK_TEXT) + "…" : text, at: new Date().toISOString(), ...(queued ? { queued: true } : {}) };
        live.current.sent = mergeMarks(live.current.sent, [mark]);
        setStored({ sent: live.current.sent, saved: live.current.saved });
        reply(id, { delivery: queued ? "queued" : "sent" });
        if (store) return; // the store keeps its own record of sends
        try {
          // Read again before writing, so marks from another view (bb's thread view) aren't overwritten.
          const now = (await withTimeout(readMerged(sdk, threadId), SAVE_TIMEOUT_MS, "read")) as Record<string, unknown>;
          live.current.sent = mergeMarks(asMarks(now[sentKey]), live.current.sent);
          await withTimeout(sdk.threads.updatePluginMetadata({ threadId, set: { [sentKey]: live.current.sent } }), SAVE_TIMEOUT_MS, "save");
          setStored({ sent: live.current.sent, saved: live.current.saved });
        } catch (e) {
          setWarn(`Sent, but couldn't save that it was sent (${msg(e)}); after a reload the page won't know.`);
        }
      } catch (e) {
        // What is known, without contradiction: nothing was sent / it failed / it may have gone out.
        const m = e instanceof TapError && e.outcome !== "maybe-sent" ? (e.outcome === "failed" ? `Not sent: ${e.message}` : e.message) : `Couldn't confirm the send: ${msg(e)}. Look in the chat before sending again.`;
        if (e instanceof TapError && e.outcome !== "maybe-sent") {
          dropDraft(outKey);
          if (before) writeDraft(fieldsKey, { ...before, ...readDraft<PageFields>(fieldsKey) });
        }
        setError(m);
        reply(id, null, m);
      } finally {
        live.current.sendBusy = false;
        setSending(null);
      }
    };

    const save = (id: unknown, value: unknown) => {
      let json: string;
      try {
        json = JSON.stringify(value ?? null);
      } catch (e) {
        return reply(id, null, `Can't save this value: ${msg(e)}`);
      }
      const bytes = new TextEncoder().encode(json).length;
      if (bytes > MAX_SAVED_BYTES) {
        const m = `Too much to keep for this page (${Math.ceil(bytes / 1024)} KB, at most ${MAX_SAVED_BYTES / 1024} KB); what's filled in won't survive a reload.`;
        setWarn(m);
        return reply(id, null, m);
      }
      live.current.saved = JSON.parse(json) as JsonValue;
      live.current.savedByPage = true;
      // One write at a time, in order; a hanging write gives up so later ones aren't blocked.
      live.current.saving = live.current.saving.then(() =>
        withTimeout<unknown>(store ? store.save(JSON.parse(json) as JsonValue) : sdk.threads.updatePluginMetadata({ threadId, set: { [savedKey]: JSON.parse(json) } }), SAVE_TIMEOUT_MS, "save")
          .then(() => reply(id, { saved: true }))
          .catch((e) => {
            const m = `Couldn't keep what's filled in on this page (${msg(e)}); after a reload it'll be gone.`;
            setWarn(m);
            reply(id, null, m);
          }),
      );
    };

    /** The user's own recent tap or key press in this frame (not elsewhere in bb), and only one send per tap. */
    const tappedHere = () => {
      const frame = frameRef.current;
      return !!frame && document.activeElement === frame && navigator.userActivation?.isActive === true;
    };

    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const d = event.data as { jsonrpc?: string; id?: unknown; method?: string; params?: { text?: unknown; value?: unknown; message?: unknown; gesture?: unknown } } | null;
      if (store?.image && serveImages(d, frame, (k) => withTimeout(store.image!(k), 40_000, "loading a picture"))) return;
      const h = readFrameContentHeight(d);
      if (h !== undefined) {
        const c = clampFrameHeight(h);
        heights.set(base, c);
        return setHeight(c);
      }
      const link = readFrameLinkRequest(d);
      if (link) {
        if (!tappedHere()) return;
        openFrameLink(link.url);
        return post(frameResult(link.id));
      }
      if (!d || d.jsonrpc !== "2.0") return;
      if (d.method === "bb/page-error") return setWarn(`The page had an error: ${String(d.params?.message ?? "unknown").slice(0, 300)}`);
      if (d.method === "bb/field") {
        const p = d.params as { key?: unknown; value?: unknown; text?: unknown };
        if (typeof p?.key === "string" && (typeof p.value === "string" || typeof p.value === "boolean")) writeDraft(fieldsKey, { ...readDraft<PageFields>(fieldsKey), [p.key]: { v: p.value, ...(p.text === true ? { text: true } : {}) } });
        return;
      }
      if (typeof d.id !== "string") return;
      if (d.method === "bb/send") {
        if (!tappedHere()) return refuse(d.id, "sending only works right after a tap or key press in the page.");
        // The browser counts a tap as recent for about 5 s; the page counts the user's taps, and each tap sends once.
        const gesture = typeof d.params?.gesture === "number" ? d.params.gesture : -1;
        if (gesture <= live.current.lastGesture) return refuse(d.id, "a second send from the same tap.");
        live.current.lastGesture = gesture;
        void send(d.id, d.params?.text);
      } else if (d.method === "bb/save") save(d.id, d.params?.value);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sdk, threadId, sentKey, savedKey, base]);

  const sent = stored?.sent ?? [];
  return (
    <WideBlock fit="fill" className="my-2">
      <div style={{ height }}>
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
      <div className="mt-1 flex flex-col gap-0.5 text-[13px]">
        {sending ? <div className="text-muted-foreground">Sending…</div> : null}
        {sent.map((m, i) => (
          <div key={i} className="flex min-w-0 gap-1.5 text-foreground/80">
            <span className="shrink-0 font-medium">✓ Sent {time(m.at)}{m.queued ? " (queued: goes in when the agent's current turn ends)" : ""}:</span>
            <span className="min-w-0 truncate text-muted-foreground">{m.text.replace(/\s+/g, " ")}</span>
          </div>
        ))}
        {warns.map((w) => (
          <div key={w} className="text-amber-700 dark:text-amber-300">{w}</div>
        ))}
        {error ? <div className="text-destructive">{error}</div> : null}
        <button type="button" onClick={() => setShowSource(!showSource)} className="self-start py-1 text-xs text-muted-foreground underline-offset-2 hover:underline">
          {showSource ? "Hide page source" : "Page source"}
        </button>
      </div>
      {showSource ? Original ? <Original /> : <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">{code}</pre> : null}
    </WideBlock>
  );
}

const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};
