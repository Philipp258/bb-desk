// The Tasks tab: the list (topics, tasks, filters All open / Mine / Agents / Jobs), and screens opened over it
// (a task, a new task, the closed tasks). The list stays mounted underneath, so Back returns to it exactly where
// the user was (same filter, folds and scroll). Each screen is an address (ui/route.ts), so the phone's back walks them.
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useRef } from "react";
import type { JobsView, TasksView } from "../../src/views";
import { cn, ErrorLine, PageTitle, when } from "../bits.js";
import { useLive, useNav } from "../data.js";
import { loc, type Loc } from "../route.js";
import { JobsList } from "../tasks/Jobs.js";
import { DoneList, FilterPills, TaskList, useFolded, type Filter } from "../tasks/List.js";
import { NewTask } from "../tasks/NewTask.js";
import { TaskScreen } from "../tasks/TaskScreen.js";
import { jobFailed, useChats } from "../tasks/util.js";

type Screen = { kind: "task"; id: string } | { kind: "new"; parentId?: string } | { kind: "done" };
const FILTERS: Filter[] = ["open", "mine", "agents", "jobs"];

/** The screen in the address (ui/route.ts): tasks, tasks/<taskId>, tasks/new[/<parentId>], tasks/done. */
function screenOf(rest: string[]): Screen | undefined {
  if (!rest[0]) return undefined;
  if (rest[0] === "done") return { kind: "done" };
  if (rest[0] === "new") return { kind: "new", parentId: rest[1] };
  return { kind: "task", id: rest[0] };
}
function restOf(s: Screen): string[] {
  if (s.kind === "done") return ["done"];
  if (s.kind === "new") return s.parentId ? ["new", s.parentId] : ["new"];
  return [s.id];
}

export function Tasks() {
  const nav = useNav();
  const tasks = useLive((rpc) => rpc.call("tasks", null) as Promise<TasksView>, [], 60_000);
  const jobs = useLive((rpc) => rpc.call("jobs", null) as Promise<JobsView>, [], 120_000);
  const chats = useChats();
  const { folded, toggle } = useFolded();
  const here = nav.locOf("tasks");
  const top = screenOf(here.rest);
  // The list's filter is in the list's address (?f=); while a screen is open over the list, the list keeps the last one.
  const lastFilter = useRef<Filter>("open");
  if (!top) lastFilter.current = FILTERS.includes(here.params.f as Filter) ? (here.params.f as Filter) : "open";
  const filter = lastFilter.current;
  const listLoc = loc("tasks", [], filter === "open" ? {} : { f: filter });
  // A filter isn't a screen: changing it replaces the address, so back doesn't step through filters.
  const setFilter = (f: Filter) => nav.go(loc("tasks", [], f === "open" ? {} : { f }), { replace: true });
  const push = (s: Screen) => nav.push(loc("tasks", restOf(s)));
  // A task already on the way back (a parent in the path) is gone back to, instead of piling up.
  const openTask = (id: string) => nav.goBackTo(loc("tasks", [id]));

  const view = tasks.data;
  const titleOf = (s: Screen | undefined) => {
    if (!s) return "Tasks";
    if (s.kind === "done") return "Closed tasks";
    if (s.kind === "new") return "New task";
    return view?.tasks.find((t) => t.id === s.id)?.title ?? "Back";
  };
  /** The screen above this one: a task's parent task (else the list), a new task's parent (else the list). */
  const above = (s: Screen): Loc => {
    const parentId = s.kind === "task" ? view?.tasks.find((t) => t.id === s.id)?.parentId : s.kind === "new" ? s.parentId : null;
    // Only a parent that exists: else up is the list.
    return parentId && view?.tasks.some((t) => t.id === parentId) ? loc("tasks", [parentId]) : listLoc;
  };
  // The on-screen ‹: back to the screen before it in this tab, else up to the screen above (never out of Desk).
  const backTo = top ? nav.backTarget(above(top)) : listLoc;
  const backLabel = titleOf(screenOf(backTo.rest));
  const back = () => top && nav.up(above(top));
  const parent = top?.kind === "new" && top.parentId ? view?.tasks.find((t) => t.id === top.parentId) : undefined;
  const open = view?.tasks.filter((t) => t.state === "open") ?? [];
  const counts = view ? { open: open.length, mine: open.filter((t) => t.owner === "you").length, agents: open.filter((t) => t.owner === "agent").length, jobs: jobs.data?.jobs.length } : {};
  const doneCount = view ? view.tasks.length - open.length : 0;
  const failedJobs = jobs.data?.jobs.filter(jobFailed).length ?? 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* the list, always mounted */}
      <div className={cn("min-h-0 flex-1 overflow-y-auto", top && "hidden")} aria-hidden={!!top}>
        <div className="mx-auto w-full max-w-2xl">
          <div className="flex items-center gap-2 px-3 pb-2 pt-3">
            <FilterPills filter={filter} setFilter={setFilter} counts={counts} />
            <button type="button" aria-label="New task" onClick={() => push({ kind: "new" })} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white">
              <Plus className="size-5" />
            </button>
          </div>
          {filter !== "jobs" && failedJobs ? (
            <button type="button" onClick={() => setFilter("jobs")} className="mx-3 mb-2 flex min-h-10 w-[calc(100%-1.5rem)] items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 text-left text-sm text-red-700 dark:text-red-300">
              <span className="flex-1">
                {failedJobs} job{failedJobs === 1 ? "" : "s"} failed on {failedJobs === 1 ? "its" : "their"} last run
              </span>
              <ChevronRight className="size-4" />
            </button>
          ) : null}
          {filter === "jobs" ? (
            <JobsList data={jobs.data} error={jobs.error} loading={!jobs.loadedAt} onRetry={() => void jobs.reload()} />
          ) : (
            <>
              {tasks.error ? (
                <ErrorLine closeKey={tasks.error} className="mx-3 mb-3">
                  <div>{view ? `Couldn't refresh the tasks (showing what was read ${tasks.loadedAt ? when(tasks.loadedAt) : "before"}): ${tasks.error}` : `Couldn't read the tasks: ${tasks.error}`}</div>
                  <button type="button" onClick={() => void tasks.reload()} className="mt-1 min-h-9 rounded-full border border-destructive/40 px-3 text-xs font-medium">
                    Try again
                  </button>
                </ErrorLine>
              ) : null}
              {chats.status === "error" ? <ErrorLine className="mx-3 mb-3">Couldn't read the chats from bb, so whether a chat is working, or was active after a task's line was written, isn't shown.</ErrorLine> : null}
              {!view && !tasks.error ? <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div> : null}
              {view ? <TaskList view={view} filter={filter} chats={chats.byId} onOpen={openTask} folded={folded} toggle={toggle} /> : null}
              {view ? (
                <button type="button" onClick={() => push({ kind: "done" })} className="mx-3 mb-6 mt-2 flex min-h-12 w-[calc(100%-1.5rem)] items-center gap-2 rounded-xl border bg-card px-4 text-left text-[15px]">
                  <span className="flex-1">Done</span>
                  <span className="text-sm text-muted-foreground">{doneCount}</span>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* a screen over the list */}
      {top ? (
        <div key={here.rest.join("/")} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-2xl">
            {top.kind === "task" ? (
              <TaskScreen id={top.id} backLabel={backLabel} onBack={back} onOpenTask={openTask} onNewInside={(p) => push({ kind: "new", parentId: p.id })} jobs={jobs.data} chats={chats.byId} />
            ) : top.kind === "new" ? (
              <>
                <BackBar label={backLabel} onBack={back} />
                <PageTitle>{top.parentId ? "New task inside" : "New task"}</PageTitle>
                {top.parentId && !parent ? (
                  view ? (
                    <ErrorLine className="mx-3">The task to put it in isn't among the tasks any more.</ErrorLine>
                  ) : (
                    <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>
                  )
                ) : (
                  <NewTask
                    key={top.parentId ?? ""}
                    view={view}
                    parent={parent}
                    onCancel={back}
                    onCreated={(t) => {
                      void tasks.reload();
                      // The new task takes the place of the form: back from it goes where back from the form went.
                      nav.go(loc("tasks", [t.id]), { replace: true });
                    }}
                  />
                )}
              </>
            ) : (
              <>
                <BackBar label={backLabel} onBack={back} />
                <PageTitle>Closed tasks</PageTitle>
                {view ? <DoneList view={view} chats={chats.byId} onOpen={openTask} /> : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function BackBar({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <div className="sticky top-0 z-20 flex h-12 items-center border-b border-border/60 bg-background/95 px-1 backdrop-blur">
      <button type="button" onClick={onBack} className="flex h-11 min-w-0 items-center gap-0.5 rounded-full pl-1 pr-3 text-[15px] text-blue-600 hover:bg-accent dark:text-blue-400">
        <ChevronLeft className="size-5 shrink-0" />
        <span className="truncate">{label}</span>
      </button>
    </div>
  );
}
