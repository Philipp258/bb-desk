// The "All chats" tree, built from bb's live thread list and Desk's chat links. Pure functions, no React.
//  - every chat under its parent, the chief first, other top-level chats after it
//  - job runs (threads an automation started) are folded out of the tree and grouped per job
//  - siblings are ordered newest first by creation, so a row never moves because something else got busy
import { experimental_useSidebarThreads } from "@get-bb/plugin-sdk/app";
import { jobKey, jobName } from "../../src/jobname";
import type { ChatLinks } from "../../src/views";
export { jobName };

export type Thread = ReturnType<typeof experimental_useSidebarThreads>["threads"][number];
export type Link = ChatLinks["links"][number];

export type Node = { t: Thread; kids: Node[] };
export type JobGroup = { key: string; name: string; runs: Node[]; today: number; failedToday: Node[]; lastAt: number };
export type Tree = { chief: Node | null; roots: Node[]; jobs: JobGroup[]; byId: Map<string, Thread> };

export const isJobRun = (t: Thread) => t.originPluginId === "automations";
const BUSY = new Set(["active", "starting", "stopping", "provisioning", "waiting-for-host", "pending"]);
export const isRunning = (t: Thread) => BUSY.has(t.runtimeStatus) || BUSY.has(t.status);
export const isFailed = (t: Thread) => t.status === "error" || t.runtimeStatus === "error";

const startOfToday = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

export function buildTree(threads: readonly Thread[], chiefId: string): Tree {
  const visible = threads.filter((t) => !t.isHidden && !t.isArchived);
  const byId = new Map(visible.map((t) => [t.id, t]));
  const nodes = new Map(visible.map((t) => [t.id, { t, kids: [] as Node[] }]));
  const roots: Node[] = [];
  const runs: Node[] = [];
  for (const n of nodes.values()) {
    const parent = n.t.parentThreadId ? nodes.get(n.t.parentThreadId) : undefined;
    // A job run is folded out wherever it sits; what it started stays under it.
    if (isJobRun(n.t) && !(parent && isJobRun(parent.t))) runs.push(n);
    else if (parent) parent.kids.push(n);
    else roots.push(n);
  }
  const byNew = (a: Node, b: Node) => b.t.createdAt - a.t.createdAt;
  for (const n of nodes.values()) n.kids.sort(byNew);
  roots.sort(byNew);
  const chief = nodes.get(chiefId) ?? null;
  // The chief is first; if it sits under another chat (unusual) it still shows at the top.
  const otherRoots = roots.filter((r) => r !== chief);
  if (chief && chief.t.parentThreadId && nodes.has(chief.t.parentThreadId)) {
    const p = nodes.get(chief.t.parentThreadId)!;
    p.kids = p.kids.filter((k) => k !== chief);
  }

  const today = startOfToday();
  const groups = new Map<string, JobGroup>();
  for (const r of runs.sort(byNew)) {
    const key = jobKey(r.t);
    const g = groups.get(key) ?? { key, name: jobName(r.t), runs: [], today: 0, failedToday: [], lastAt: 0 };
    g.runs.push(r);
    if (r.t.createdAt >= today) {
      g.today++;
      if (isFailed(r.t)) g.failedToday.push(r);
    }
    g.lastAt = Math.max(g.lastAt, r.t.createdAt);
    groups.set(key, g);
  }
  // Jobs that ran today first (most runs first), then the rest by their last run. Fixed while the user reads: only
  // counts change.
  const jobs = [...groups.values()].sort((a, b) => b.today - a.today || b.lastAt - a.lastAt || a.name.localeCompare(b.name));
  return { chief, roots: otherRoots, jobs, byId };
}

/** Everything below a node (not the node itself). */
export function below(n: Node): Thread[] {
  const out: Thread[] = [];
  const walk = (x: Node) => x.kids.forEach((k) => (out.push(k.t), walk(k)));
  walk(n);
  return out;
}

/** Per chat: the task it works on (first open link), and the open cards of the tasks it is responsible for. */
export type ChatInfo = { task: Link | null; tasks: Link[]; more: number; cards: number; waiting: string | null };
export function chatInfo(links: readonly Link[] | undefined): Map<string, ChatInfo> {
  const out = new Map<string, ChatInfo>();
  if (!links) return out;
  const per = new Map<string, Link[]>();
  for (const l of links) per.set(l.threadId, [...(per.get(l.threadId) ?? []), l]);
  const rank = (l: Link) => (l.state === "open" ? 2 : 0) + (l.responsible ? 1 : 0);
  for (const [id, ls] of per) {
    const tasks = new Map<string, Link>();
    for (const l of ls) if (!tasks.has(l.taskId) || rank(l) > rank(tasks.get(l.taskId)!)) tasks.set(l.taskId, l);
    const sorted = [...tasks.values()].sort((a, b) => rank(b) - rank(a));
    const open = sorted.filter((l) => l.state === "open");
    out.set(id, {
      task: sorted[0] ?? null,
      tasks: sorted,
      more: Math.max(0, sorted.length - 1),
      cards: open.filter((l) => l.responsible).reduce((s, l) => s + l.openCards, 0),
      waiting: sorted[0]?.state === "open" ? (sorted[0].waiting ?? null) : null,
    });
  }
  return out;
}

/** "6 min", "2 h 10 min", "3 d" since a moment. */
export function since(ms: number, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - ms) / 60_000));
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}
