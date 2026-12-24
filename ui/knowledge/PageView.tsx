// A page of the notes (HTML with its own scripts), drawn in a frame of its own. The page is somebody's code, so it gets
// nothing: no origin (no login, no storage, nothing of bb, Desk or the user's data), and nothing from or to the internet. What it
// brings along works (scripts, styles, embedded pictures); links open outside after a tap. What goes wrong is said above it.
import { useCallback, useEffect, useRef, useState } from "react";
import type { HostFile } from "../../src/files";
import { cn, ErrorLine } from "../bits.js";
import { errText, useDeskRpc, withTimeout } from "../data.js";
import { openFrameLink } from "../filelink.js";
import { frameDocument, frameResult, frameThemeMessage, readFrameLinkRequest } from "../page/frame.js";
import { IMAGE_SCRIPT, serveImages } from "../page/images.js";
import { appFontCss, useFrameTheme } from "../page/theme.js";

export const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; form-action 'none'";
/** Before the page's own scripts: says when it starts, what fails and what was refused; no history entries of its own. */
const REPORT = `(function(){if(window.parent===window)return;function p(m,t){window.parent.postMessage({jsonrpc:"2.0",method:m,params:{message:String(t||"").slice(0,300)}},"*");}
p("bb/page-started");
window.addEventListener("error",function(e){if(e.message)p("bb/page-error",e.message);},true);
window.addEventListener("unhandledrejection",function(e){var r=e.reason;p("bb/page-error",r&&r.message||r);});
document.addEventListener("securitypolicyviolation",function(e){p("bb/page-refused",e.blockedURI);});
try{var rs=history.replaceState.bind(history);history.pushState=function(a,b,c){try{rs(a,b,c);}catch(x){}};}catch(x){}
document.addEventListener("submit",function(e){e.preventDefault();},true);})();`;
const START_MS = 10_000;

export function PageView({ path, title, hidden }: { path: string; title: string; hidden: boolean }) {
  const rpc = useDeskRpc();
  const theme = useFrameTheme();
  const themeNow = useRef(theme);
  themeNow.current = theme;
  const ref = useRef<HTMLIFrameElement>(null);
  const [file, setFile] = useState<HostFile | null>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const [started, setStarted] = useState(false);
  const [n, setN] = useState(0);
  const loads = useRef(0);
  const again = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    let gone = false;
    loads.current = 0;
    setFile(null);
    setDoc(null);
    setError(null);
    setWarn(null);
    setRefused([]);
    setStarted(false);
    (async () => {
      const f = await withTimeout(rpc.call("knowledgePage", { path }) as Promise<HostFile>, 60_000, "reading the page");
      const fontCss = await appFontCss().catch(() => "");
      if (gone) return;
      setFile(f);
      setDoc(frameDocument(f.text ?? "", { theme: themeNow.current, baseHref: new URL("/", window.location.href).href, fontCss, extraScript: REPORT + IMAGE_SCRIPT, csp: PAGE_CSP }));
    })().catch((e) => !gone && setError(errText(e)));
    return () => {
      gone = true;
    };
  }, [rpc, path, n]);
  useEffect(() => {
    ref.current?.contentWindow?.postMessage(frameThemeMessage(theme), "*");
  }, [theme]);
  useEffect(() => {
    if (!doc || started) return;
    const t = window.setTimeout(() => setWarn("The page hasn't started. It may be too big for this device, or broken."), START_MS);
    return () => window.clearTimeout(t);
  }, [doc, started]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const f = ref.current;
      if (!f || !file || e.source !== f.contentWindow) return;
      if (serveImages(e.data, f, async (k) => file.images?.[k] ?? Promise.reject(new Error("not in this page")))) return;
      const link = readFrameLinkRequest(e.data);
      if (link) {
        if (document.activeElement === f && navigator.userActivation?.isActive) {
          openFrameLink(link.url);
          f.contentWindow?.postMessage(frameResult(link.id), "*");
        }
        return;
      }
      const d = e.data as { method?: unknown; params?: { message?: unknown } } | null;
      const text = String(d?.params?.message ?? "").slice(0, 300);
      if (d?.method === "bb/page-started") (setStarted(true), setWarn(null));
      else if (d?.method === "bb/page-error") setWarn(`Part of this page doesn't work: ${text || "unknown error"}`);
      else if (d?.method === "bb/page-refused") setRefused((r) => (r.includes(text) || r.length > 4 ? r : [...r, text]));
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [file]);
  const onLoad = () => {
    // A second load means the page went somewhere else inside its frame: that is taken away.
    if (++loads.current > 1) {
      setDoc(null);
      setError("it tried to go to another address, so it was closed.");
      return;
    }
    ref.current?.contentWindow?.postMessage(frameThemeMessage(themeNow.current), "*");
  };
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", hidden && "hidden")}>
      {error ? (
        <ErrorLine className="m-3">
          This page can't be shown: {error}{" "}
          <button type="button" className="underline" onClick={again}>
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {warn ? <ErrorLine className="m-3">{warn}</ErrorLine> : null}
      {refused.length ? <ErrorLine className="m-3">This page wanted something from outside, which pages here don't get: {refused.join(", ")}</ErrorLine> : null}
      {!doc && !error ? <div className="p-6 text-sm text-muted-foreground">Reading…</div> : null}
      {doc ? <iframe ref={ref} title={title} srcDoc={doc} sandbox="allow-scripts allow-forms" onLoad={onLoad} className="block min-h-0 w-full flex-1 border-0" style={{ colorScheme: theme.appearance }} /> : null}
    </div>
  );
}
