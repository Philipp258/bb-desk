// The Chat tab's list: what works right now, then every chat by when the user last
// wrote in it or it had something for the user: Recent, a divider, Older without an end. A chat's parent is a small label.
// Jobs and Usage are views of their own beside it. What a row says comes from Desk's server (src/chats.ts); whether a
// chat works, waits or failed comes live from bb. Signs instead of sentences.
import { AlertTriangle, AudioLines, CircleHelp, CornerLeftUp, Loader2, MessagesSquare, Plus, Repeat, Search, Sigma, Star, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ChatListView } from "../../src/chats";
import { cn, ErrorLine, Note } from "../bits.js";
import { errText, useDeskRpc, useLive, withTimeout } from "../data.js";
import { WaitSign } from "../signs.js";
import { Jobs, short, useNow } from "./parts.js";
import { isFailed, isJobRun, isRunning, jobName, type ChatInfo, type Thread, type Tree } from "./tree.js";
import { VoiceApp } from "./VoiceApp.js";

type Row = Omit<ChatListView["recent"][number], "about"> & { about: { kind: string; text: string } | null };
type Ctx = { live: Map<string, Thread>; info: Map<string, ChatInfo>; current: string | null; chief: string; now: number; onOpen: (id: string) => void };
type View = "chats" | "jobs" | "voice";

export function ChatList(props: { tree: Tree; status: "error" | "loading" | "ready"; info: Map<string, ChatInfo>; linksError: string | null; chief: string; current: string | null; onOpen: (id: string) => void; onNew: () => void; newFailed: boolean; onUsage: () => void; onClose?: () => void }) {
  const { tree, info, chief, current, onOpen, onClose } = props;
  const now = useNow();
  const [view, setView] = useState<View>("chats");
  const [q, setQ] = useState("");
  const ctx: Ctx = { live: tree.byId, info, current, chief, now, onOpen };
  const failedJobs = tree.jobs.reduce((n, j) => n + j.failedToday.length, 0);
  const tab = (v: View, icon: ReactNode, label: string, sign?: ReactNode) => (
    <button type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cn("flex h-9 items-center whitespace-nowrap rounded-full text-sm", onClose ? "gap-1 px-2.5" : "gap-1 px-2" /* the 340 px column on a computer */, view === v ? "bg-accent font-semibold" : "text-muted-foreground hover:bg-accent/50")}>
      {icon} {label} {sign}
    </button>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn("flex items-center pb-1 pt-2", onClose ? "gap-1 px-3" : "gap-0.5 px-2")} role="tablist">
        {tab("chats", <MessagesSquare className="size-4" />, "Chats")}
        {tab("jobs", <Repeat className="size-4" />, "Jobs", failedJobs ? <span className="text-xs font-semibold text-destructive" aria-label={`${failedJobs} failed today`}>{failedJobs}</span> : null)}
        {tab("voice", <AudioLines className="size-4" />, "Voice")}
        {/* Not a view of this list but a page of its own. */}
        <button type="button" onClick={props.onUsage} className={cn("flex h-9 items-center whitespace-nowrap rounded-full text-sm text-muted-foreground hover:bg-accent/50", onClose ? "gap-1 px-2.5" : "gap-1 px-2")}>
          <Sigma className="size-4" /> Usage
        </button>
        <span className="flex-1" />
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close all chats" className="flex size-10 items-center justify-center rounded-full hover:bg-accent">
            <X className="size-5" />
          </button>
        ) : null}
      </div>
      {view === "chats" ? (
        <div className="flex items-center gap-1 px-3 pb-2 pt-1">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border bg-card px-3 focus-within:ring-2 focus-within:ring-ring">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search chats" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" />
            {q ? (
              <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="-mr-1 flex size-8 items-center justify-center rounded-full hover:bg-accent">
                <X className="size-4" />
              </button>
            ) : null}
          </label>
          {/* Beside the search: the row above has no room for it on a phone. */}
          <button type="button" onClick={props.onNew} aria-label="New chat" className="relative flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-accent">
            <Plus className="size-5" />
            {props.newFailed ? <span className="absolute right-1 top-1 size-2.5 rounded-full bg-red-600" aria-label="the last start failed" /> : null}
          </button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
        {props.status === "error" ? <ErrorLine className="mx-3 mb-2">bb's live list couldn't be read: what works right now may be missing.</ErrorLine> : null}
        {view === "jobs" ? <Jobs live={tree.byId} current={current} now={now} onOpen={onOpen} /> : view === "voice" ? <VoiceApp /> : q.trim() ? <Results q={q.trim()} ctx={ctx} /> : <Chats ctx={ctx} linksError={props.linksError} />}
      </div>
    </div>
  );
}

function Chats({ ctx, linksError }: { ctx: Ctx; linksError: string | null }) {
  const rpc = useDeskRpc();
  const first = useLive((r) => r.call("chatList", {}) as Promise<ChatListView & { listError: string | null }>, []);
  // Older pages, read as the user scrolls. The first page is live; what it shows is left out of the later ones.
  const [pages, setPages] = useState<{ rows: Row[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const d = first.data;
  const top = d ? [...d.recent, ...d.older] : [];
  const shown = new Set([ctx.chief, ...top.map((r) => r.id)]);
  const later = (pages?.rows ?? []).filter((r) => !shown.has(r.id));
  const older: Row[] = [...(d?.older ?? []), ...later];
  const more = pages ? pages.more : (d?.more ?? false);
  const last = older[older.length - 1];
  const loading = useRef(false);
  const readMore = useCallback(async () => {
    if (loading.current || !last) return;
    loading.current = true;
    setBusy(true);
    try {
      const p = (await withTimeout(rpc.call("chatList", { before: { at: last.at, id: last.id } }), 20_000, "reading older chats")) as ChatListView;
      setPages((o) => ({ rows: [...(o?.rows ?? []), ...p.older.filter((r) => !o?.rows.some((x) => x.id === r.id))], more: p.more }));
      setMoreError(null);
    } catch (e) {
      setMoreError(errText(e));
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }, [rpc, last]);
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!more || moreError || !end.current) return;
    const o = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && void readMore(), { rootMargin: "600px" });
    o.observe(end.current);
    return () => o.disconnect();
  }, [more, moreError, readMore]);

  // A chat that asks the user something counts as recent, wherever it was.
  const asks = older.filter((r) => ctx.live.get(r.id)?.hasPendingInteraction);
  const st = d?.state;
  return (
    <div>
      <Working ctx={ctx} />
      {first.error ? <ErrorLine className="mx-3 my-2">The chats couldn't be read: {first.error}</ErrorLine> : null}
      {d?.listError ? <ErrorLine className="mx-3 my-2">New chats may be missing: {d.listError}</ErrorLine> : null}
      {st?.failed ? <ErrorLine className="mx-3 my-2">{st.failed} not read: {st.error}</ErrorLine> : null}
      {linksError ? <ErrorLine className="mx-3 my-2">Tasks of the chats couldn't be read: {linksError}</ErrorLine> : null}
      {st && (st.unread > 0 || !st.listed) ? (
        <Note className="flex items-center gap-1.5 px-4 py-1.5">
          <Loader2 className="size-3 animate-spin" /> {st.listed ? `${st.unread} chats left to read` : "Reading your chats"}
        </Note>
      ) : null}
      {!d && !first.error ? <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" aria-label="Loading" /> : null}
      {d?.chief ? <ChatRow r={d.chief} ctx={ctx} /> : null}
      {asks.map((r) => (
        <ChatRow key={`a${r.id}`} r={r} ctx={ctx} />
      ))}
      {d?.recent.map((r) => <ChatRow key={r.id} r={r} ctx={ctx} />)}
      {older.length ? <Divider>Older</Divider> : null}
      {older.filter((r) => !asks.includes(r)).map((r) => (
        <ChatRow key={r.id} r={r} ctx={ctx} dim />
      ))}
      {moreError ? (
        <ErrorLine className="mx-3 my-2">
          Older chats couldn't be read: {moreError}{" "}
          <button type="button" className="underline" onClick={() => void readMore()}>
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {more ? <div ref={end} className="flex h-12 items-center justify-center">{busy ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading older chats" /> : null}</div> : null}
    </div>
  );
}

const Divider = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center gap-3 px-4 pb-1 pt-4 text-xs text-muted-foreground">
    {children} <span className="h-px flex-1 bg-border" />
  </div>
);

/** What works right now, job runs too: one short line each, the longest-running last. */
function Working({ ctx }: { ctx: Ctx }) {
  const [all, setAll] = useState(false);
  const start = (t: Thread) => t.experimental_statusChangedAt || t.updatedAt;
  const on = [...ctx.live.values()].filter(isRunning).sort((a, b) => start(b) - start(a));
  if (!on.length) return null;
  const shown = all || on.length <= 5 ? on : on.slice(0, 4);
  return (
    <div className="mx-3 mb-2 rounded-xl border bg-card py-1" aria-label="Working now">
      {shown.map((t) => (
        <button key={t.id} type="button" onClick={() => ctx.onOpen(t.id)} className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-[14px] hover:bg-accent/50">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" aria-label="working" />
          <span className="min-w-0 flex-1 truncate">{isJobRun(t) ? jobName(t) : t.displayTitle}</span>
          {isJobRun(t) ? <Repeat className="size-3 shrink-0 text-muted-foreground" aria-label="job" /> : null}
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{short(start(t), ctx.now)}</span>
        </button>
      ))}
      {shown.length < on.length ? (
        <button type="button" onClick={() => setAll(true)} className="min-h-9 w-full px-3 text-left text-sm text-muted-foreground" aria-label={`Show ${on.length - shown.length} more`}>
          +{on.length - shown.length}
        </button>
      ) : null}
    </div>
  );
}

function ChatRow({ r, ctx, dim }: { r: Row; ctx: Ctx; dim?: boolean }) {
  const t = ctx.live.get(r.id);
  const active = ctx.current === r.id;
  const wait = ctx.info.get(r.id)?.waiting;
  return (
    <button type="button" onClick={() => ctx.onOpen(r.id)} aria-current={active ? "true" : undefined} className={cn("flex min-h-14 w-full items-start gap-2 px-4 py-2 text-left hover:bg-accent/50", active && "bg-accent/60")}>
      <span className="min-w-0 flex-1">
        <span className={cn("flex items-center gap-1.5 text-[15px] leading-snug", dim ? "text-foreground/80" : "font-medium")}>
          {r.id === ctx.chief ? <Star className="size-3.5 shrink-0 fill-current text-amber-500" aria-label="the chief" /> : null}
          {r.job ? <Repeat className="size-3.5 shrink-0 text-muted-foreground" aria-label="job run" /> : null}
          <span className="truncate">{t && !r.job ? t.displayTitle : r.title}</span>
        </span>
        {r.about ? <span className="line-clamp-1 text-[13px] leading-snug text-muted-foreground">{r.about.kind === "you" ? `“${r.about.text}”` : r.about.text}</span> : null}
        {r.parent ? (
          <span className="mt-0.5 flex max-w-full items-center gap-1 text-[11px] text-muted-foreground">
            <CornerLeftUp className="size-3 shrink-0" aria-label="under" /> <span className="truncate">{r.parent.title}</span>
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-xs tabular-nums text-muted-foreground">
        <State t={t} waiting={wait} />
        {short(r.at, ctx.now)}
      </span>
    </button>
  );
}

/** Works, asks the user, failed, waits: one sign; nothing when it is quiet. */
function State({ t, waiting }: { t: Thread | undefined; waiting: string | null | undefined }) {
  if (!t) return null;
  if (t.hasPendingInteraction) return <CircleHelp className="size-4 text-amber-600 dark:text-amber-400" aria-label="asks you something" />;
  if (isRunning(t)) return <Loader2 className="size-3.5 animate-spin text-blue-600 dark:text-blue-400" aria-label="working" />;
  if (isFailed(t) || t.queuedWork === "failed") return <AlertTriangle className="size-4 text-destructive" aria-label="failed" />;
  if (waiting) return <WaitSign what={waiting} />;
  return null;
}

/** Titles, the user's words and results at once; bb's own search through all messages comes in below. */
function Results({ q, ctx }: { q: string; ctx: Ctx }) {
  const rpc = useDeskRpc();
  const [quick, setQuick] = useState<Row[] | null>(null);
  const [deep, setDeep] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deepError, setDeepError] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    const ask = (d: boolean, ok: (r: Row[]) => void, no: (m: string | null) => void) =>
      withTimeout(rpc.call("chatSearch", { q: q.slice(0, 200), deep: d }) as Promise<{ rows: Row[] }>, 35_000, "searching")
        .then((r) => on && (ok(r.rows), no(null)))
        .catch((e) => on && no(errText(e)));
    const a = window.setTimeout(() => void ask(false, setQuick, setError), 150);
    const b = window.setTimeout(() => (setDeep(null), setDeepError(null), void ask(true, setDeep, setDeepError)), 600);
    return () => {
      on = false;
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [q, rpc]);
  const rest = (deep ?? []).filter((r) => !quick?.some((x) => x.id === r.id));
  return (
    <div>
      {error ? <ErrorLine className="mx-3 mb-2">The search failed: {error}</ErrorLine> : null}
      {quick?.map((r) => <ChatRow key={r.id} r={r} ctx={ctx} dim={r.archived} />)}
      {rest.length ? <Divider>In messages</Divider> : null}
      {rest.map((r) => (
        <ChatRow key={r.id} r={r} ctx={ctx} dim={r.archived} />
      ))}
      {deepError ? <ErrorLine className="mx-3 my-2">Messages couldn't be searched: {deepError}</ErrorLine> : null}
      {!deep && !deepError ? <Loader2 className="mx-auto my-4 size-4 animate-spin text-muted-foreground" aria-label="Searching messages" /> : null}
      {quick && !quick.length && deep && !rest.length ? <div className="px-4 py-6 text-sm text-muted-foreground">Nothing found.</div> : null}
    </div>
  );
}
