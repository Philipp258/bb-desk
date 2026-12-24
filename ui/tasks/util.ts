// Helpers for the Tasks tab: schedules in words, the chats' live state from bb, and when a task's
// "where it stands" is older than its chat's latest activity (a fact, shown as such).
import { experimental_useSidebarThreads as useSidebarThreads, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { useMemo } from "react";
import type { TaskSummary } from "../../src/views";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");
const isNum = (s: string) => /^\d+$/.test(s);
const hm = (h: number, m: number) => `${h}:${pad(m)}`;

function dayList(f: string): string | null {
  // "1", "1-5", "1,3,5", "MON-FRI"
  const names = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const n = (s: string) => (isNum(s) ? Number(s) % 7 : names.indexOf(s.toUpperCase()));
  const parts = f.split(",");
  const out: string[] = [];
  for (const p of parts) {
    const r = p.split("-");
    if (r.length === 2) {
      const a = n(r[0]!), b = n(r[1]!);
      if (a < 0 || b < 0) return null;
      if (a === 1 && b === 5) out.push("weekdays");
      else out.push(`${DAYS[a]}–${DAYS[b]}`);
    } else {
      const a = n(p);
      if (a < 0) return null;
      out.push(DAYS[a]!);
    }
  }
  return out.join(", ");
}

function ordinal(n: number) {
  const s = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
  return `${n}${s}`;
}

/**
 * A cron line in the user's words: "daily 7:30", "Mon 9:00", "hourly 7–22", "9:30, 14:30, 19:30", "every 15 min".
 * Anything it can't say plainly comes back as the cron line itself (never a wrong guess).
 */
export function cronWords(cron: string | null, timezone?: string | null): string {
  if (!cron) return "no schedule";
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return cron;
  const [mi, ho, dom, mon, dow] = f as [string, string, string, string, string];
  const tz = timezone && timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone ? ` (${timezone})` : "";
  let when: string | null = null;
  // minutes
  if (mi === "*" && ho === "*") when = "every minute";
  else if (/^\*\/\d+$/.test(mi) && ho === "*") when = `every ${mi.slice(2)} min`;
  else if (/^\*\/\d+$/.test(mi) && /^\d+-\d+$/.test(ho)) when = `every ${mi.slice(2)} min, ${ho.replace("-", "–")}`;
  else if (isNum(mi)) {
    const m = Number(mi);
    const at = m === 0 ? "" : ` at :${pad(m)}`;
    if (ho === "*") when = `hourly${at}`;
    else if (/^\*\/\d+$/.test(ho)) when = `every ${ho.slice(2)} hours${at}`;
    else if (/^\d+-\d+$/.test(ho)) when = `hourly${at} ${ho.replace("-", "–")}`;
    else if (/^\d+-\d+\/\d+$/.test(ho)) {
      const [r, step] = ho.split("/");
      when = `every ${step} hours${at}, ${r!.replace("-", "–")}`;
    } else if (/^\d+(,\d+)*$/.test(ho)) when = ho.split(",").map((h) => hm(Number(h), m)).join(", ");
  }
  if (!when) return cron + tz;
  const daily = dom === "*" && mon === "*" && dow === "*";
  if (daily) {
    const single = /^\d+:\d\d$/.test(when);
    return (single ? `daily ${when}` : when) + tz;
  }
  if (dom === "*" && mon === "*") {
    const d = dayList(dow);
    return d ? `${d} ${when}${tz}` : cron + tz;
  }
  if (isNum(dom) && mon === "*" && dow === "*") return `monthly on the ${ordinal(Number(dom))}, ${when}${tz}`;
  return cron + tz;
}

/** bb's chats, live: id → the sidebar row (title, status, statusChangedAt, archived). */
export function useChats() {
  const live = useSidebarThreads({ experimental_lifecycles: ["active", "archived"] });
  const byId = useMemo(() => {
    const m = new Map<string, PluginSidebarThread>();
    for (const t of live.threads) m.set(t.id, t);
    return m;
  }, [live.threads]);
  return { byId, status: live.status, archivedStatus: live.experimental_archived?.status ?? null };
}

export const STALE_GRACE = 15 * 60_000;
export const isRunning = (t: PluginSidebarThread | undefined) => !!t && ["active", "starting", "stopping"].includes(t.status);

/**
 * Whether "where it stands" was set (or confirmed by the user) before its responsible chat's latest activity.
 * Facts only: when it was set, when the user last confirmed, when the chat was last active.
 * `running`: one of the task's chats works right now. The chief's chat works almost all the time, on anything, so it
 * never counts, not as working and not as newer activity.
 */
export function staleness(t: Pick<TaskSummary, "standsAt" | "confirmedAt" | "responsible" | "chatIds">, chats: Map<string, PluginSidebarThread>, chief: string) {
  const chat = t.responsible && t.responsible !== chief ? chats.get(t.responsible) : undefined;
  const chatAt = chat?.experimental_statusChangedAt || null;
  const ref = Math.max(t.standsAt ?? 0, t.confirmedAt ?? 0) || null;
  const running = t.chatIds.some((id) => id !== chief && isRunning(chats.get(id)));
  // bb gives only the chat's last status change (a turn's end), not when that turn started; a line set during
  // a turn is followed by the turn's end, so changes within STALE_GRACE after it don't count as newer activity.
  // While the chat is running it is shown as working (its turn may still update the line), not as old.
  const old = !running && !!chatAt && ref !== null && chatAt > ref + STALE_GRACE;
  return { chat, chatAt, ref, old, running };
}

/** A job whose last run failed, switched on or paused (a paused job's failure is still shown). */
export const lastRunFailed = (s: string | null) => !!s && /fail|error|timed?.?out|crash/i.test(s);
export const jobFailed = (j: { lastStatus: string | null }) => lastRunFailed(j.lastStatus);

/**
 * Ids in a text the user reads (the task log) replaced by what they are to them: chats by their titles, cards, tasks and
 * jobs by theirs. "the chief (thr_…)" loses the id; an id it can't name becomes "a chat" / "a card" / "a task" / "a job".
 */
export function humanIds(text: string, names: { chats: Map<string, PluginSidebarThread>; chief: string; cards: Map<string, string>; tasks: Map<string, string>; jobs: Map<string, string> }): string {
  const name = (id: string): string => {
    if (id.startsWith("thr_")) return id === names.chief ? "the chief" : names.chats.get(id)?.displayTitle ? `“${names.chats.get(id)!.displayTitle}”` : "a chat";
    if (id.startsWith("card_")) return names.cards.has(id) ? `“${names.cards.get(id)}”` : "a card";
    if (id.startsWith("task_")) return names.tasks.has(id) ? `“${names.tasks.get(id)}”` : "a task";
    return names.jobs.has(id) ? `“${names.jobs.get(id)}”` : "a job";
  };
  const ID = /\b(?:thr|card|task|auto)_[A-Za-z0-9]+\b/g;
  return text
    // "the chief (thr_…)", "Find from watch A (card_…)": the id in brackets after a name adds nothing the user can use.
    .replace(/\s*\(\s*(?:(?:to|chat|card|task|job)\s+)?((?:thr|card|task|auto)_[A-Za-z0-9]+)(,\s*queued)?\s*\)/g, (_m, id: string, q?: string) => {
      const n = name(id);
      const lead = /^(to)\b/.test(_m.trim().slice(1)) ? `to ${n}` : null;
      if (lead) return ` (${lead}${q ? ", queued" : ""})`;
      return q ? " (queued)" : "";
    })
    .replace(ID, (id) => name(id))
    // "chat a chat" (an id it couldn't name, after its kind): the kind alone.
    .replace(/\b(chat|card|task|job) a \1\b/gi, "$1");
}
