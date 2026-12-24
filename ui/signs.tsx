// Signs instead of words: who has it, working, waiting, priority, dates. One place, the same on every screen.
import { Bot, CalendarDays, Clock, Flag, Hourglass, Inbox, Undo2, User } from "lucide-react";
import { cn, dueInfo } from "./bits.js";

/** Who has it: a person (you, blue) or a robot (agent, grey). A chat of it works right now (never the chief's, which always does): the blue ring that turns, as in the Chat tab. */
export function OwnerSign({ owner, running, className }: { owner: "you" | "agent"; running?: boolean; className?: string }) {
  const I = owner === "you" ? User : Bot;
  return (
    <span role="img" aria-label={`${owner === "you" ? "you have it" : "agent has it"}${running ? ", a chat is working on it" : ""}`} className={cn("relative inline-flex size-7 shrink-0 items-center justify-center rounded-full", owner === "you" ? "bg-blue-600 text-white" : "bg-muted text-muted-foreground", className)}>
      <I className="size-4" />
      {running ? <span className="absolute -inset-[3px] animate-spin rounded-full border-2 border-blue-600/20 border-t-blue-600 [animation-duration:1.4s] dark:border-blue-400/20 dark:border-t-blue-400" /> : null}
    </span>
  );
}

/** now = red filled flag, soon = outlined flag, later = no flag. */
export function PrioFlag({ p, className }: { p: "now" | "soon" | "later"; className?: string }) {
  if (p === "later") return null;
  return <Flag role="img" aria-label={`priority: ${p}`} className={cn("size-4 shrink-0", p === "now" ? "fill-red-500 text-red-600 dark:text-red-400" : "text-muted-foreground", className)} />;
}

export function DueSign({ due }: { due: string }) {
  const d = dueInfo(due);
  return (
    <span className={cn("inline-flex items-center gap-1", d.passed ? "font-medium text-red-600 dark:text-red-400" : d.soon ? "font-medium text-amber-700 dark:text-amber-300" : "")} aria-label={`due ${d.label}`}>
      <CalendarDays className="size-3.5" /> {d.label}
    </span>
  );
}
export const BackSign = ({ on }: { on: string }) => (
  <span className="inline-flex items-center gap-1" aria-label={`comes back ${dueInfo(on).label}`}>
    <Undo2 className="size-3.5" /> {dueInfo(on).label}
  </span>
);
export const InboxSign = ({ n }: { n: number }) => (
  <span className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400" aria-label={`${n} in your inbox`}>
    <Inbox className="size-3.5" /> {n}
  </span>
);
/** In the user's "For later" list: the same clock wherever it shows. */
export const LaterSign = ({ className }: { className?: string }) => <Clock role="img" aria-label="for later" className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
export const WaitSign = ({ what }: { what?: string }) => <Hourglass role="img" aria-label={what ? `waits for ${what}` : "waiting"} className="size-3.5 text-amber-700 dark:text-amber-300" />;
