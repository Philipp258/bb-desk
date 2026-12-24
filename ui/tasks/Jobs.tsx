// Jobs: every regular job (bb automation) with its schedule in words, next run, and how the last run went.
// A failed last run shows in red with the reason and the run's chat; each job names its task.
import { ArrowRight, Check, ChevronRight, Repeat } from "lucide-react";
import type { JobView, JobsView } from "../../src/views";
import { ago, cn, ErrorLine, when } from "../bits.js";
import { useNav } from "../data.js";
import { cronWords, jobFailed, lastRunFailed as failed } from "./util.js";

/** A schedule cronWords has no words for: its next run says more than "5,25,45 0-8 22 12 *". */
const isCron = (s: string) => /^\S+ \S+ \S+ \S+ \S+$/.test(s) && /^[\d*,/-]+ [\d*,/-]+ /.test(s);

function statusWord(j: JobView): { text: string; cls: string } {
  const s = j.lastStatus;
  // A paused job whose last run failed is still a failure: red like the others, and said to be paused.
  if (s && failed(s)) return { text: j.enabled ? "failed" : "failed · paused", cls: "font-semibold text-red-600 dark:text-red-400" };
  if (!j.enabled) return { text: "paused", cls: "text-muted-foreground" };
  if (!s) return { text: "not run yet", cls: "text-muted-foreground" };
  if (/success|succeed|ok|complete|done/i.test(s)) return { text: "ok", cls: "text-emerald-700 dark:text-emerald-400" };
  if (/run|start|active|queue|pending/i.test(s)) return { text: "running", cls: "text-blue-600 dark:text-blue-400" };
  return { text: s, cls: "text-muted-foreground" };
}

/** The failure in the user's words: what went wrong, without bb's wrapping ("Script exited with code 3: …"). */
function plainFailure(err: string | null): string {
  if (!err) return "The last run failed; bb gave no reason.";
  const e = err.trim();
  if (/authenticat|log ?in|sign in|token/i.test(e) && /fail|expired|limit|invalid/i.test(e)) return "The last run failed: the agent couldn't sign in (its login has run out).";
  if (/timed? ?out|timeout/i.test(e)) return "The last run failed: it took too long and was stopped.";
  const m = /^script exited with code \d+:?\s*([\s\S]*)$/i.exec(e);
  const own = m ? m[1]!.trim() : null;
  if (m) return own ? `The last run failed: ${firstLine(own)}` : "The last run failed without saying why.";
  return `The last run failed: ${firstLine(e)}`;
}
const firstLine = (s: string) => {
  const l = s.split("\n")[0]!.trim();
  return l.length > 160 ? `${l.slice(0, 157)}…` : l;
};

export function JobRow({ j, showTask = true }: { j: JobView; showTask?: boolean }) {
  const nav = useNav();
  const st = statusWord(j);
  const bad = jobFailed(j);
  const schedule = j.trigger === "cron" || j.cron ? cronWords(j.cron, j.timezone) : j.trigger;
  return (
    <li className={cn("px-4 py-2", bad && "bg-red-500/[0.07]")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium leading-snug">{j.shortName || j.name}</div>
          <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <Repeat className="size-3.5 shrink-0" />
            {schedule === "once" && j.nextRunAt ? `once, ${when(j.nextRunAt)}` : isCron(schedule) ? null : schedule}
            {schedule !== "once" && j.nextRunAt && j.enabled ? (
              <span className="flex items-center gap-1" aria-label={`next run ${when(j.nextRunAt)}`}>
                <ArrowRight className="size-3" /> {when(j.nextRunAt).replace(/^today /, "")}
              </span>
            ) : isCron(schedule) ? schedule : null}
          </div>
        </div>
        <span className={cn("mt-0.5 shrink-0 text-xs", st.cls)}>{st.text === "ok" ? <span className="flex items-center gap-1" aria-label="last run ok"><Check className="size-4" />{j.lastRunAt ? ago(j.lastRunAt) : ""}</span> : st.text}</span>
      </div>
      {bad ? (
        <div className="mt-2 text-sm text-red-700 dark:text-red-300">
          <div>{plainFailure(j.lastError)}</div>
          {j.lastError ? (
            <details className="mt-1 text-xs">
              <summary className="flex min-h-9 cursor-pointer items-center text-red-700/80 dark:text-red-300/80">What bb said</summary>
              <pre className="mt-1 max-h-48 select-all overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background/60 p-2 font-mono text-foreground/80">{j.lastError}</pre>
            </details>
          ) : null}
          {j.failures.length > 1 ? <div className="mt-1 text-xs opacity-80">{j.failures.length} failed runs noted, the last {when(j.failures[0]!.at)}</div> : null}
        </div>
      ) : null}
      {bad ? <div className="-mb-1 mt-0.5 flex flex-wrap gap-x-4">
        {bad && j.lastRunThreadId ? (
          <button type="button" onClick={() => nav.openChat(j.lastRunThreadId!)} className="flex min-h-10 items-center gap-1 text-sm font-medium text-red-700 underline-offset-2 hover:underline dark:text-red-300">
            Open the run <ChevronRight className="size-4" />
          </button>
        ) : null}
        {showTask && j.taskId ? (
          <button type="button" onClick={() => nav.openTask(j.taskId!)} className="flex min-h-10 min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <span className="truncate">task: {j.taskTitle ?? j.taskId}</span> <ChevronRight className="size-4 shrink-0" />
          </button>
        ) : null}
      </div> : null}
    </li>
  );
}

export function JobsList({ data, error, loading, onRetry }: { data?: JobsView; error: string | null; loading: boolean; onRetry: () => void }) {
  const jobs = data ? [...data.jobs].sort((a, b) => Number(jobFailed(b)) - Number(jobFailed(a)) || Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity)) : [];
  return (
    <div className="pb-4">
      {error || data?.error ? (
        <ErrorLine className="mx-3 mb-3">
          <div>{data?.error ?? `Couldn't read the jobs: ${error}`}</div>
          <button type="button" onClick={onRetry} className="mt-1 min-h-9 rounded-full border border-destructive/40 px-3 text-xs font-medium">
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {!data && loading && !error ? <div className="px-4 py-10 text-center text-sm text-muted-foreground">Reading the jobs from bb…</div> : null}
      {data && !jobs.length && !data.error ? <div className="px-4 py-10 text-center text-sm text-muted-foreground">No regular jobs in bb.</div> : null}
      {jobs.length ? (
        <ul className="mx-3 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
          {jobs.map((j) => (
            <JobRow key={j.id} j={j} />
          ))}
        </ul>
      ) : null}
      {data?.readAt ? <div className="px-4 pt-2 text-xs text-muted-foreground">Read from bb {when(data.readAt)}</div> : null}
    </div>
  );
}
