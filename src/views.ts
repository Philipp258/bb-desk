// What the app gets from the server: one definition of each shape, built from the store. The UI imports the
// types from here.
import type { AskRow, Card, EventRow, ProblemRow, ResultRow, Kept, Store, TaskRow } from "./store.js";
import { composeNotes } from "./store.js";
import type { KFile, KTree } from "./knowledge.js";

export type AskView = { id: string; text: string; at: number; status: AskRow["status"]; delivery: string | null; answer: string | null; answeredAt: number | null; error: string | null; thread: string | null; seen: boolean };
export type CardView = {
  id: string;
  taskId: string;
  taskTitle: string;
  topic: string | null;
  priority: TaskRow["priority"];
  due: string | null;
  title: string;
  /** What it is about and why it is in front of the user now (shown first), or null for an older card. */
  context: string | null;
  body: string | null;
  options: string[];
  /** Rows the user decides one by one. */
  items: { label: string; detail?: string }[];
  /** Lines that only state something. */
  facts: { label: string; detail?: string }[];
  hasPage: boolean;
  /** What the page behind the card holds, for the button that opens it; null: neither the agent nor the page says. */
  pageLabel: string | null;
  /** The card's face as HTML from its agent (drawn in a sandbox), or null. */
  html: string | null;
  /** The whole card drawn by its agent (ui/card/CardScreen.tsx), or null. */
  screen: string | null;
  /** Exact texts buttons send to other people (option null: for the whole card), shown next to the buttons. */
  drafts: { option: string | null; text: string }[];
  source: Card["source"];
  state: Card["state"];
  createdAt: number;
  /** When the thing itself arrived (older than the card), or null. */
  arrivedAt: number | null;
  createdBy: string | null;
  /** The chat this card's answers go to, as stored (null: the task's responsible chat, else the chief). */
  responsible: string | null;
  taskResponsible: string | null;
  sendError: string | null;
  answer: string | null;
  answeredAt: number | null;
  answerTo: string | null;
  /** How the answer went to its chat: "sent", or "queued" (the chat was busy and gets it after its turn). */
  answerDelivery: string | null;
  /** bb didn't confirm the answer being sent: it may have arrived. Set while state is "sending"; the user resolves it. */
  unsure: { answer: string; since: number; chat: string | null } | null;
  closedNote: string | null;
  /** In the user's "For later" list instead of the inbox: since when, and whether the user put it there. */
  forLater: { at: number; byUser: boolean } | null;
  /** What the user had typed or marked on it before. */
  kept: Kept | null;
  asks: AskView[];
  /** An answer to a question on it arrived and the user hasn't seen it. */
  answerReady: boolean;
};
export type CardFull = CardView & { page: string | null; pageSent: { text: string; at: number; delivery?: string }[]; pageSaved: unknown };
/** What the Inbox shows: the cards waiting, in the user's order, and their "For later" list. */
export type InboxView = { waiting: CardView[]; later: CardView[] };
export type TaskSummary = {
  id: string;
  title: string;
  topic: string | null;
  topicId: string | null;
  parentId: string | null;
  owner: TaskRow["owner"];
  priority: TaskRow["priority"];
  due: string | null;
  backOn: string | null;
  stands: string | null;
  standsAt: number | null;
  standsBy: string | null;
  confirmedAt: number | null;
  next: string | null;
  nextBy: TaskRow["next_by"];
  waiting: string | null;
  responsible: string | null;
  state: TaskRow["state"];
  closedAt: number | null;
  closedBy: string | null;
  closeNote: string | null;
  createdAt: number;
  updatedAt: number;
  openCards: number;
  childCount: number;
  jobs: string[];
  /** Every chat that works on it (linked, and the responsible one). */
  chatIds: string[];
};
export type EventView = { id: number; at: number; kind: string; text: string; by: string | null; taskId: string | null; cardId: string | null };
export type TaskDetail = TaskSummary & {
  description: string | null;
  /** The one notes field: description, then Now / Next / Waiting for lines. */
  notes: string;
  path: { id: string; title: string }[];
  children: TaskSummary[];
  cards: CardView[];
  results: ResultRow[];
  chats: { threadId: string; how: string; addedAt: number; responsible: boolean }[];
  log: EventView[];
};
export type TasksView = { topics: { id: string; name: string; open: number }[]; tasks: TaskSummary[] };
export type ProblemView = { id: number; what: string; detail: string | null; count: number; firstAt: number; lastAt: number; resolvedAt: number | null };
export type Overview = { counts: { cards: number; later: number; tasks: number; problems: number; unseen: number }; problems: ProblemView[]; chief: string; tellAgents: boolean; now: number };
export type JobView = {
  id: string;
  projectId: string;
  name: string;
  shortName: string;
  enabled: boolean;
  cron: string | null;
  timezone: string | null;
  trigger: string;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
  lastRunThreadId: string | null;
  taskId: string | null;
  taskTitle: string | null;
  /** Failed runs Desk has carded, newest first. */
  failures: { runId: string; at: number; cardId: string | null }[];
};
export type JobsView = { jobs: JobView[]; error: string | null; readAt: number };
export type ChatLinks = { links: { threadId: string; taskId: string; taskTitle: string; responsible: boolean; openCards: number; waiting: string | null; state: TaskRow["state"] }[]; chief: string };
export type { KFile, KTree };

export const askView = (a: AskRow): AskView => ({ id: a.id, text: a.text, at: a.at, status: a.status, delivery: a.delivery, answer: a.answer, answeredAt: a.answered_at, error: a.error, thread: a.thread_id, seen: !!a.seen_at });

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", ndash: "–", mdash: "—", hellip: "…", euro: "€" };
/** A page's own name (its <title>, else its first heading), when it says more than the card's title does. */
export function pageName(html: string, cardTitle: string): string | null {
  for (const re of [/<title[^>]*>([\s\S]*?)<\/title>/i, /<h1[^>]*>([\s\S]*?)<\/h1>/i, /<h2[^>]*>([\s\S]*?)<\/h2>/i]) {
    const s = (re.exec(html)?.[1] ?? "")
      .replace(/<br[^>]*>/gi, " ")
      .replace(/<[^>]*>/g, "")
      .replace(/&#(\d+);/g, (_, n: string) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : ""))
      .replace(/&(\w+);/g, (all, n: string) => ENT[n] ?? all)
      .replace(/\s+/g, " ")
      .trim();
    if (s && s.toLowerCase() !== cardTitle.trim().toLowerCase()) return s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s;
  }
  return null;
}

export function cardView(store: Store, c: Card, task?: TaskRow): CardView {
  const t = task ?? store.mustTask(c.task_id);
  const asks = store.asks(c.id).map(askView);
  return {
    id: c.id,
    taskId: t.id,
    taskTitle: t.title,
    topic: store.topicOf(t),
    priority: c.priority ?? t.priority,
    due: t.due,
    title: c.title,
    context: c.context ?? null,
    body: c.body,
    options: c.options,
    items: c.items,
    facts: c.facts,
    hasPage: !!c.page,
    pageLabel: c.page ? (c.page_label ?? pageName(c.page, c.title)) : null,
    html: c.html ?? null,
    screen: c.screen ?? null,
    drafts: c.drafts,
    source: c.source,
    state: c.state,
    createdAt: c.created_at,
    arrivedAt: c.arrived_at,
    createdBy: c.created_by,
    responsible: c.responsible,
    taskResponsible: t.responsible,
    sendError: c.send_error,
    answer: c.answer,
    answeredAt: c.answered_at,
    answerTo: c.answer_to,
    answerDelivery: c.answer_delivery,
    unsure: c.state === "sending" && c.unsure_at ? { answer: c.pending_answer ?? "", since: c.unsure_at, chat: c.pending_to } : null,
    closedNote: c.closed_note,
    forLater: c.later_at !== null && (c.state === "open" || c.state === "sending") ? { at: c.later_at, byUser: c.later_by === "user" } : null,
    kept: c.kept ? (JSON.parse(c.kept) as Kept) : null,
    asks,
    answerReady: asks.some((a) => a.status === "answered" && !a.seen),
  };
}

/** `light`: how the card stands, without its page's HTML (asked for again and again while an answer is on its way). */
export function cardFull(store: Store, c: Card, light = false): CardFull {
  const ps = store.pageState(c.id);
  return { ...cardView(store, c), page: light ? null : c.page, pageSent: ps.sent, pageSaved: ps.saved };
}

export function taskSummary(store: Store, t: TaskRow): TaskSummary {
  return {
    id: t.id,
    title: t.title,
    topic: store.topicOf(t),
    topicId: t.topic_id,
    parentId: t.parent_id,
    owner: t.owner,
    priority: t.priority,
    due: t.due,
    backOn: t.back_on,
    stands: t.stands,
    standsAt: t.stands_at,
    standsBy: t.stands_by,
    confirmedAt: t.confirmed_at,
    next: t.next_step,
    nextBy: t.next_by,
    waiting: t.waiting_for,
    responsible: t.responsible,
    state: t.state,
    closedAt: t.closed_at,
    closedBy: t.closed_by,
    closeNote: t.close_note,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    openCards: store.waitingOf(t.id),
    childCount: store.children(t.id).length,
    jobs: store.jobsOf(t.id),
    chatIds: [...new Set([...store.chatsOf(t.id).map((c) => c.thread_id), ...(t.responsible ? [t.responsible] : [])])],
  };
}

export const eventView = (e: EventRow): EventView => ({ id: e.id, at: e.at, kind: e.kind, text: e.text, by: e.by, taskId: e.task_id, cardId: e.card_id });
export const problemView = (p: ProblemRow): ProblemView => ({ id: p.id, what: p.what, detail: p.detail, count: p.count, firstAt: p.first_at, lastAt: p.last_at, resolvedAt: p.resolved_at });

export function taskDetail(store: Store, t: TaskRow): TaskDetail {
  return {
    ...taskSummary(store, t),
    description: t.description,
    notes: composeNotes(t),
    path: store.path(t.id).map((p) => ({ id: p.id, title: p.title })),
    children: store.children(t.id).map((c) => taskSummary(store, c)),
    cards: store.cardsOf(t.id, "all").slice(-30).map((c) => cardView(store, c, t)),
    results: store.results(t.id),
    chats: store.chatsOf(t.id).map((c) => ({ threadId: c.thread_id, how: c.how, addedAt: c.added_at, responsible: c.thread_id === t.responsible })),
    log: store.events({ task: t.id, limit: 50 }).map(eventView),
  };
}

export function tasksView(store: Store): TasksView {
  return { topics: store.topics().map((t) => ({ id: t.id, name: t.name, open: t.open })), tasks: store.tasks({ state: "all" }).map((t) => taskSummary(store, t)) };
}

export function chatLinks(store: Store, chief: string): ChatLinks {
  const links = store.allChatLinks().map((l) => {
    const t = store.task(l.task_id)!;
    return { threadId: l.thread_id, taskId: t.id, taskTitle: t.title, responsible: t.responsible === l.thread_id, openCards: store.waitingOf(t.id), waiting: t.waiting_for, state: t.state };
  });
  // Responsible chats are listed even if the link row is missing (set with --responsible only).
  for (const t of store.tasks())
    if (t.responsible && !links.some((l) => l.threadId === t.responsible && l.taskId === t.id))
      links.push({ threadId: t.responsible, taskId: t.id, taskTitle: t.title, responsible: true, openCards: store.waitingOf(t.id), waiting: t.waiting_for, state: t.state });
  return { links, chief };
}
