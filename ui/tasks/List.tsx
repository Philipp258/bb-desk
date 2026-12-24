// The task list: topics as headers, tasks under them in priority order, smaller tasks inside their parent
// (indented, foldable), one row per task: who has it (with a ring while a chat of it works, the chief's aside), title, priority, and the
// facts that matter at a glance (cards waiting, due, comes back, waits), as signs (ui/signs.tsx). Where it stands is
// on the task's own screen.
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Bot, ChevronDown, ChevronRight, Repeat, User } from "lucide-react";
import { BackSign, DueSign, InboxSign, OwnerSign, PrioFlag, WaitSign } from "../signs.js";
import { ToggleGroup, ToggleGroupItem } from "../bb/toggle-group.js";
import { useMemo, useState, type ReactNode } from "react";
import type { TaskSummary, TasksView } from "../../src/views";
import { cn, SECTION, when } from "../bits.js";
import { humanIds, staleness } from "./util.js";
import { useNav } from "../data.js";

/** A task line as the user reads it: ids agents left in it show as names (chats) or are dropped (cards, tasks in brackets). */
export function useLine(chats: Map<string, PluginSidebarThread>) {
  const nav = useNav();
  return (text: string) => humanIds(text, { chats, chief: nav.chief, cards: new Map(), tasks: new Map(), jobs: new Map() });
}

export type Filter = "open" | "mine" | "agents" | "jobs";
const RANK = { now: 0, soon: 1, later: 2 } as const;

export function sortTasks(a: TaskSummary, b: TaskSummary) {
  return RANK[a.priority] - RANK[b.priority] || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title);
}

export function FilterPills({ filter, setFilter, counts }: { filter: Filter; setFilter: (f: Filter) => void; counts: Partial<Record<Filter, number>> }) {
  const pills: { id: Filter; label: string; icon?: ReactNode }[] = [
    { id: "open", label: "All" },
    { id: "mine", label: "Yours", icon: <User className="size-[18px]" /> },
    { id: "agents", label: "Agents'", icon: <Bot className="size-[18px]" /> },
    { id: "jobs", label: "Jobs", icon: <Repeat className="size-[18px]" /> },
  ];
  return (
    // Four equal parts over the full width: all four (and their counts) always fit at 400 px, nothing scrolls sideways.
    <ToggleGroup type="single" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} aria-label="Show" className="min-w-0 flex-1 gap-0 rounded-full border border-border bg-card p-0.5">
      {pills.map((p) => (
        <ToggleGroupItem key={p.id} value={p.id} aria-label={`${p.label}${counts[p.id] !== undefined ? `, ${counts[p.id]}` : ""}`} className="h-10 min-w-0 flex-1 gap-1 whitespace-nowrap rounded-full px-1 data-[state=on]:bg-blue-600 data-[state=on]:text-white dark:data-[state=on]:bg-blue-500">
          {p.icon ?? p.label}
          {counts[p.id] !== undefined ? <span className={cn("text-xs", filter === p.id ? "text-white/80" : "text-muted-foreground")}>{counts[p.id]}</span> : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function RowFacts({ t }: { t: TaskSummary; chats: Map<string, PluginSidebarThread> }) {
  const o = t.state === "open";
  if (!o) return <div className="mt-0.5 text-xs text-muted-foreground">✓ {t.closedAt ? when(t.closedAt, false) : ""}</div>;
  if (!t.due && !t.backOn && !t.openCards && !t.waiting) return null;
  return (
    <div className="mt-1 flex items-center gap-x-3 text-xs text-muted-foreground">
      {t.openCards ? <InboxSign n={t.openCards} /> : null}
      {t.due ? <DueSign due={t.due} /> : null}
      {t.backOn ? <BackSign on={t.backOn} /> : null}
      {t.waiting ? <WaitSign what={t.waiting} /> : null}
    </div>
  );
}

export function TaskRowButton({ t, chats, onOpen, prefix, depth = 0 }: { t: TaskSummary; chats: Map<string, PluginSidebarThread>; onOpen: (id: string) => void; prefix?: string; depth?: number }) {
  const nav = useNav();
  const s = staleness(t, chats, nav.chief);
  return (
    <button type="button" onClick={() => onOpen(t.id)} className={cn("flex min-h-12 w-full items-center gap-3 py-2 pr-3 text-left hover:bg-accent/60 active:bg-accent", depth ? "pl-2" : "pl-3")}>
      <OwnerSign owner={t.owner} running={t.state === "open" && s.running} />
      <div className="min-w-0 flex-1">
        {prefix ? <div className="truncate text-[11px] text-muted-foreground">{prefix}</div> : null}
        <div className={cn("line-clamp-2 text-[15px] font-medium leading-snug", t.state === "done" && "text-muted-foreground line-through decoration-muted-foreground/50")}>{t.title}</div>
        <RowFacts t={t} chats={chats} />
      </div>
      <PrioFlag p={t.priority} />
    </button>
  );
}

/** One task and, below it, the tasks inside it (indented; folded on the user's tap). */
function Branch({ t, kids, chats, onOpen, depth, folded, toggle, prefix }: { t: TaskSummary; kids: Map<string, TaskSummary[]>; chats: Map<string, PluginSidebarThread>; onOpen: (id: string) => void; depth: number; folded: Set<string>; toggle: (id: string) => void; prefix?: string }) {
  const inside = kids.get(t.id) ?? [];
  const isFolded = folded.has(t.id);
  return (
    <li>
      <TaskRowButton t={t} chats={chats} onOpen={onOpen} prefix={prefix} depth={depth} />
      {inside.length ? (
        <div className={cn("pb-1", depth === 0 ? "pl-4" : "pl-3")}>
          <button type="button" onClick={() => toggle(t.id)} aria-expanded={!isFolded} className="-mt-1 flex min-h-10 items-center gap-1 pr-3 text-xs font-medium text-muted-foreground hover:text-foreground">
            {isFolded ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
            {inside.length}
          </button>
          {!isFolded ? (
            <ul className={cn("divide-y divide-border/60 border-l-2 border-border", depth >= 2 && "border-l-0")}>
              {inside.map((c) => (
                <Branch key={c.id} t={c} kids={kids} chats={chats} onOpen={onOpen} depth={Math.min(depth + 1, 3)} folded={folded} toggle={toggle} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function TaskList({ view, filter, chats, onOpen, folded, toggle }: { view: TasksView; filter: Exclude<Filter, "jobs">; chats: Map<string, PluginSidebarThread>; onOpen: (id: string) => void; folded: Set<string>; toggle: (id: string) => void }) {
  const groups = useMemo(() => {
    const byId = new Map(view.tasks.map((t) => [t.id, t]));
    const shown = view.tasks.filter((t) => t.state === "open" && (filter === "open" || (filter === "mine" ? t.owner === "you" : t.owner === "agent")));
    const shownIds = new Set(shown.map((t) => t.id));
    const kids = new Map<string, TaskSummary[]>();
    const roots: { t: TaskSummary; prefix?: string }[] = [];
    for (const t of shown) {
      if (t.parentId && shownIds.has(t.parentId)) {
        const a = kids.get(t.parentId) ?? [];
        a.push(t);
        kids.set(t.parentId, a);
      } else {
        // Its parent is hidden by the filter (or done): shown on its own, with the parent named.
        const p = t.parentId ? byId.get(t.parentId) : undefined;
        roots.push({ t, prefix: p ? p.title : undefined });
      }
    }
    for (const a of kids.values()) a.sort(sortTasks);
    const byTopic = new Map<string, { t: TaskSummary; prefix?: string }[]>();
    for (const r of roots) {
      const k = r.t.topic ?? "";
      const a = byTopic.get(k) ?? [];
      a.push(r);
      byTopic.set(k, a);
    }
    for (const a of byTopic.values()) a.sort((x, y) => sortTasks(x.t, y.t));
    const order = [...view.topics.map((t) => t.name), ...[...byTopic.keys()].filter((k) => k && !view.topics.some((t) => t.name === k)).sort(), ""];
    const out: { topic: string; rows: { t: TaskSummary; prefix?: string }[]; count: number }[] = [];
    for (const name of order) {
      const rows = byTopic.get(name);
      if (!rows?.length) continue;
      const count = shown.filter((t) => (t.topic ?? "") === name).length;
      out.push({ topic: name, rows, count });
    }
    return { out, kids, total: shown.length };
  }, [view, filter]);

  if (!groups.total)
    return (
      <div className="px-4 py-10 text-center text-sm text-muted-foreground">
        {filter === "mine" ? "No open tasks of yours." : filter === "agents" ? "No open tasks with agents." : "No open tasks."}
      </div>
    );
  return (
    <div className="pb-2">
      {groups.out.map((g) => (
        <section key={g.topic || "-"} className="mb-2">
          <h2 className="sticky top-0 z-10 flex items-baseline justify-between bg-background/95 px-4 pb-1.5 pt-3 backdrop-blur">
            <span className={SECTION}>{g.topic || "No topic"}</span>
            <span className="text-xs text-muted-foreground">{g.count}</span>
          </h2>
          <ul className="mx-3 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
            {g.rows.map((r) => (
              <Branch key={r.t.id} t={r.t} kids={groups.kids} chats={chats} onOpen={onOpen} depth={0} folded={folded} toggle={toggle} prefix={r.prefix} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Closed tasks, newest first, by topic name. */
export function DoneList({ view, chats, onOpen }: { view: TasksView; chats: Map<string, PluginSidebarThread>; onOpen: (id: string) => void }) {
  const done = view.tasks.filter((t) => t.state === "done").sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
  if (!done.length) return <div className="px-4 py-10 text-center text-sm text-muted-foreground">No closed tasks.</div>;
  const byId = new Map(view.tasks.map((t) => [t.id, t]));
  return (
    <ul className="mx-3 mb-4 divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
      {done.map((t) => {
        const p = t.parentId ? byId.get(t.parentId) : undefined;
        return (
          <li key={t.id}>
            <TaskRowButton t={t} chats={chats} onOpen={onOpen} prefix={[t.topic, p?.title].filter(Boolean).join(" › ") || undefined} />
          </li>
        );
      })}
    </ul>
  );
}

export function useFolded() {
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setFolded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return { folded, toggle };
}
