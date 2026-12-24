// The words of the Voice view that say how things stand, apart from the drawing so they can be tested.
import type { VoiceMessage, VoiceView } from "../../src/voice";
import { ago, when } from "../bits.js";

/** 850 → "0.9 s", 47000 → "47 s", 200000 → "3 min 20 s", 7200000 → "2 h". */
export function dur(ms: number): string {
  if (ms < 9950) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return s < 36 * 3600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}

/** What went wrong, per kind of problem. */
export const PROBLEM: Record<string, string> = {
  recording: "Recording not written down",
  message: "Message not sent",
  call: "Call broke off",
  "live text": "Live text broke off",
  voice: "Reply not read by the voice model",
  skills: "Skills not installed in bb",
  update: "App update failed",
  crash: "App crashed",
  other: "Something else failed",
};
/** "2 recordings, 1 message": what a device still had to get through when it last counted. */
export const waitingWords = (waiting: number, queued: number) => [waiting ? `${waiting} recording${waiting === 1 ? "" : "s"}` : null, queued ? `${queued} message${queued === 1 ? "" : "s"}` : null].filter(Boolean).join(", ");

/** One line: is it all right now. Never "all right" while something waits, a device is silent or data got lost. */
export function verdict(d: Pick<VoiceView, "problems" | "devices" | "lost" | "intakeError" | "steps">): { sign: "bad" | "wait" | "unsure" | "ok"; text: string } {
  const n = d.problems.filter((p) => p.state === "open").length;
  if (n) return { sign: "bad", text: `${n} open problem${n === 1 ? "" : "s"}` };
  const here = d.devices.filter((x) => x.state !== "gone");
  if (!here.length) return { sign: "wait", text: "No device sends data" };
  const quiet = here.filter((x) => x.state === "quiet");
  if (quiet.length) return { sign: "wait", text: quiet.length === 1 ? `${quiet[0]!.label} silent for ${ago(quiet[0]!.heardAt)}` : `${quiet.length} devices silent` };
  const waits = waitingWords(here.reduce((s, x) => s + x.waiting, 0), Math.max(here.reduce((s, x) => s + x.queued, 0), d.steps.find((s) => s.kind === "message")?.message?.waiting ?? 0));
  if (waits) return { sign: "wait", text: `${waits} waiting` };
  if (d.intakeError) return { sign: "unsure", text: "Not everything arrived" };
  const lost = d.lost.refused + d.lost.dropped;
  return lost ? { sign: "unsure", text: `${lost} event${lost === 1 ? "" : "s"} lost in 7 days` } : { sign: "ok", text: "All right" };
}

/** Beside a message in a list: how it ended if it didn't get through itself, and how many tries. */
export const messageWords = (m: VoiceMessage) =>
  [m.state === "delivered" ? null : { waiting: "still waiting", "let go": "let go", along: "went with a later one", past: "never reported" }[m.state], m.tries > 1 ? `${m.tries} tries` : null, m.lastTry ? "last try only" : null].filter(Boolean).join(", ");

export type ChainRow = { label: string; value: string; bad?: boolean };
/** A message's way, in order: the user's stop, text, each try, delivered, answer, chief done. */
export function chain(m: VoiceMessage, call: boolean): ChainRow[] {
  const rows: ChainRow[] = [];
  const t = m.text;
  if (t) rows.push(t.result === "ok" ? { label: "Text", value: t.ms === null ? "no time given" : `${dur(t.ms)} after ${t.again ? "Retry" : "your stop"}` } : { label: "Text", value: t.result, bad: true });
  else rows.push({ label: "Text", value: call ? "not measured in calls" : "not reported" });
  const missing = m.tries - m.each.length;
  if (missing > 0) rows.push({ label: missing === 1 ? "Earlier try" : `${missing} earlier tries`, value: "not reported here" });
  m.each.forEach((x, i) => rows.push({ label: `Try ${missing + i + 1}`, value: [x.error, x.ms === null ? null : dur(x.ms), when(x.at)].filter(Boolean).join(", "), bad: x.error !== null }));
  const wait = `${dur(m.wait)}${m.lastTry ? " (last try only)" : " after your stop"}`;
  if (m.state !== "delivered") {
    const value = { waiting: m.lastTry ? `not yet, ${dur(m.wait)} since the last try began` : `not yet, ${dur(m.wait)} since your stop`, "let go": "no, let go", along: "with a later message", past: "never reported" }[m.state];
    return [...rows, { label: "Delivered", value, bad: m.state === "waiting" }];
  }
  rows.push({ label: "Delivered", value: wait });
  rows.push({ label: "Answer", value: typeof m.answer === "number" ? `${dur(m.answer)} after delivery` : "none reported" });
  const c = m.chief;
  const failed = !!c?.status && c.status !== "completed";
  rows.push({ label: "Chief done", value: !c ? "not seen in the chief's chat" : c.ms === null ? "not yet" : `${failed ? `${c.status}, ` : ""}${dur(c.ms)} after delivery`, bad: failed });
  return rows;
}
