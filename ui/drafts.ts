// What the user has typed and not sent yet, kept on this device (localStorage) per field and per card, task or case, from the
// keystroke on: it survives a release (bb swaps Desk in place, which empties every field), a reload and a closed app.
// Never sent by itself; gone once it is sent or the user clears it.
//   desk:draft:<field>:<id>   what is in a field
//   desk:sent:<field>:<id>    what the user tapped Send on, with its request id, until Desk confirms it. It is no longer in the
//                             field's draft, so it can't come back looking unsent: the next load asks Desk about it.
// With storage full or blocked everything works as before, only from memory; said once in Problems (keepFailed).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TapError, errText, newRequestId, settleRequest, useDeskRpc } from "./data.js";

const DRAFT = "desk:draft:";
const SENT = "desk:sent:";
const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
let version = 0;
let failed: string | null = null;
const changed = () => {
  version++;
  for (const f of [...listeners]) f();
};
const subscribe = (f: () => void) => {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", fromOtherWindow);
  listeners.add(f);
  return () => {
    listeners.delete(f);
    if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", fromOtherWindow);
  };
};
/** Sent or cleared in another window: this one doesn't go on showing it. */
function fromOtherWindow(e: StorageEvent) {
  if (e.key !== null && !e.key.startsWith(DRAFT) && !e.key.startsWith(SENT)) return;
  if (e.key === null) cache.clear();
  else cache.delete(e.key);
  changed();
}

function read<T>(k: string): T | undefined {
  if (cache.has(k)) return cache.get(k) as T | undefined;
  let v: T | undefined;
  try {
    const raw = window.localStorage.getItem(k);
    if (raw !== null) v = JSON.parse(raw) as T;
  } catch {
    /* blocked or unreadable: nothing kept */
  }
  cache.set(k, v);
  return v;
}
function write(k: string, v: unknown) {
  cache.set(k, v);
  try {
    if (v === undefined) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, JSON.stringify(v));
    failed = null;
  } catch (e) {
    // The older text must not stay behind and come back instead of this one.
    try {
      window.localStorage.removeItem(k);
    } catch {
      /* blocked altogether */
    }
    if (v !== undefined) failed = e instanceof Error ? e.message : String(e);
  }
  changed();
}

export const readDraft = <T>(key: string) => read<T>(DRAFT + key);
export const writeDraft = (key: string, v: unknown) => write(DRAFT + key, v);
export const dropDraft = (key: string) => {
  if (readDraft(key) !== undefined) write(DRAFT + key, undefined);
};
/** The ids with something kept in a field: drafts of "card" → card ids. */
export function draftIds(field: string): string[] {
  const p = `${DRAFT}${field}:`;
  const out = new Set<string>();
  for (const [k, v] of cache) if (v !== undefined && k.startsWith(p)) out.add(k.slice(p.length));
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(p) && !(cache.has(k) && cache.get(k) === undefined)) out.add(k.slice(p.length));
    }
  } catch {
    /* blocked: what is in memory */
  }
  return [...out];
}

export type Sent<T> = { v: T; requestId: string; at: number };
export const readSent = <T>(key: string) => read<Sent<T>>(SENT + key);
/** Takes a text out of its field's draft at the tap that sends it. Returns the request id to send it with. */
export function markSent<T>(key: string, v: T): string {
  const requestId = newRequestId();
  write(SENT + key, { v, requestId, at: Date.now() } satisfies Sent<T>);
  dropDraft(key);
  return requestId;
}
export const dropSent = (key: string) => {
  if (readSent(key) !== undefined) write(SENT + key, undefined);
};

/** Draws again on any change here (the inbox, which shows many cards' texts). */
export const useDrafts = () => useSyncExternalStore(subscribe, () => version);
/** Why this device can't keep what the user types, or null. */
export const useKeepFailed = () => useSyncExternalStore(subscribe, () => failed);

/** One field's text (or a whole form): like useState, but kept. `undefined` clears it. */
export function useDraft<T>(key: string): [T | undefined, (v: T | undefined) => void] {
  const v = useSyncExternalStore(subscribe, () => readDraft<T>(key));
  return [v, useCallback((x) => (x === undefined ? dropDraft(key) : writeDraft(key, x)), [key])];
}

export type SentState<T> = { state: "checking" | "unsure"; v: T; why: string } | { state: "arrived"; v: T; why: string; result: unknown } | { state: "back"; v: T; why: string };
/**
 * A text whose sending was cut off by a closed page: asks Desk what became of it. Arrived: said, and gone. Not sent:
 * back in the field, said why. Not known: shown as such (never in the field), until the user puts it back or lets it go.
 */
export function useSent<T>(key: string, putBack: (v: T) => void) {
  const rpc = useDeskRpc();
  const [st, setSt] = useState<SentState<T> | null>(null);
  const back = useRef(putBack);
  back.current = putBack;
  useEffect(() => {
    let gone = false;
    const s = readSent<T>(key);
    if (!s) return;
    setSt({ state: "checking", v: s.v, why: "" });
    const mine = () => readSent(key)?.requestId === s.requestId;
    const say = (x: SentState<T>) => !gone && setSt(x);
    // Desk forgets a request after 7 days: then "never heard of it" doesn't mean it wasn't sent.
    (Date.now() - s.at > 6 * 86_400_000 ? Promise.reject(new TapError("maybe-sent", "This was being sent days ago, and Desk no longer knows whether it arrived.")) : settleRequest(rpc, s.requestId, () => {}, 10 * 60_000))
      .then((result) => {
        // Settled meanwhile where it was sent from (the user left the page and came back): nothing to say here.
        if (!mine()) return void (!gone && setSt(null));
        dropSent(key);
        say({ state: "arrived", v: s.v, why: "", result });
      })
      .catch((e: unknown) => {
        if (gone) return;
        if (!mine()) return setSt(null);
        if (e instanceof TapError && e.outcome !== "maybe-sent") {
          dropSent(key);
          back.current(s.v);
          say({ state: "back", v: s.v, why: e.message });
        } else say({ state: "unsure", v: s.v, why: errText(e) });
      });
    return () => {
      gone = true;
    };
  }, [key, rpc]);
  return {
    st,
    /** Sending just now ended without knowing whether it arrived. */
    unsure: (v: T, why: string) => setSt({ state: "unsure", v, why }),
    putBack: () => {
      if (st) back.current(st.v);
      dropSent(key);
      setSt(null);
    },
    clear: () => {
      dropSent(key);
      setSt(null);
    },
  };
}

/** A text put back into a field the user has typed in meanwhile: both stay. */
export const joined = (back: string, now: string | undefined) => (now?.trim() && now.trim() !== back.trim() ? `${back}\n\n${now}` : back);
