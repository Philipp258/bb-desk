// Small shared pieces: class names, dates and times in the user's words, priority and owner chips, error lines.
import type { ReactNode } from "react";

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "today 14:32", "yesterday 09:10", "Mon 14 Dec 09:10", or with the year when not this year. */
export function when(ms: number, withTime = true): string {
  const d = new Date(ms);
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / DAY);
  const time = withTime ? ` ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "";
  if (days === 0) return `today${time}`;
  if (days === -1) return `yesterday${time}`;
  if (days === 1) return `tomorrow${time}`;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }) + time;
}

/** How long ago, short: "5 min", "3 h", "4 d". */
export function ago(ms: number): string {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

/** A due value ("YYYY-MM-DD" or "YYYY-MM-DD HH:MM") in the user's words, and whether it has passed. */
export function dueInfo(due: string): { label: string; passed: boolean; soon: boolean } {
  const d = new Date(`${due.slice(0, 10)}T00:00:00`);
  const days = Math.round((d.getTime() - startOfDay(new Date())) / DAY);
  const timed = due.length > 10;
  const moment = timed ? new Date(due.replace(" ", "T")).getTime() : d.getTime() + DAY;
  const passed = moment <= Date.now();
  const time = timed ? ` ${due.slice(11, 16)}` : "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const label =
    days === 0 ? `today${time}` : days === 1 ? `tomorrow${time}` : days === -1 ? `yesterday${time}` : days < -1 ? `${-days} days ago` : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }) + time;
  return { label, passed, soon: days >= 0 && days <= 2 };
}

/** A red line saying what failed and why. */
export function ErrorLine({ children, className }: { children: ReactNode; className?: string }) {
  return <div role="alert" className={cn("rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive", className)}>{children}</div>;
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("text-xs text-muted-foreground", className)}>{children}</div>;
}

/**
 * One title style across the tabs, in bb's own sans font (a serif fell back to a Times-like face on the user's devices).
 * TITLE: a page's title (Tasks, Knowledge, a task, a file, All chats). SECTION: a heading inside a page (a topic).
 */
export const TITLE = "text-[22px] font-bold leading-tight tracking-tight";
export const SECTION = "text-[17px] font-semibold leading-tight";

/** The page title, the same on every tab. */
export function PageTitle({ children, right, kicker }: { children: ReactNode; right?: ReactNode; kicker?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3 px-4 pb-2 pt-4">
      <div className="min-w-0">
        {kicker ? <div className="mb-0.5 text-xs font-medium uppercase tracking-widest text-muted-foreground">{kicker}</div> : null}
        <h1 className={cn("truncate", TITLE)}>{children}</h1>
      </div>
      {right}
    </div>
  );
}

/** A short "who" for an actor stored in the log: the user, Desk itself, or a chat id. */
export const actorLabel = (by: string | null, chief: string) => (!by ? "" : by === "user" ? "you" : by === "desk" ? "Desk" : by === chief ? "the chief" : by === "cli" ? "a script" : by);
