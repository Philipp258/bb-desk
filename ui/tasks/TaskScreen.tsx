// One task, laid out like a task app: title, one line (who has it, priority, dates), the notes
// (one Markdown text: what it is, Now / Next / Waiting for), subtasks, a field to its chat, and a folded Activity
// (cards for the user, results, chats, jobs, what happened). Signs instead of words (ui/signs.tsx); the circle before the
// title closes or reopens it; You / Agent is a switch that hands the task over and tells its chat. Every action: button off while it runs, failure in red.
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Markdown } from "../Md.js";
import { ArrowRight, ArrowUp, Bot, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight, Circle, CircleCheck, ExternalLink, FileText, Flag, Loader2, MessageCircle, Pencil, Plus, Repeat, User } from "lucide-react";
import { BackSign, DueSign, InboxSign, LaterSign, PrioFlag, WaitSign } from "../signs.js";
import { ToggleGroup, ToggleGroupItem } from "../bb/toggle-group.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EventView, JobsView, TaskDetail, TaskSummary } from "../../src/views";
import { actorLabel, ago, cn, dueInfo, ErrorLine, isLong, TITLE, TooLong, when } from "../bits.js";
import { MAX_CLOSE_NOTE, MAX_WRITTEN } from "../../src/limits.js";
import { untag } from "../../src/untag.js";
import { errText, TapError, tapCall, useDeskRpc, useLive, useNav, withTimeout } from "../data.js";
import { JobRow } from "./Jobs.js";
import { TaskRowButton } from "./List.js";
import { inputCls, PriorityPicker } from "./NewTask.js";
import { humanIds, isRunning, staleness } from "./util.js";
import { enterSends } from "../mouse.js";
import { dropDraft, dropSent, joined, markSent, readDraft, useDraft, useSent, writeDraft } from "../drafts.js";
import { SentBox } from "../SentBox.js";

type Chats = Map<string, PluginSidebarThread>;

function Section({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("mt-5", className)}>
      <div className="mb-1.5 flex items-baseline justify-between px-4">
        {title ? <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2> : null}
        {right}
      </div>
      {children}
    </section>
  );
}

/** Runs one action at a time: busy while it runs, its failure kept until the next try. */
function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ what: string; msg: string } | null>(null);
  const run = async <T,>(what: string, f: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(what);
    setError(null);
    try {
      return await withTimeout(f(), 20_000, what);
    } catch (e) {
      setError({ what, msg: errText(e) });
      return undefined;
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run, clear: () => setError(null) };
}

const label = (by: string | null, chief: string, chats: Chats) => {
  const a = actorLabel(by, chief);
  if (a.startsWith("thr_")) return chats.get(a)?.displayTitle ? `“${chats.get(a)!.displayTitle}”` : "a chat";
  return a;
};

export function TaskScreen({ id, backLabel, onBack, onOpenTask, onNewInside, jobs, chats }: { id: string; backLabel: string; onBack: () => void; onOpenTask: (id: string) => void; onNewInside: (parent: TaskSummary) => void; jobs?: JobsView; chats: Chats }) {
  const live = useLive((rpc) => rpc.call("task", { id }) as Promise<TaskDetail>, [id], 30_000);
  const t = live.data;
  return (
    <div className="pb-10">
      <div className="sticky top-0 z-20 flex h-12 items-center gap-1 border-b border-border/60 bg-background/95 px-1 backdrop-blur">
        <button type="button" onClick={onBack} className="flex h-11 min-w-0 items-center gap-0.5 rounded-full pl-1 pr-3 text-[15px] text-blue-600 hover:bg-accent dark:text-blue-400">
          <ChevronLeft className="size-5 shrink-0" />
          <span className="truncate">{backLabel}</span>
        </button>
      </div>
      {live.error ? (
        <ErrorLine closeKey={live.error} className="mx-3 mt-3">
          <div>{t ? `Couldn't refresh this task (showing what was read ${live.loadedAt ? when(live.loadedAt) : "before"}): ${live.error}` : /^No task \S+\.?$/.test(live.error) ? "This task doesn't exist in Desk (the address may be old or from elsewhere)." : `Couldn't read this task: ${live.error}`}</div>
          <button type="button" onClick={() => void live.reload()} className="mt-1 min-h-9 rounded-full border border-destructive/40 px-3 text-xs font-medium">
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {!t && !live.error ? <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div> : null}
      {t ? <Body t={t} chats={chats} jobs={jobs} onOpenTask={onOpenTask} onNewInside={onNewInside} reload={live.reload} /> : null}
    </div>
  );
}

function Body({ t, chats, jobs, onOpenTask, onNewInside, reload }: { t: TaskDetail; chats: Chats; jobs?: JobsView; onOpenTask: (id: string) => void; onNewInside: (parent: TaskSummary) => void; reload: () => Promise<void> }) {
  const rpc = useDeskRpc();
  const nav = useNav();
  const act = useAction();
  const open = t.state === "open";
  // Task lines are written by agents; an id in them (card_…, task_…, thr_…) shows as the name it stands for.
  const plain = (text: string) =>
    humanIds(untag(text), {
      chats,
      chief: nav.chief,
      cards: new Map(t.cards.map((c) => [c.id, c.title])),
      tasks: new Map([...t.path, ...t.children].map((x) => [x.id, x.title])),
      jobs: new Map((jobs?.jobs ?? []).map((j) => [j.id, j.shortName || j.name])),
    });
  const parents = t.path.filter((p) => p.id !== t.id);
  const s = staleness(t, chats, nav.chief);
  const resp = t.responsible ? chats.get(t.responsible) : undefined;
  const openCards = t.cards.filter((c) => c.state === "open" || c.state === "sending");
  const [prioOpen, setPrioOpen] = useState(false);
  const [datesOpen, setDatesOpen] = useState(() => !!(readDraft(`date:${t.id}:Due`) ?? readDraft(`date:${t.id}:Comes back`)));
  const [actOpen, setActOpen] = useState(false);
  const [closing, setClosing] = useState(() => t.state === "open" && !!readDraft(`close:${t.id}`));
  const due = t.due ? dueInfo(t.due) : null;
  const hand = useHandOver(t, reload);
  const update = (what: string, f: Parameters<typeof rpc.call<"taskUpdate">>[1]) => act.run(what, async () => { await rpc.call("taskUpdate", f); await reload(); return true; });

  return (
    <>
      {/* path and title */}
      <div className="px-4 pt-3">
        {t.topic || parents.length ? (
          <nav className="mb-1 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground" aria-label="Inside">
            {t.topic ? <span>{t.topic}</span> : null}
            {parents.map((p) => (
              <span key={p.id} className="flex items-center gap-x-1">
                <ChevronRight className="size-3.5" />
                <button type="button" onClick={() => onOpenTask(p.id)} className="min-h-8 text-blue-600 hover:underline dark:text-blue-400">
                  {p.title}
                </button>
              </span>
            ))}
          </nav>
        ) : null}
        <div className="flex items-start gap-2.5">
          <button type="button" aria-label={open ? "Mark as done" : "Done"} onClick={() => setClosing(!closing)} className={cn("-m-2 p-2", !open && "text-emerald-600")}>
            {open ? <Circle className="size-6 text-muted-foreground" /> : <CircleCheck className="size-6" />}
          </button>
          <h1 className={cn(TITLE, "text-[20px]", !open && "text-muted-foreground")}>{t.title}</h1>
        </div>
        {!open ? (
          <div className="mt-2 rounded-lg bg-muted px-3 py-2 text-sm">
            Closed {t.closedAt ? when(t.closedAt) : ""}
            {t.closedBy ? ` by ${label(t.closedBy, nav.chief, chats)}` : ""}
            {t.closeNote ? `: ${t.closeNote}` : ""}
          </div>
        ) : null}
        {/* one line under the title, like a task app: who has it, priority, dates (each changed in place) */}
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm">
          <OwnerSwitch t={t} disabled={!open} hand={hand} />
          <button type="button" aria-label={`Priority: ${t.priority}`} disabled={!!act.busy} onClick={() => setPrioOpen(!prioOpen)} aria-expanded={prioOpen} className="inline-flex h-9 items-center gap-1.5 rounded-full border px-3">
            {t.priority === "later" ? <Flag className="size-4 text-muted-foreground/60" /> : <PrioFlag p={t.priority} />} {t.priority}
          </button>
          <button type="button" aria-label="Dates" onClick={() => setDatesOpen(!datesOpen)} aria-expanded={datesOpen} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full border px-3", due?.passed && "text-red-600 dark:text-red-400")}>
            {due || t.backOn ? <>{due ? <DueSign due={t.due!} /> : null}{t.backOn ? <BackSign on={t.backOn} /> : null}</> : <CalendarPlus className="size-4 text-muted-foreground" />}
          </button>
        </div>
        <HandLine hand={hand} chats={chats} />
        {closing ? <CloseReopen t={t} openCards={openCards.length} reload={reload} onDone={() => setClosing(false)} /> : null}
        {prioOpen ? (
          <div className="mb-1 flex items-center gap-2">
            <PriorityPicker
              value={t.priority}
              disabled={!!act.busy}
              onChange={(p) =>
                void update("changing the priority", { id: t.id, priority: p }).then((ok) => ok && setPrioOpen(false))
              }
            />
            <button type="button" onClick={() => setPrioOpen(false)} className="h-10 px-2 text-sm text-muted-foreground">
              Cancel
            </button>
          </div>
        ) : null}
        {datesOpen ? (
          <div className="mt-1 divide-y divide-border/60 rounded-xl border bg-card">
            <DateRow id={t.id} label="Due" value={t.due} withTime disabled={!!act.busy || !open} busy={act.busy === "changing the due date"} onSave={(v) => update("changing the due date", { id: t.id, due: v })} />
            <DateRow id={t.id} label="Comes back" hint="a card on that day" value={t.backOn} disabled={!!act.busy || !open} busy={act.busy === "changing the comes-back date"} onSave={(v) => update("changing the comes-back date", { id: t.id, backOn: v })} />
          </div>
        ) : null}
        {act.error ? (
          <ErrorLine className="mt-2">
            {act.error.what[0]!.toUpperCase() + act.error.what.slice(1)} failed: {act.error.msg}
          </ErrorLine>
        ) : null}
      </div>

      {/* the notes: one text */}
      <Notes t={t} plain={plain} chats={chats} open={open} reload={reload} running={s.running} old={s.old} />

      {/* subtasks */}
      {t.children.length || open ? (
        <Section title="">
          {t.children.length ? (
            <ul className="mx-3 mb-1 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
              {[...t.children]
                .sort((a, b) => Number(a.state === "done") - Number(b.state === "done"))
                .map((c) => (
                  <li key={c.id}>
                    <TaskRowButton t={c} chats={chats} onOpen={onOpenTask} />
                  </li>
                ))}
            </ul>
          ) : null}
          {open ? (
            <button type="button" onClick={() => onNewInside(t)} className="mx-3 flex min-h-10 items-center gap-1.5 text-sm text-blue-600 dark:text-blue-400">
              <Plus className="size-4" /> Subtask
            </button>
          ) : null}
        </Section>
      ) : null}

      {/* its chat */}
      <div className="mt-5">
        <Tell t={t} chats={chats} resp={resp} running={open && s.running} reload={reload} open={open} />
      </div>

      {/* activity: cards, results, chats, jobs, what happened; folded */}
      <section className="mt-5">
        <button type="button" onClick={() => setActOpen(!actOpen)} aria-expanded={actOpen} className="flex min-h-11 w-full items-center gap-1.5 px-4 text-left text-sm font-semibold text-muted-foreground hover:text-foreground">
          <ChevronRight className={cn("size-4 transition-transform", actOpen && "rotate-90")} />
          Activity
          <span className="flex items-center gap-3 pl-1 font-normal">
            {t.openCards ? <InboxSign n={t.openCards} /> : null}
            {openCards.length > t.openCards ? <span className="flex items-center gap-1" aria-label={`${openCards.length - t.openCards} for later`}><LaterSign /> {openCards.length - t.openCards}</span> : null}
            {t.results.length ? <span className="flex items-center gap-1" aria-label="results"><FileText className="size-3.5" /> {t.results.length}</span> : null}
            {t.chats.length ? <span className="flex items-center gap-1" aria-label="chats"><MessageCircle className="size-3.5" /> {t.chats.length}</span> : null}
            {t.jobs.length ? <span className="flex items-center gap-1" aria-label="jobs"><Repeat className="size-3.5" /> {t.jobs.length}</span> : null}
          </span>
        </button>
        {actOpen ? (
          <div className="-mt-3">
      {/* cards */}
      {openCards.length ? (
        <Section title="Cards for you">
          <ul className="mx-3 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
            {openCards.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => nav.openCard(c.id)} className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left hover:bg-accent/60">
                  <span className="min-w-0 flex-1 text-[15px]">{c.title}</span>
                  {c.forLater ? <LaterSign /> : null}
                  {c.answerReady ? <span className="shrink-0 text-xs font-medium text-blue-600 dark:text-blue-400">answer ready</span> : null}
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(c.arrivedAt ?? c.createdAt)}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {/* results */}
      {t.results.length ? (
        <Section title="Results">
          <ul className="mx-3 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
            {t.results.map((r) => (
              <li key={r.id} className="px-3 py-2.5">
                {r.url && /^https?:\/\//.test(r.url) ? (
                  <a href={r.url} target="_blank" rel="noreferrer" className="flex min-h-8 items-start gap-1.5 text-[15px] text-blue-600 hover:underline dark:text-blue-400">
                    <span className="min-w-0 flex-1">{r.text}</span>
                    <ExternalLink className="mt-1 size-3.5 shrink-0" />
                  </a>
                ) : (
                  <div className="text-[15px]">{r.text}</div>
                )}
                {r.url && !/^https?:\/\//.test(r.url) ? <a href={`file://${r.url.replace(/^file:\/\//, "")}`} className="mt-0.5 block break-all text-[13px] text-blue-600 hover:underline dark:text-blue-400">{r.url.split("/").pop()}</a> : null}
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {when(r.at)}
                  {r.by ? ` · ${label(r.by, nav.chief, chats)}` : ""}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {/* chats */}
      <Section title="Chats">
        <ChatList t={t} chats={chats} />
      </Section>

      {/* jobs */}
      {t.jobs.length ? (
        <Section title="Jobs">
          <ul className="mx-3 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
            {t.jobs.map((jid) => {
              const j = jobs?.jobs.find((x) => x.id === jid);
              return j ? (
                <JobRow key={jid} j={j} showTask={false} />
              ) : (
                <li key={jid} className="px-4 py-3 text-sm text-muted-foreground">
                  {jid}: {jobs ? (jobs.error ? "couldn't be read from bb (see Jobs)" : "not found among bb's jobs") : "reading…"}
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      {/* log */}
      <Section title="What happened">
        <Log t={t} chats={chats} jobs={jobs} />
      </Section>

          </div>
        ) : null}
      </section>

    </>
  );
}

type Hand = { to: "you" | "agent" | null; line: string | null; error: string | null; done: { owner: "you" | "agent"; chat: string; delivery: string; noChat: boolean } | null; go: (o: "you" | "agent") => void };
/**
 * The You / Agent switch: a tap hands the task over and tells its chat. The switch moves only when the server says it
 * changed hands (after bb took the message), so it always shows who really has it; until then the tapped side turns.
 */
function useHandOver(t: TaskDetail, reload: () => Promise<void>): Hand {
  const rpc = useDeskRpc();
  const [to, setTo] = useState<Hand["to"]>(null);
  const [line, setLine] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Hand["done"]>(null);
  const running = useRef(false); // a second tap before the screen has redrawn
  const go = async (owner: "you" | "agent") => {
    if (running.current || owner === t.owner) return;
    running.current = true;
    setTo(owner);
    setError(null);
    setDone(null);
    try {
      const r = await tapCall<{ owner: "you" | "agent"; to: string | null; delivery: string; noChat: boolean }>(rpc, (requestId) => rpc.call("taskHandOver", { id: t.id, owner, requestId }), { ms: 40_000, what: "handing it over", status: setLine });
      if (r.to) setDone({ owner: r.owner, chat: r.to, delivery: r.delivery, noChat: r.noChat });
    } catch (e) {
      setError(errText(e));
    } finally {
      await reload().catch(() => {});
      setTo(null);
      running.current = false;
    }
  };
  return { to, line, error, done, go: (o) => void go(o) };
}

function OwnerSwitch({ t, disabled, hand }: { t: TaskDetail; disabled: boolean; hand: Hand }) {
  return (
    <ToggleGroup type="single" value={t.owner} onValueChange={(v) => v && hand.go(v as "you" | "agent")} disabled={disabled || !!hand.to} aria-label="Who has it" aria-busy={!!hand.to} className="h-9 gap-0 rounded-full border bg-card p-0.5">
      {(["you", "agent"] as const).map((o) => {
        const on = t.owner === o;
        return (
          <ToggleGroupItem key={o} value={o} className={cn("h-full gap-1.5 rounded-full px-3 disabled:opacity-100", !on && "text-muted-foreground hover:bg-transparent", on && (o === "you" ? "data-[state=on]:bg-blue-600 data-[state=on]:text-white" : "data-[state=on]:bg-foreground/10"))}>
            {hand.to === o ? <Loader2 className="size-4 animate-spin text-blue-600 dark:text-blue-400" aria-label="handing over" /> : o === "you" ? <User className="size-4" /> : <Bot className="size-4" />}
            {o === "you" ? "You" : "Agent"}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

/** What became of the hand-over, in one line: which chat knows, or what went wrong and who has it. */
function HandLine({ hand, chats }: { hand: Hand; chats: Chats }) {
  const nav = useNav();
  if (hand.error) return <ErrorLine className="mt-2">Not handed over: {hand.error}</ErrorLine>;
  if (hand.line) return <div role="status" className="mt-2 text-xs text-muted-foreground">{hand.line}</div>;
  const d = hand.done;
  if (!d) return null;
  const name = d.chat === nav.chief ? "The chief" : chats.get(d.chat)?.displayTitle ? `“${chats.get(d.chat)!.displayTitle}”` : "Its chat";
  return (
    <button type="button" role="status" onClick={() => nav.openChat(d.chat)} className="mt-1 flex min-h-9 w-full items-center gap-1.5 text-left text-sm text-muted-foreground">
      <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
      <span className="min-w-0">
        {name} {d.delivery === "queued" ? "is busy and gets told after its current turn" : "knows"}
        {d.noChat && d.chat === nav.chief ? " (the task has no chat of its own)" : ""}
      </span>
      <ChevronRight className="size-4 shrink-0" />
    </button>
  );
}

/** The task's notes, like a task app's description: one Markdown text (what it is, then Now / Next / Waiting for
 * lines), Edit in place. Agents write the same text (bb desk task set --notes). */
function Notes({ t, plain, chats, open, reload, running, old }: { t: TaskDetail; plain: (s: string) => string; chats: Chats; open: boolean; reload: () => Promise<void>; running: boolean; old: boolean }) {
  const rpc = useDeskRpc();
  const act = useAction();
  // Kept while the user edits (ui/drafts.ts), with the notes as they were when the user began: changed by its chat since, it says so.
  const [draft, setDraft] = useDraft<{ text: string; base: string }>(`notes:${t.id}`);
  /** The notes as they were when the user opened the field and hadn't typed yet. */
  const [opened, setOpened] = useState<string | null>(null);
  const edit = !open ? null : draft ? draft.text : opened;
  const setEdit = (text: string | null) => {
    const base = draft?.base ?? opened ?? t.notes;
    setOpened(text === null ? null : base);
    setDraft(text === null || text === base ? undefined : { text, base });
  };
  // Saved after all (the page closed before Desk's reply): nothing left to edit.
  useEffect(() => {
    if (draft && draft.text.trim() === t.notes.trim()) setDraft(undefined);
  }, [t.notes]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () =>
    !isLong(edit ?? "", MAX_WRITTEN) &&
    void act.run("saving the notes", async () => {
      await rpc.call("taskUpdate", { id: t.id, notes: edit ?? "" });
      await reload();
      setEdit(null);
    });
  return (
    <div className="mx-3 mt-4">
      {edit !== null ? (
        <>
          <textarea value={edit} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }} onChange={(e) => setEdit(e.target.value)} rows={Math.min(14, Math.max(5, edit.split("\n").length + 1))} className={cn(inputCls, "block py-2 font-mono text-[14px]")} disabled={!!act.busy} aria-label="The task's notes" />
          {draft && draft.base !== t.notes && !act.busy ? <div role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-300">These notes were changed since you began editing. Save puts yours in their place, Cancel shows the new ones.</div> : null}
          <TooLong text={edit} max={MAX_WRITTEN} className="mt-2" />
          <div className="mt-1 text-xs text-muted-foreground">Markdown. Lines starting with Now:, Next: and Waiting for: are where it stands, the next step and what it waits for.</div>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={save} disabled={!!act.busy || isLong(edit, MAX_WRITTEN)} className="h-10 rounded-full bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
              {act.busy ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setEdit(null)} disabled={!!act.busy} className="h-10 rounded-full border px-4 text-sm">
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="rounded-xl border bg-card px-3 py-3">
          {t.description ? <Description text={plain(t.description)} /> : null}
          {t.stands ? <Markdown content={plain(t.stands)} className="text-[15px] leading-relaxed" /> : null}
          {t.next ? <Line icon={<ArrowRight className="size-4" />} label="next">{plain(t.next)}</Line> : null}
          {t.waiting ? <Line icon={<WaitSign />} label="waiting for">{plain(t.waiting)}</Line> : null}
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            {t.standsAt ? <span>{when(t.standsAt).replace("today ", "")}</span> : null}
            <span className="ml-auto flex items-center gap-1">
              {open && t.stands && old ? (
                <button type="button" disabled={!!act.busy} onClick={() => void act.run("confirming", async () => { await rpc.call("taskConfirm", { id: t.id }); await reload(); })} className="h-9 rounded-full border px-3 text-sm hover:bg-accent disabled:opacity-60">
                  {act.busy === "confirming" ? "Saving…" : "Still right"}
                </button>
              ) : null}
              {open ? (
                <button type="button" aria-label="Edit" onClick={() => setEdit(t.notes)} className="-mb-1 -mr-1 flex size-10 items-center justify-center rounded-full hover:bg-accent">
                  <Pencil className="size-4" />
                </button>
              ) : null}
            </span>
          </div>
        </div>
      )}
      {act.error ? <ErrorLine className="mt-2">{act.error.what[0]!.toUpperCase() + act.error.what.slice(1)} failed: {act.error.msg}</ErrorLine> : null}
    </div>
  );
}

const Line = ({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) => (
  <div className="mt-2 flex gap-2 text-[15px] leading-relaxed" aria-label={label}>
    <span className="mt-1.5 shrink-0 text-muted-foreground">{icon}</span>
    <span className="min-w-0">{children}</span>
  </div>
);

function Description({ text }: { text: string }) {
  const [more, setMore] = useState(false);
  const long = text.length > 90;
  return (
    <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="mb-1.5 flex w-full items-start gap-1 text-left text-sm text-muted-foreground">
      <span className={cn("min-w-0 flex-1", !more && "line-clamp-1")}>{text}</span>
      {long ? <ChevronDown className={cn("mt-0.5 size-4 shrink-0", more && "rotate-180")} /> : null}
    </button>
  );
}

function DateRow({ id, label, hint, value, withTime, disabled, busy, onSave }: { id: string; label: string; hint?: string; value: string | null; withTime?: boolean; disabled: boolean; busy: boolean; onSave: (v: string | null) => Promise<unknown> }) {
  const was = { day: value?.slice(0, 10) ?? "", time: value && value.length > 10 ? value.slice(11, 16) : "" };
  const [draft, setDraft] = useDraft<{ day: string; time: string }>(`date:${id}:${label}`);
  const [editing, setEditing] = useState(!!draft);
  const { day, time } = draft ?? was;
  const change = (f: { day?: string; time?: string }) => {
    const n = { day, time, ...f };
    setDraft(n.day === was.day && n.time === was.time ? undefined : n);
  };
  const start = () => setEditing(true);
  const d = value ? dueInfo(value) : null;
  if (!editing)
    return (
      <div className="flex min-h-12 items-center gap-2 px-3">
        <span className="w-24 shrink-0 text-sm text-muted-foreground">{label}</span>
        <span className={cn("min-w-0 flex-1 text-[15px]", d?.passed && label === "Due" && "font-medium text-red-600 dark:text-red-400")}>
          {value ? `${d!.label}${d!.label.match(/^\d/) ? "" : ` (${value.slice(0, 10)})`}` : <span className="text-muted-foreground">none</span>}
          {!value && hint ? <span className="ml-1 text-xs text-muted-foreground">· {hint}</span> : null}
        </span>
        <button type="button" onClick={start} disabled={disabled} className="h-10 shrink-0 rounded-full px-3 text-sm text-blue-600 hover:bg-accent disabled:opacity-50 dark:text-blue-400">
          {busy ? "Saving…" : "Change"}
        </button>
      </div>
    );
  const save = async (v: string | null) => {
    if (!(await onSave(v))) return; // it says why under the dates; what the user picked stays
    setDraft(undefined);
    setEditing(false);
  };
  return (
    <div className="space-y-2 px-3 py-3">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="flex gap-2">
        <input type="date" value={day} onChange={(e) => change({ day: e.target.value })} className={cn(inputCls, "h-11 flex-1")} aria-label={`${label} day`} />
        {withTime ? <input type="time" value={time} onChange={(e) => change({ time: e.target.value })} className={cn(inputCls, "h-11 w-28")} aria-label={`${label} time (optional)`} /> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !day} onClick={() => void save(withTime && time ? `${day} ${time}` : day)} className="h-10 rounded-full bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "Saving…" : "Save"}
        </button>
        {value ? (
          <button type="button" disabled={busy} onClick={() => void save(null)} className="h-10 rounded-full border border-border px-4 text-sm disabled:opacity-50">
            Remove date
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={() => { setDraft(undefined); setEditing(false); }} className="h-10 rounded-full px-3 text-sm text-muted-foreground disabled:opacity-50">
          Cancel
        </button>
      </div>
    </div>
  );
}

function chatState(c: PluginSidebarThread | undefined): { text: string; cls: string } {
  if (!c) return { text: "not found in bb", cls: "text-muted-foreground" };
  if (c.isArchived) return { text: "archived", cls: "text-muted-foreground" };
  if (c.hasPendingInteraction) return { text: "waiting for your answer", cls: "text-amber-700 dark:text-amber-300" };
  if (isRunning(c)) return { text: "▶ working", cls: "text-emerald-700 dark:text-emerald-400" };
  if (c.status === "error") return { text: "stopped with an error", cls: "text-red-600 dark:text-red-400" };
  return { text: c.experimental_statusChangedAt ? `last active ${when(c.experimental_statusChangedAt)}` : "quiet", cls: "text-muted-foreground" };
}

function ChatList({ t, chats }: { t: TaskDetail; chats: Chats }) {
  const nav = useNav();
  const list = [...t.chats];
  if (t.responsible && !list.some((c) => c.threadId === t.responsible)) list.push({ threadId: t.responsible, how: "responsible", addedAt: 0, responsible: true });
  list.sort((a, b) => Number(b.responsible) - Number(a.responsible) || b.addedAt - a.addedAt);
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 3);
  return (
    <>
      {!t.responsible ? <div className="mx-4 mb-2 text-sm text-muted-foreground">No chat is responsible; the chief answers for it.</div> : null}
      {list.length ? (
        <ul className="mx-3 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
          {shown.map((c) => {
            const th = chats.get(c.threadId);
            // The chief works on anything, so the user's row here doesn't say "working" about this task.
            const st = c.threadId === nav.chief && isRunning(th) ? { text: "the chief", cls: "text-muted-foreground" } : chatState(th);
            return (
              <li key={c.threadId}>
                <button type="button" onClick={() => nav.openChat(c.threadId)} className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left hover:bg-accent/60">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px]">{th?.displayTitle ?? c.threadId}</div>
                    <div className={cn("text-xs", st.cls)}>{st.text}</div>
                  </div>
                  {c.responsible ? <span className="shrink-0 rounded-full bg-blue-500/15 px-2 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-300">responsible</span> : null}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="px-4 text-sm text-muted-foreground">No chats linked.</div>
      )}
      {list.length > 3 ? (
        <button type="button" onClick={() => setAll(!all)} className="mx-4 mt-1 min-h-10 text-sm text-blue-600 dark:text-blue-400">
          {all ? "Fewer" : `${list.length - 3} more that worked on this`}
        </button>
      ) : null}
    </>
  );
}

function Tell({ t, chats, resp, running, reload, open }: { t: TaskDetail; chats: Chats; resp?: PluginSidebarThread; running: boolean; reload: () => Promise<void>; open: boolean }) {
  const rpc = useDeskRpc();
  const nav = useNav();
  const key = `tell:${t.id}`;
  const [draft, setDraft] = useDraft<string>(key);
  /** What is being sent: it stays in the field until Desk confirms it, but is no longer an unsent draft. */
  const [out, setOut] = useState<string | null>(null);
  const text = out ?? draft ?? "";
  const setText = (v: string) => out === null && setDraft(v || undefined);
  const before = useSent<string>(key, (v) => setDraft(joined(v, readDraft<string>(key))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ to: string; delivery: string; text: string } | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const chatId = t.responsible ?? nav.chief;
  const chatName = t.responsible ? (resp?.displayTitle ? `“${resp.displayTitle}”` : "its chat") : "the chief";
  const send = async () => {
    const s = text.trim();
    if (!s || busy || isLong(s, MAX_WRITTEN)) return;
    setBusy(true);
    setError(null);
    before.clear();
    setOut(text);
    const requestId = markSent(key, text);
    try {
      const r = await tapCall<{ to: string; delivery: string }>(rpc, (requestId) => rpc.call("taskTell", { id: t.id, text: s, requestId }), { ms: 30_000, what: "sending", status: setLine, requestId });
      dropSent(key);
      setSent({ ...r, text: s });
      void reload();
    } catch (e) {
      if (e instanceof TapError && e.outcome === "maybe-sent") return before.unsure(text, `${e.message} “Activity” below shows it too if it arrived.`);
      dropSent(key);
      writeDraft(key, joined(text, readDraft<string>(key)));
      setError(
        e instanceof TapError
          ? `${e.outcome === "failed" ? `Not sent: ${e.message}` : e.message} Your text is still here.`
          : `Not sent: ${errText(e)}. Your text is still here.`,
      );
    } finally {
      setOut(null);
      setBusy(false);
    }
  };
  const toName = (id: string) => (id === nav.chief ? "the chief" : chats.get(id)?.displayTitle ? `“${chats.get(id)!.displayTitle}”` : id);
  return (
    <div className="mx-3">
      <div className="flex items-end gap-2">
        {open ? (
          <div className="relative min-w-0 flex-1">
            <textarea value={text} onKeyDown={(e) => enterSends(e, () => void send())} onChange={(e) => { setText(e.target.value); if (sent) setSent(null); }} placeholder="Message…" aria-label={`Write to ${chatName} about this task`} rows={text.split("\n").length > 1 || text.length > 40 ? 4 : 1} className={cn(inputCls, "block resize-none py-2.5 pr-11")} disabled={busy} />
            <button type="button" aria-label="Send" onClick={() => void send()} disabled={busy || !text.trim() || isLong(text, MAX_WRITTEN)} className="absolute bottom-1 right-1 flex size-9 items-center justify-center rounded-full bg-blue-600 text-white disabled:bg-transparent disabled:text-muted-foreground">
              <ArrowUp className="size-5" />
            </button>
          </div>
        ) : null}
        <button type="button" aria-label={`Open ${chatName}`} onClick={() => nav.openChat(chatId)} className="relative flex size-11 shrink-0 items-center justify-center rounded-full border hover:bg-accent">
          <MessageCircle className="size-5" />
          {running ? <span role="img" aria-label="a chat is working on it" className="absolute -inset-px animate-spin rounded-full border-2 border-blue-600/20 border-t-blue-600 [animation-duration:1.4s] dark:border-blue-400/20 dark:border-t-blue-400" /> : null}
        </button>
      </div>
      {sent ? (
        <div className="mt-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
          {sent.delivery === "queued" ? `Queued for ${toName(sent.to)}: it is busy and gets it when its current turn ends.` : `Sent to ${toName(sent.to)}.`}
        </div>
      ) : null}
      <TooLong text={text} max={MAX_WRITTEN} className="mt-2" />
      <SentBox st={before.st} text={(v) => v} onPutBack={before.putBack} onClear={before.clear} />
      {line ? <div className="mt-2 text-xs text-muted-foreground">{line}</div> : null}
      {error ? <ErrorLine className="mt-2">{error}</ErrorLine> : null}
    </div>
  );
}

function Log({ t, chats, jobs }: { t: TaskDetail; chats: Chats; jobs?: JobsView }) {
  const rpc = useDeskRpc();
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const [older, setOlder] = useState<EventView[]>([]);
  const [end, setEnd] = useState(t.log.length < 50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setOlder([]);
    setEnd(t.log.length < 50);
  }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = {
    chats,
    chief: nav.chief,
    cards: new Map(t.cards.map((c) => [c.id, c.title])),
    tasks: new Map([...t.path, ...t.children].map((x) => [x.id, x.title])),
    jobs: new Map((jobs?.jobs ?? []).map((j) => [j.id, j.shortName || j.name])),
  };
  const all = [...t.log, ...older.filter((o) => !t.log.some((l) => l.id === o.id))];
  const shown = open ? all : all.slice(0, 4);
  const more = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const last = all[all.length - 1];
      const r = (await withTimeout(rpc.call("log", { task: t.id, before: last?.id, limit: 100 }), 20_000, "reading the log")) as EventView[];
      setOlder((o) => [...o, ...r]);
      if (r.length < 100) setEnd(true);
    } catch (e) {
      setError(`Couldn't read older entries: ${errText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  if (!all.length) return <div className="px-4 text-sm text-muted-foreground">Nothing yet.</div>;
  return (
    <div className="mx-3">
      <ol className="space-y-2 rounded-xl border bg-card px-3 py-3">
        {shown.map((e) => (
          <li key={e.id} className={cn("text-sm", e.kind === "error" && "text-red-600 dark:text-red-400")}>
            <div className="whitespace-pre-wrap break-words">{humanIds(e.text, names)}</div>
            <div className="text-xs text-muted-foreground">
              {when(e.at)}
              {e.by ? ` · ${label(e.by, nav.chief, chats)}` : ""}
            </div>
          </li>
        ))}
      </ol>
      <div className="flex gap-4">
        {all.length > 4 ? (
          <button type="button" onClick={() => setOpen(!open)} className="min-h-10 text-sm text-blue-600 dark:text-blue-400">
            {open ? "Show less" : `Show all ${all.length}${end ? "" : "+"}`}
          </button>
        ) : null}
        {open && !end ? (
          <button type="button" onClick={() => void more()} disabled={busy} className="min-h-10 text-sm text-blue-600 disabled:opacity-50 dark:text-blue-400">
            {busy ? "Reading…" : "Older"}
          </button>
        ) : null}
      </div>
      {error ? <ErrorLine className="mt-1">{error}</ErrorLine> : null}
    </div>
  );
}

/** Opened by the circle before the title: closing asks once (naming what closes with it), a closed task reopens. */
function CloseReopen({ t, openCards, reload, onDone }: { t: TaskDetail; openCards: number; reload: () => Promise<void>; onDone: () => void }) {
  const rpc = useDeskRpc();
  const act = useAction();
  const [kept, setKept] = useDraft<string>(`close:${t.id}`);
  const note = kept ?? "";
  const setNote = (v: string) => setKept(v || undefined);
  const openKids = t.children.filter((c) => c.state === "open").length;
  if (t.state === "done")
    return (
      <div className="mt-3">
        <button type="button" disabled={!!act.busy} onClick={() => void act.run("reopening", async () => { await rpc.call("taskReopen", { id: t.id }); await reload(); onDone(); })} className="h-11 w-full rounded-full border border-border text-sm font-medium hover:bg-accent disabled:opacity-60">
          {act.busy ? "Reopening…" : "Reopen this task"}
        </button>
        {act.error ? <ErrorLine className="mt-2">Reopening failed: {act.error.msg}</ErrorLine> : null}
      </div>
    );
  return (
    <div className="mt-3">
        <div className="rounded-xl border bg-card p-3">
          <div className="text-sm">
            Close “{t.title}”?
            {openCards ? ` Its ${openCards} open card${openCards === 1 ? "" : "s"} close${openCards === 1 ? "s" : ""} with it.` : ""}
            {openKids ? ` The ${openKids} task${openKids === 1 ? "" : "s"} inside stay${openKids === 1 ? "s" : ""} open.` : ""}
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note (optional), e.g. how it ended" className={cn(inputCls, "mt-2 h-11")} />
          <TooLong text={note} max={MAX_CLOSE_NOTE} className="mt-2" />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={!!act.busy || isLong(note, MAX_CLOSE_NOTE)}
              onClick={() =>
                void act.run("closing", async () => {
                  await rpc.call("taskClose", { id: t.id, ...(note.trim() ? { note: note.trim() } : {}) });
                  dropDraft(`close:${t.id}`);
                  await reload();
                  onDone();
                })
              }
              className="h-10 flex-1 rounded-full bg-foreground px-4 text-sm font-semibold text-background disabled:opacity-60"
            >
              {act.busy ? "Closing…" : "Close it"}
            </button>
            <button type="button" disabled={!!act.busy} onClick={() => (setKept(undefined), onDone())} className="h-10 rounded-full border border-border px-4 text-sm disabled:opacity-60">
              Cancel
            </button>
          </div>
        </div>
      {act.error ? <ErrorLine className="mt-2">Closing failed: {act.error.msg}</ErrorLine> : null}
    </div>
  );
}
