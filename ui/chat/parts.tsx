// The parts of the Chat tab around the list (ChatList.tsx): the regular jobs' runs, and archiving a chat.
import { useSdk } from "@get-bb/plugin-sdk/app";
import { AlertTriangle, CalendarClock, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { cn, ErrorLine, when } from "../bits.js";
import { errText, useLive, useNav, withTimeout } from "../data.js";
import type { JobRun } from "../../src/chats";
import { isFailed, isRunning, since, type Thread } from "./tree.js";

export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(t);
  }, [everyMs]);
  return now;
}

/**
 * Archiving a chat, asked first (from the chat screen's ⋯ menu): archives with bb, shows a failure in place with a
 * retry. Tasks and cards are not touched; bb archives the chats under it too.
 */
export function ArchiveChat({ t, below: n, responsible, onDone, onCancel }: { t: Thread; below: number; responsible: boolean; onDone: () => void; onCancel: () => void }) {
  const sdk = useSdk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await withTimeout(sdk.threads.archive({ threadId: t.id }), 20_000, "archiving the chat");
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-3 mb-2 rounded-xl border bg-card p-3 text-sm" role="group" aria-label="Archive this chat?">
      <div className="font-medium">Archive “{t.displayTitle}”?</div>
      <div className="mt-1 text-muted-foreground">
        It leaves the list of chats{n ? `, with the ${n} chat${n === 1 ? "" : "s"} under it` : ""}. Its tasks and cards stay.
        {responsible ? " The tasks it is responsible for go to the chief." : ""} The search still finds it, and it can be reopened.
      </div>
      {error ? <ErrorLine className="mt-2">Couldn't archive it: {error}</ErrorLine> : null}
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={busy} onClick={go} className="min-h-10 rounded-full bg-foreground px-4 font-medium text-background disabled:opacity-60">
          {busy ? "Archiving…" : error ? "Try again" : "Archive"}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className="min-h-10 rounded-full border px-4 hover:bg-accent disabled:opacity-60">
          Cancel
        </button>
      </div>
    </div>
  );
}

type Run = { id: string; at: number; running: Thread | null; failed: boolean };
type Job = { key: string; name: string; runs: Run[]; today: number; failedToday: number };

/** Desk's index has every run of the last days (they are archived soon after they finish); bb's live list knows what
 *  runs or failed right now. */
function group(runs: readonly JobRun[], live: ReadonlyMap<string, Thread>): Job[] {
  const start = new Date().setHours(0, 0, 0, 0);
  const jobs = new Map<string, Job>();
  for (const r of runs) {
    const t = live.get(r.id);
    const j = jobs.get(r.job) ?? { key: r.job, name: r.name ?? "Job", runs: [], today: 0, failedToday: 0 };
    const run = { id: r.id, at: r.at, running: t && isRunning(t) ? t : null, failed: t ? isFailed(t) : r.failed === 1 };
    j.runs.push(run);
    if (r.at >= start) {
      j.today++;
      if (run.failed) j.failedToday++;
    }
    jobs.set(r.job, j);
  }
  return [...jobs.values()].sort((a, b) => b.failedToday - a.failedToday || b.runs[0]!.at - a.runs[0]!.at);
}

/** The regular jobs, one row each: how often today, when last, failed runs in red. Tapping one shows its runs. */
export function Jobs({ live, current, now, onOpen }: { live: ReadonlyMap<string, Thread>; current: string | null; now: number; onOpen: (id: string) => void }) {
  const nav = useNav();
  const [job, setJob] = useState<string | null>(null);
  const read = useLive((r) => r.call("jobRuns", null) as Promise<JobRun[]>, []);
  const jobs = read.data ? group(read.data, live) : null;
  return (
    <div>
      {read.error ? <ErrorLine className="mx-3 my-2">The runs couldn't be read: {read.error}</ErrorLine> : null}
      {!jobs && !read.error ? <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" aria-label="Loading" /> : null}
      {jobs && !jobs.length ? <div className="px-4 py-6 text-sm text-muted-foreground">No runs in the last 7 days.</div> : null}
      {jobs?.map((j) => (
        <div key={j.key}>
          <button type="button" onClick={() => setJob(job === j.key ? null : j.key)} aria-expanded={job === j.key} className="flex min-h-12 w-full items-center gap-2 px-4 text-left hover:bg-accent/50">
            <span className="min-w-0 flex-1 truncate text-[15px]">{j.name}</span>
            {j.runs.some((r) => r.running) ? <Loader2 className="size-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" aria-label="working" /> : null}
            {j.failedToday ? (
              <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-destructive" aria-label={`${j.failedToday} failed today`}>
                <AlertTriangle className="size-3.5" /> {j.failedToday}
              </span>
            ) : null}
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {j.today ? `${j.today}× · ` : ""}
              {short(j.runs[0]!.at, now)}
            </span>
            {job === j.key ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
          </button>
          {job === j.key ? <Runs runs={j.runs} current={current} now={now} onOpen={onOpen} /> : null}
        </div>
      ))}
      <button type="button" onClick={() => nav.openJobs()} className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm text-muted-foreground hover:bg-accent/50">
        <CalendarClock className="size-4" /> <span className="flex-1">Schedules</span>
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

function Runs({ runs, current, now, onOpen }: { runs: Run[]; current: string | null; now: number; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? runs : runs.slice(0, 12);
  return (
    <div className="pb-1">
      {shown.map((r) => (
        <button key={r.id} type="button" onClick={() => onOpen(r.id)} className={cn("flex min-h-10 w-full items-center gap-2 pl-8 pr-4 text-left text-sm hover:bg-accent/50", current === r.id && "bg-accent/60")}>
          <span className="min-w-0 flex-1 truncate">{when(r.at)}</span>
          {r.running ? (
            <>
              <span className="text-xs text-muted-foreground">{since(r.running.experimental_statusChangedAt || r.running.updatedAt, now)}</span>
              <Loader2 className="size-3.5 animate-spin text-blue-600 dark:text-blue-400" aria-label="working" />
            </>
          ) : r.failed ? (
            <AlertTriangle className="size-3.5 text-destructive" aria-label="failed" />
          ) : null}
        </button>
      ))}
      {runs.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className="min-h-10 w-full pl-8 text-left text-sm text-muted-foreground">
          +{runs.length - shown.length}
        </button>
      ) : null}
    </div>
  );
}
/** "now", "5m", "3h", "2d", then the date. */
export function short(ms: number, now = Date.now()): string {
  const m = Math.floor((now - ms) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}h`;
  if (m < 7 * 24 * 60) return `${Math.floor(m / 1440)}d`;
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
