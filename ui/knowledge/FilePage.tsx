// One knowledge file as a readable page: Back, its title, where it lives and when it changed, then the text
// rendered with bb's Markdown (front matter shown as a short line, not as raw YAML).
import { Markdown } from "@get-bb/plugin-sdk/app";
import { ChevronLeft, Info } from "lucide-react";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorLine, TITLE, when } from "../bits.js";
import { errText, useDeskRpc, withTimeout } from "../data.js";
import { cn } from "../bits.js";
import { openWeb } from "../filelink.js";
import { PageView } from "./PageView.js";

type FileView = { path: string; text: string; size: number; mtime: number; folder: string | null; /** What this text is, for one that isn't simply a file. */ note?: string; /** Shown as written (a program, a prompt). */ plain?: boolean; /** Not a file: put together by Desk. */ made?: boolean; /** The HTML page this note opens as. */ page?: string; pageError?: string };

/** Files opened during this visit: shown at once when opened again, and read again behind it. */
const opened = new Map<string, FileView>();
function keep(f: FileView) {
  opened.delete(f.path);
  opened.set(f.path, f);
  if (opened.size > 30) opened.delete(opened.keys().next().value!);
}

/** Splits "---\nname: …\ndescription: …\n---" off the top. */
export function splitFrontMatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv && kv[2]) meta[kv[1]!] = kv[2].replace(/^["']|["']$/g, "");
  }
  return { meta, body: text.slice(m[0].length) };
}

/** Where a link in a file leads: another knowledge file (a relative .md link, or an absolute path), a web address, a
 * part of this page, or something Desk can't open. */
export function linkTarget(href: string, from: string): { kind: "file"; path: string; title: string } | { kind: "web"; url: string } | { kind: "anchor" } | { kind: "other" } {
  if (/^https?:\/\//i.test(href)) return { kind: "web", url: href };
  if (href.startsWith("#")) return { kind: "anchor" };
  let p = href.split("#")[0]!.split("?")[0]!;
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep as written */
  }
  p = p.replace(/^file:\/\//, "");
  if (!p || !/\.md$/i.test(p)) return { kind: "other" };
  const base = p.startsWith("/") ? [] : from.split("/").slice(0, -1);
  const parts: string[] = [];
  for (const seg of [...base, ...p.split("/")]) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return { kind: "file", path: "/" + parts.join("/"), title: parts[parts.length - 1]!.replace(/\.md$/i, "") };
}

export function FilePage({ path, title, onBack, onOpen }: { path: string; title: string; onBack: () => void; onOpen?: (f: { path: string; title: string }) => void }) {
  const rpc = useDeskRpc();
  const [file, setFile] = useState<FileView | null>(() => opened.get(path) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setBusy(true);
    setError(null);
    withTimeout(rpc.call("knowledgeFile", { path }) as Promise<FileView>, 20_000, "reading the file")
      .then((f) => {
        keep(f);
        if (mine === seq.current) setFile((old) => (old && old.mtime === f.mtime && old.text === f.text && old.note === f.note ? old : f));
      })
      .catch((e) => mine === seq.current && setError(errText(e)))
      .finally(() => mine === seq.current && setBusy(false));
  }, [rpc, path]);
  useEffect(load, [load]);
  const scroller = useRef<HTMLDivElement>(null);
  // Braces matter: scrollTo returns a Promise in current Chrome, and an effect must not return one.
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [path]);

  const fm = file ? splitFrontMatter(file.text) : null;
  const [linkNote, setLinkNote] = useState<string | null>(null);
  // A link inside the file: another knowledge file opens here (back returns), a web address outside; never bb's own
  // navigation (which reloaded the app and read for a long time).
  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest?.("a[href]");
    if (!a || !file) return;
    const href = a.getAttribute("href") ?? "";
    const to = linkTarget(href, file.path);
    if (to.kind === "anchor") return;
    e.preventDefault();
    e.stopPropagation();
    if (to.kind === "web") openWeb(to.url);
    else if (to.kind === "file" && onOpen) onOpen({ path: to.path, title: to.title });
    else setLinkNote(`This link can't be opened in Desk: ${href}`);
  };
  const page = file?.page && !file.pageError ? file.page : null;
  const [about, setAbout] = useState(false);
  return (
    <div className="absolute inset-0 flex flex-col bg-background">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-1.5">
        <button type="button" onClick={onBack} className="flex h-10 items-center gap-0.5 rounded-full pl-1 pr-3 text-sm hover:bg-accent">
          <ChevronLeft className="size-5" /> Knowledge
        </button>
        {page ? (
          <>
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{title}</span>
            <button type="button" onClick={() => setAbout(!about)} aria-expanded={about} aria-label="The note about this page" className={cn("flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-accent", about && "bg-accent")}>
              <Info className="size-5" />
            </button>
          </>
        ) : null}
      </div>
      {/* Stays loaded under the note, so what the user has set on it is kept. */}
      {page ? <PageView key={page} path={page} title={title} hidden={about} /> : null}
      <div ref={scroller} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", page && !about && "hidden")}>
        <article className="mx-auto w-full max-w-2xl px-4 pb-10 pt-4">
          <h1 className={TITLE}>{title}</h1>
          {fm?.meta.description ? <p className="mt-1 text-sm text-muted-foreground">{fm.meta.description}</p> : null}
          {file?.pageError ? <ErrorLine className="mt-3">This note's page can't be shown: {file.pageError}. Below is only the note.</ErrorLine> : null}
          {file?.note ? <p className="mt-1 text-sm text-muted-foreground">{file.note}</p> : null}
          {file ? (
            <div className="mt-1 text-xs text-muted-foreground">
              {file.folder && !file.folder.startsWith("..") ? `${file.folder} · ` : ""}{file.mtime ? `changed ${when(file.mtime)} · ` : ""}{file.size < 1024 ? `${file.size} bytes` : `${Math.round(file.size / 1024)} KB`}
            </div>
          ) : null}
          {error ? (
            <ErrorLine className="mt-4">
              {file ? "This file couldn't be read again, so what you see may be older:" : "This file couldn't be read:"} {error}{" "}
              <button type="button" className="underline" onClick={load} disabled={busy}>
                Try again
              </button>
            </ErrorLine>
          ) : null}
          {!file && !error ? <div className="py-8 text-sm text-muted-foreground">Reading…</div> : null}
          {linkNote ? <ErrorLine className="mt-3">{linkNote}</ErrorLine> : null}
          {file?.text.includes("[hidden]") ? <div className="mt-1 text-xs text-muted-foreground">[hidden] stands for a key, a password or a private address.</div> : null}
          {fm && file!.plain ? <pre className="mt-4 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{file!.text}</pre> : fm ? (
            <div onClickCapture={onClick}>
              <Body key={file!.mtime} text={fm.body} />
            </div>
          ) : null}
          {file && !file.made ? <div className="mt-8 break-all border-t pt-2 text-[11px] text-muted-foreground">{file.path}</div> : null}
        </article>
      </div>
    </div>
  );
}

/** Formatting a long file keeps the phone busy for half a second or more, so its beginning is drawn first and the rest
 * right after. Cut only before a heading outside a code block, so both parts read as in one piece. */
const FIRST_PART = 3_000;
export function splitForDrawing(text: string): [string, string] {
  if (text.length < FIRST_PART * 2) return [text, ""];
  // A link or footnote defined elsewhere in the file ("[x]: …") only works in one piece.
  if (/^ {0,3}\[[^\]]+\]:\s/m.test(text)) return [text, ""];
  let at = 0;
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (f && !fence) fence = f;
    else if (f && fence && f[0] === fence[0] && f.length >= fence.length) fence = null;
    else if (!fence && at >= FIRST_PART && /^#{1,6}\s/.test(line)) return [text.slice(0, at), text.slice(at)];
    at += line.length + 1;
  }
  return [text, ""];
}

const SLOW_MS = 6_000;
/** The text, drawn by bb's Markdown. bb loads that piece of its app separately and shows an empty box meanwhile (if it
 * fails: "Could not load. Try again"), so this says that it is loading and, after a while, shows the text as it is written. */
function Body({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setDrawn(!!el.querySelector("[data-markdown-preview]"));
    look();
    const o = new MutationObserver(look);
    o.observe(el, { childList: true, subtree: true });
    const t = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      o.disconnect();
      window.clearTimeout(t);
    };
  }, []);
  const waiting = !drawn && !!text.trim();
  const [first, rest] = useMemo(() => splitForDrawing(text), [text]);
  // The rest only once the beginning is on screen (a frame later, so the browser has painted it).
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!drawn || !rest) return;
    const t = window.setTimeout(() => startTransition(() => setAll(true)), 60);
    return () => window.clearTimeout(t);
  }, [drawn, rest]);
  return (
    <>
      {waiting && !slow ? <div className="py-8 text-sm text-muted-foreground">Preparing the text…</div> : null}
      {waiting && slow ? (
        <>
          <ErrorLine className="mt-4">The part of bb that formats text hasn't loaded, so this is the plain text. It changes to the formatted text if it still loads.</ErrorLine>
          <pre className="mt-4 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{text}</pre>
        </>
      ) : null}
      <div ref={box}>
        <Markdown content={first} className="mt-4" />
        {rest && all ? <Markdown content={rest} className="mt-4" /> : null}
        {rest && !all && drawn ? <div className="py-4 text-sm text-muted-foreground">Preparing the rest…</div> : null}
      </div>
    </>
  );
}
