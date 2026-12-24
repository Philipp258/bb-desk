// "+ New": a task of the user's own (title, topic, priority, due date, description). One send; the button is off while
// it runs; a failure stays on screen with what the user typed.
import { useState } from "react";
import type { TaskSummary, TasksView } from "../../src/views";
import { cn, ErrorLine } from "../bits.js";
import { errText, useDeskRpc, withTimeout } from "../data.js";

export const inputCls = "w-full rounded-xl border border-border bg-card px-3 text-[15px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500";

export function PriorityPicker({ value, onChange, disabled }: { value: "now" | "soon" | "later" | null; onChange: (p: "now" | "soon" | "later") => void; disabled?: boolean }) {
  return (
    <div className="inline-flex rounded-full border border-border bg-card p-0.5" role="radiogroup" aria-label="Priority">
      {(["now", "soon", "later"] as const).map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={value === p}
          disabled={disabled}
          onClick={() => value !== p && onChange(p)}
          className={cn(
            "h-10 min-w-16 rounded-full px-3 text-sm font-medium disabled:opacity-60",
            value === p ? "bg-accent text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {p}
        </button>
      ))}
    </div>
  );
}

export function NewTask({ view, parent, onCreated, onCancel }: { view?: TasksView; parent?: TaskSummary; onCreated: (t: TaskSummary) => void; onCancel: () => void }) {
  const rpc = useDeskRpc();
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState(parent?.topic ?? "");
  // Nothing preselected: the user picks the priority (no silent default).
  const [priority, setPriority] = useState<"now" | "soon" | "later" | null>(null);
  const [due, setDue] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const topics = view?.topics.map((t) => t.name) ?? [];

  const submit = async () => {
    if (busy) return;
    if (!title.trim()) return setError("The task needs a title.");
    if (!priority) return setError("Pick a priority first.");
    if (dueTime && !due) return setError("A time needs a day: pick the due day too, or clear the time.");
    setBusy(true);
    setError(null);
    try {
      const t = (await withTimeout(
        rpc.call("taskCreate", {
          title: title.trim(),
          topic: topic.trim() || null,
          parent: parent?.id ?? null,
          priority,
          due: due ? (dueTime ? `${due} ${dueTime}` : due) : null,
          description: description.trim() || null,
          owner: "you",
        }),
        20_000,
        "making the task",
      )) as TaskSummary;
      onCreated(t);
    } catch (e) {
      // It may have been made even if the answer got lost: say so, so a second tap isn't a blind duplicate.
      setError(`The task wasn't confirmed as made: ${errText(e)}. If it was a time-out, check the list before trying again.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4 px-4 pb-8"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {parent ? <div className="text-sm text-muted-foreground">Inside “{parent.title}”</div> : null}
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Title</span>
        <input className={cn(inputCls, "h-11")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus placeholder="What is it?" />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Topic</span>
        <input className={cn(inputCls, "h-11")} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={80} list="desk-topics" placeholder="none" />
        <datalist id="desk-topics">
          {topics.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        {topics.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {topics.slice(0, 12).map((t) => (
              <button key={t} type="button" onClick={() => setTopic(t)} className={cn("h-9 rounded-full border px-3 text-xs", topic === t ? "border-blue-500 bg-blue-500/15" : "border-border hover:bg-accent")}>
                {t}
              </button>
            ))}
          </div>
        ) : null}
      </label>
      <div>
        <span className="mb-1 block text-sm font-medium">Priority</span>
        <PriorityPicker value={priority} onChange={setPriority} />
        {!priority ? <div className="mt-1 text-xs text-muted-foreground">Not picked yet: now, soon or later.</div> : null}
      </div>
      <div>
        <span className="mb-1 block text-sm font-medium">Due (optional)</span>
        <div className="flex gap-2">
          <input type="date" className={cn(inputCls, "h-11 flex-1")} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due day" />
          <input type="time" className={cn(inputCls, "h-11 w-28")} value={dueTime} onChange={(e) => setDueTime(e.target.value)} aria-label="Due time (optional)" />
        </div>
      </div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Description (optional)</span>
        <textarea className={cn(inputCls, "min-h-24 py-2")} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={20000} />
      </label>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !priority} className="h-11 flex-1 rounded-full bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-40">
          {busy ? "Making it…" : "Make the task"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="h-11 rounded-full border border-border px-4 text-sm disabled:opacity-60">
          Cancel
        </button>
      </div>
      {!priority && !busy ? <p className="-mt-2 text-xs text-muted-foreground">“Make the task” works once a priority is picked.</p> : null}
      <p className="text-xs text-muted-foreground">It is yours (you have it). With a due date, a card comes to your inbox when it is due.</p>
    </form>
  );
}
