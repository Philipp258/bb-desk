// The user's taps, once each: the page gives every tap a request id and sends the same id again when it retries
// after a lost reply. A request Desk already ran returns what it returned then; one still running is refused
// with a plain message; one that failed after Desk started sending returns that failure, never a second send.
import { Conflict, type Store } from "./store.js";

/** A running request older than this is taken as cut off (Desk restarted mid-way): it may or may not have gone out. */
const RUNNING_STALE_MS = 2 * 60_000;

export type RequestState =
  | { state: "unknown" }
  | { state: "running"; since: number }
  | { state: "cut-off"; since: number; method: string; ref: string | null }
  | { state: "done"; at: number; result: unknown }
  | { state: "failed"; at: number; error: string };

export function requestState(store: Store, id: string, now = Date.now()): RequestState {
  const r = store.request(id);
  if (!r) return { state: "unknown" };
  if (r.state === "running") return now - r.at > RUNNING_STALE_MS ? { state: "cut-off", since: r.at, method: r.method, ref: r.ref?.split("#")[0] ?? null } : { state: "running", since: r.at };
  if (r.state === "done") return { state: "done", at: r.done_at ?? r.at, result: r.result ? JSON.parse(r.result) : null };
  return { state: "failed", at: r.done_at ?? r.at, error: r.error ?? "It failed." };
}

/** A request's target and a fingerprint of what it carries ("card_x#3f2a…"), so a reused id with other content is refused. */
export function requestRef(target: string, content: unknown): string {
  const s = JSON.stringify(content ?? null);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return `${target}#${h.toString(16)}:${s.length}`;
}

/**
 * Runs `fn` once for this request id. `keepFailure(e)` says whether a failure happened after something may have
 * gone out (then the failure is kept and a retry gets it back); any other failure means nothing went out, so the
 * id is freed and the same tap may run again.
 */
export async function once<T>(store: Store, id: string | undefined, method: string, ref: string | null, fn: () => Promise<T>, keepFailure: (e: unknown) => boolean): Promise<T> {
  if (!id) return fn();
  const had = store.beginRequest(id, method, ref);
  if (had) {
    const [hadTarget, hadContent] = (had.ref ?? "").split("#");
    const [target, content] = (ref ?? "").split("#");
    if (had.method !== method || hadTarget !== target) throw new Conflict("This request id was already used for something else; nothing was sent.");
    if (hadContent !== content) throw new Conflict("This request id was already used with different content; the new one was not sent. Send it as a new tap.");
    if (had.state === "done") return (had.result ? JSON.parse(had.result) : null) as T;
    if (had.state === "failed") throw new Error(had.error ?? "It failed.");
    const since = new Date(had.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    throw new Conflict(`This is still being sent (since ${since}); nothing was sent a second time.`);
  }
  try {
    const result = await fn();
    store.endRequest(id, "done", result, null);
    return result;
  } catch (e) {
    if (keepFailure(e)) store.endRequest(id, "failed", undefined, e instanceof Error ? e.message : String(e));
    else store.dropRequest(id);
    throw e;
  }
}
