// A file on the server that a link in a chat, a task or a card points to (?file=/abs/path in Desk's address): a page,
// a picture, a note or plain text, over the tab it was opened from. Back returns there. Anything that can't be shown
// says why.
import { ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HostFile } from "../src/files";
import { ErrorLine, when } from "./bits.js";
import { errText, useDeskRpc, withTimeout } from "./data.js";
import { Markdown } from "./Md.js";
import { openFrameLink } from "./filelink.js";
import { frameDocument, frameResult, frameThemeMessage, readFrameLinkRequest } from "./page/frame.js";
import { IMAGE_SCRIPT, serveImages } from "./page/images.js";
import { appFontCss, useFrameTheme } from "./page/theme.js";

export function FileScreen({ path, onBack, onKnowledge }: { path: string; onBack: () => void; onKnowledge: (f: { path: string; title: string }) => void }) {
  const rpc = useDeskRpc();
  const [file, setFile] = useState<HostFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toKnowledge = useRef(onKnowledge);
  toKnowledge.current = onKnowledge;
  const load = useCallback(() => {
    let gone = false;
    setError(null);
    setFile(null);
    withTimeout(rpc.call("hostFile", { path }) as Promise<HostFile>, 60_000, "reading the file")
      .then((f) => !gone && (f.knowledge ? toKnowledge.current(f.knowledge) : setFile(f)))
      .catch((e) => !gone && setError(errText(e)));
    return () => {
      gone = true;
    };
  }, [rpc, path]);
  useEffect(load, [load]);
  const title = (file?.kind === "html" && /<title[^>]*>([^<]*)<\/title>/i.exec(file.text ?? "")?.[1]?.trim()) || path.split("/").pop() || path;
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background" role="dialog" aria-label={title}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-1.5">
        <button type="button" onClick={onBack} aria-label="Back" className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-accent">
          <ChevronLeft className="size-5" />
        </button>
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{title}</span>
        {file ? <span className="shrink-0 pr-2 text-xs text-muted-foreground">{when(file.mtime)}</span> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error ? (
          <ErrorLine className="m-3">
            This file couldn't be opened: {error}{" "}
            <button type="button" className="underline" onClick={load}>
              Try again
            </button>
          </ErrorLine>
        ) : !file ? (
          <div className="p-6 text-sm text-muted-foreground">Reading…</div>
        ) : file.kind === "html" ? (
          <HtmlFile file={file} title={title} />
        ) : file.kind === "image" ? (
          <img src={file.images!.self} alt={file.name} className="mx-auto block max-w-full" />
        ) : file.kind === "md" ? (
          <div className="mx-auto max-w-2xl px-4 py-4">
            <Markdown content={file.text!.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")} />
          </div>
        ) : file.kind === "text" ? (
          <pre className="whitespace-pre-wrap break-words p-3 font-mono text-[12.5px] leading-relaxed">{file.text}</pre>
        ) : (
          <div className="p-6 text-sm text-muted-foreground">Desk can't show this kind of file ({file.name}, {Math.ceil(file.size / 1024)} KB).</div>
        )}
      </div>
    </div>
  );
}

const NO_BRIDGE = `window.bb={send:function(){return Promise.reject(new Error("This page was opened as a file, so it can't send."));},answer:function(){return this.send();},save:function(){return Promise.resolve();},sent:[],saved:null,ready:function(){return Promise.resolve();}};`;
function HtmlFile({ file, title }: { file: HostFile; title: string }) {
  const theme = useFrameTheme();
  const ref = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    let gone = false;
    void appFontCss().catch(() => "").then((fontCss) => {
      if (!gone) setDoc(frameDocument(file.text ?? "", { theme, baseHref: new URL("/", window.location.href).href, fontCss, extraScript: NO_BRIDGE + IMAGE_SCRIPT }));
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  useEffect(() => {
    if (loads) ref.current?.contentWindow?.postMessage(frameThemeMessage(theme), "*");
  }, [theme, loads]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const f = ref.current;
      if (!f || e.source !== f.contentWindow) return;
      if (serveImages(e.data, f, async (k) => file.images?.[k] ?? Promise.reject(new Error("not in this file")))) return;
      const link = readFrameLinkRequest(e.data);
      if (link && document.activeElement === f && navigator.userActivation?.isActive) {
        openFrameLink(link.url);
        f.contentWindow?.postMessage(frameResult(link.id), "*");
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [file]);
  return doc === null ? null : <iframe ref={ref} title={title} srcDoc={doc} sandbox="allow-scripts allow-forms" onLoad={() => setLoads((n) => n + 1)} className="block size-full border-0" style={{ colorScheme: loads ? theme.appearance : "light" }} />;
}
