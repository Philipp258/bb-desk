// The real chat behind a card, open over it: bb's own chat view, brought to the user's last message about this card. It has
// no field of its own: the card's field is right under it, and what goes through that names the card to the agent.
import { ThreadChat } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { cn } from "../bits.js";

const ROW = "[data-timeline-row-id]";
/** How long to keep loading older messages in search of the user's message. */
const LOOK_MS = 15_000;

/** The message in the chat: Desk's line under the user's words names it (askNote in src/desk.ts). */
const rowOf = (box: HTMLElement, askId: string) => [...box.querySelectorAll<HTMLElement>(ROW)].find((r) => r.textContent!.includes("Written on your card") && r.textContent!.includes(askId));
const scrollerOf = (row: HTMLElement) => {
  let el = row.parentElement!;
  while (!/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement!;
  return el;
};

/**
 * `at`: the message to begin at, null when it isn't in the chat (yet): then the chat's end. bb's chat view can't be told
 * where to begin: it starts at the oldest message it has loaded, and at first that is only the newest few. So this presses
 * its button for older ones until the message is there. The first touch of the user ends it.
 * `awaited`: newer messages that may not be in the chat yet, oldest first. One that is there when the chat opens is where it
 * begins; one that turns up later moves nothing.
 */
export function CardChat({ threadId, at, awaited, onArrived }: { threadId: string; at: string | null; awaited: string[]; onArrived: (askId: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"looking" | "there" | "missing">("looking");
  const came = useRef<string | null>(null);
  const waiting = awaited.join();
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      for (const id of waiting.split(","))
        if (rowOf(box.current!, id)) {
          came.current = id;
          onArrived(id);
        }
    }, 500);
    return () => window.clearInterval(timer);
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (at && at === came.current) return setState("there");
    const el = box.current!;
    const start = performance.now();
    let steady = 0;
    let without = 0;
    let timer = 0;
    let missing = false;
    const stop = () => {
      window.clearInterval(timer);
      setState("there");
    };
    // bb still measures and loads what is around it: done once it has stayed in place for a moment.
    const settle = (scroller: HTMLElement, top: number) => {
      const before = scroller.scrollTop;
      scroller.scrollTop = top;
      steady = Math.abs(scroller.scrollTop - before) < 2 ? steady + 1 : 0;
      if (steady >= 4) stop();
    };
    const step = () => {
      const row = [...awaited].reverse().map((id) => rowOf(el, id)).find(Boolean) ?? (at ? rowOf(el, at) : undefined);
      if (row) {
        const scroller = scrollerOf(row);
        return settle(scroller, scroller.scrollTop + row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8);
      }
      if (missing) return; // one sent a moment ago may still turn up
      const any = el.querySelector<HTMLElement>(ROW);
      if (!any && el.textContent!.includes("no longer available")) return stop(); // bb says that the chat is deleted
      if (!at) {
        if (any) settle(scrollerOf(any), scrollerOf(any).scrollHeight);
        else if (performance.now() - start > 3_000) stop(); // an empty chat, or bb is slow to load it: bb's own view says which
        return;
      }
      const older = [...el.querySelectorAll("button")].find((b) => /^(Load|Loading) older messages/.test(b.textContent!.trim()));
      if (older) older.click(); // while it loads it is disabled, and this does nothing
      // The whole chat is there without it for a moment (or that takes too long): its end.
      without = any && !older ? without + 1 : 0;
      if (without > 10 || performance.now() - start > LOOK_MS) {
        if (any) scrollerOf(any).scrollTop = scrollerOf(any).scrollHeight;
        missing = true;
        setState("missing");
      }
    };
    setState("looking");
    timer = window.setInterval(step, 60);
    const mine = () => (missing ? window.clearInterval(timer) : stop());
    const events = ["wheel", "touchstart", "pointerdown"] as const;
    events.forEach((e) => el.addEventListener(e, mine, { passive: true, once: true }));
    return () => {
      window.clearInterval(timer);
      events.forEach((e) => el.removeEventListener(e, mine));
    };
  }, [threadId, at]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className="relative flex min-h-0 flex-1 flex-col">
      <ThreadChat key={threadId} threadId={threadId} variant="timeline" className={cn("min-h-0 flex-1", state === "looking" && "opacity-0")} />
      {state === "looking" ? <div role="status" className="pointer-events-none absolute inset-x-0 top-0 p-6 text-center text-sm text-muted-foreground">{at ? "Going to your message…" : "Opening the chat…"}</div> : null}
      {state === "missing" ? <div role="status" className="shrink-0 border-t px-3 py-1.5 text-xs text-muted-foreground">Your message about this card wasn't found in this chat, so this is its end.</div> : null}
    </div>
  );
}
