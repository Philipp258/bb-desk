// Shared data for the app: rpc calls with visible failures, live refresh on the server's "desk-changed" signal,
// and the app's own navigation (tabs, open a chat, open a task).
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { rpcContract } from "../src/rpc";

export type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;
export const useDeskRpc = () => useRpc<typeof rpcContract>();

/** The error's own text, as the browser or the server gave it. */
export const rawErrText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NETWORK_RE = /failed to fetch|networkerror|network error|load failed|network request failed|err_internet|connection (was )?(reset|refused|closed)/i;
/**
 * An error in plain words, for every place in the app. A network failure (the browser couldn't reach Desk, or the
 * device is offline) reads "No connection to Desk (this device may be offline)", with the browser's own text after
 * it as the detail; anything else is shown as given.
 */
export const errText = (e: unknown) => {
  const raw = rawErrText(e);
  const net = (e instanceof TypeError && !(e instanceof TimeoutError)) || NETWORK_RE.test(raw) || (typeof navigator !== "undefined" && !navigator.onLine);
  return net && !raw.startsWith("No connection to Desk") ? `No connection to Desk (this device may be offline). Detail: ${raw}` : raw;
};

/** The app stopped waiting; the server may still have done it (so the caller can say where to look). */
export class TimeoutError extends Error {
  constructor(public seconds: number, what: string) {
    super(`no answer from bb after ${seconds} s (${what})`);
  }
}

/** A call with a time limit, so a hanging server shows as a failure instead of spinning forever. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((res, rej) => {
    const t = window.setTimeout(() => rej(new TimeoutError(Math.round(ms / 1000), what)), ms);
    p.then(
      (v) => (window.clearTimeout(t), res(v)),
      (e) => (window.clearTimeout(t), rej(e)),
    );
  });
}

/**
 * Loads one rpc read and keeps it current: again on every "desk-changed" signal, when the page becomes visible,
 * and every `everyMs` as a fallback. A failed read keeps the last good value and reports the error.
 */
export function useLive<T>(load: (rpc: Rpc) => Promise<T>, deps: unknown[] = [], everyMs = 20_000) {
  const rpc = useDeskRpc();
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const v = await withTimeout(load(rpc), 20_000, "reading");
      if (mine !== seq.current) return;
      setData(v);
      setError(null);
      setLoadedAt(Date.now());
    } catch (e) {
      if (mine === seq.current) setError(errText(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rpc, ...deps]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useRealtime("desk-changed", () => void reload());
  // Signals sent while the live connection was down (the phone asleep, the network gone) are lost: read again when it is back.
  const conn = useRealtimeConnectionState();
  const wasDown = useRef(false);
  useEffect(() => {
    if (conn !== "connected") wasDown.current = true;
    else if (wasDown.current) {
      wasDown.current = false;
      void reload();
    }
  }, [conn, reload]);
  // A reload asked for by the app (after a tap) reads every live view again, so the Inbox's count in the footer and
  // the Inbox itself never disagree after the user's answer, even if the server's signal is late or lost.
  useEffect(() => {
    const f = (e: Event) => (e as CustomEvent<Promise<void>[]>).detail.push(reload());
    window.addEventListener(POKE, f);
    return () => window.removeEventListener(POKE, f);
  }, [reload]);
  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === "visible" && void reload(), everyMs);
    const v = () => document.visibilityState === "visible" && void reload();
    document.addEventListener("visibilitychange", v);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", v);
    };
  }, [reload, everyMs]);
  return { data, error, loadedAt, reload: pokeLive };
}

const POKE = "desk:reload-all";
/** Reads every live view again (all useLive in the app). */
export const pokeLive = async () => {
  const all: Promise<void>[] = [];
  window.dispatchEvent(new CustomEvent(POKE, { detail: all }));
  await Promise.all(all);
};

export type { Tab, Loc } from "./route.js";
import type { Loc, Tab } from "./route.js";
/** Desk's navigation (ui/route.ts): every screen is an address, every new screen a browser history entry. */
export type DeskNav = {
  tab: Tab;
  /** Where Desk is now. */
  here: Loc;
  /** Where a tab is: now if it is the open tab, else where the user left it. Tabs render from this. */
  locOf: (t: Tab) => Loc;
  /** For a tab that isn't open: where its footer tab leads next time (the Inbox moved on to another card meanwhile). */
  remember: (l: Loc) => void;
  /** Changes the address (replace: without a new history entry, for things that aren't screens: a filter, the card on screen). */
  go: (l: Loc, opts?: { replace?: boolean }) => void;
  /** Opens a new screen (a history entry; from a sheet, it takes the sheet's entry). */
  push: (l: Loc) => void;
  /** Goes back to `l` if it is a few entries behind inside Desk, else opens it. */
  goBackTo: (l: Loc) => void;
  /** Where the on-screen ‹ leads: the entry behind if it is in this tab, else `fallback` (the screen above). */
  backTarget: (fallback: Loc) => Loc;
  /** The on-screen ‹: back if the entry behind is in this tab, else up to `fallback` (never out of Desk). */
  up: (fallback: Loc) => void;
  /** The sheet or menu open over the screen (its id), or null. Back closes it first. */
  overlay: string | null;
  openOverlay: (id: string) => void;
  /** Closes the sheet (back, if it has its own entry); `then`: the place in the same tab to show after it, without a new entry. */
  closeOverlay: (then?: Loc) => void;
  setTab: (t: Tab) => void;
  /** Open a chat in the Chat tab. */
  openChat: (threadId: string) => void;
  /** Open a task's screen in the Tasks tab. */
  openTask: (taskId: string) => void;
  /** Open the Jobs view in the Tasks tab. */
  openJobs: () => void;
  /** Show one card in the Inbox. */
  openCard: (cardId: string) => void;
  /** Width of the app, for the few places that lay out differently on a computer. */
  wide: boolean;
  chief: string;
};
export const NavContext = createContext<DeskNav | null>(null);
export function useNav(): DeskNav {
  const n = useContext(NavContext);
  if (!n) throw new Error("useNav outside the Desk app");
  return n;
}

// ------------------------------------------------------------------ the user's taps, once each
// Every tap gets a request id; the server runs an id once (src/once.ts). When the reply is lost (network error, or
// the app stopped waiting), the page asks the server what became of that id instead of guessing, and says the
// truth: nothing was sent, it went through, it failed, or it may have gone out.

/** A fresh id for one tap. A retry of the same tap uses the same id. */
export const newRequestId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/** The browser couldn't reach the server, or the reply didn't come back (the request may or may not have arrived). */
export const isNetworkError = (e: unknown) => e instanceof TypeError || NETWORK_RE.test(rawErrText(e)) || rawErrText(e).startsWith("No connection to Desk");

export type TapOutcome = "not-sent" | "maybe-sent" | "failed";
/** A tap that didn't go through, with what is known: nothing was sent / it may have gone out / it failed (server's reason). */
export class TapError extends Error {
  constructor(public outcome: TapOutcome, message: string) {
    super(message);
  }
}

type RequestState = { state: "unknown" } | { state: "running"; since: number } | { state: "cut-off"; since: number } | { state: "done"; result: unknown } | { state: "failed"; error: string };

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const whenOnline = (maxMs: number) =>
  navigator.onLine
    ? Promise.resolve()
    : new Promise<void>((res) => {
        const done = () => (window.removeEventListener("online", done), window.clearTimeout(t), res());
        const t = window.setTimeout(done, maxMs);
        window.addEventListener("online", done);
      });

/**
 * What became of a request id after its reply was lost. Retries while offline or while it is still running, up to
 * `budgetMs`; says where it stands meanwhile through `status`. Returns the result when it went through.
 */
export async function settleRequest(rpc: Rpc, requestId: string, status: (s: string | null) => void, budgetMs = 5 * 60_000): Promise<unknown> {
  const until = Date.now() + budgetMs;
  for (let i = 0; ; i++) {
    if (Date.now() > until) throw new TapError("maybe-sent", "Couldn't find out whether it arrived (no connection to Desk). It may have gone out: look in its chat before tapping again.");
    if (!navigator.onLine) {
      status("You're offline. Desk will check whether it arrived once you're back online…");
      await whenOnline(Math.max(1000, until - Date.now()));
      continue;
    }
    status("The connection dropped. Checking whether it arrived…");
    let st: RequestState;
    try {
      st = (await withTimeout(rpc.call("requestState", { requestId }), 10_000, "checking whether it arrived")) as RequestState;
    } catch (e) {
      if (isNetworkError(e) || e instanceof TimeoutError) {
        await sleep(Math.min(10_000, 1500 * (i + 1)));
        continue;
      }
      throw new TapError("maybe-sent", `Couldn't find out whether it arrived (${errText(e)}). It may have gone out: look in its chat before tapping again.`);
    }
    if (st.state === "done") return st.result;
    if (st.state === "failed") throw new TapError(/^Not sure whether/.test(st.error) ? "maybe-sent" : "failed", st.error);
    if (st.state === "unknown") throw new TapError("not-sent", "The connection dropped before Desk got it: nothing was sent.");
    if (st.state === "cut-off") throw new TapError("maybe-sent", "Desk was interrupted while sending it (restarted?). It may or may not have gone out: look in its chat before tapping again.");
    status("Still being sent…");
    await sleep(3000);
  }
}

/**
 * One tap, sent once: offline before the tap → nothing is sent (TapError not-sent). A lost reply or a time-out →
 * the server is asked what became of it (settleRequest). Any other error is the server's answer and is thrown as is.
 */
export async function tapCall<T>(rpc: Rpc, call: (requestId: string) => Promise<unknown>, opts: { ms: number; what: string; status: (s: string | null) => void; requestId?: string; settleMs?: number }): Promise<T> {
  const requestId = opts.requestId ?? newRequestId();
  if (!navigator.onLine) throw new TapError("not-sent", "You're offline: nothing was sent.");
  try {
    return (await withTimeout(call(requestId), opts.ms, opts.what)) as T;
  } catch (e) {
    if (!(isNetworkError(e) || e instanceof TimeoutError)) throw e;
    try {
      return (await settleRequest(rpc, requestId, opts.status, opts.settleMs)) as T;
    } finally {
      opts.status(null);
    }
  }
}

// ------------------------------------------------------------------ questions and answers in the user's words, kept until Desk confirms them
// A question or an answer typed in the field is kept in this browser (per card, with its request id) from the tap until Desk confirms it, so it
// isn't lost when the page closes mid-way. On the next load the Inbox asks Desk what became of it.
export type KeptAsk = { cardId: string; text: string; requestId: string; at: number; /** An answer in the user's words (else a question). */ answer?: boolean };
const ASK_KEY = "desk:ask:";
/** The same in memory, for when the browser keeps nothing. */
const asksHere = new Map<string, KeptAsk>();

/** Keeps a question being sent; returns its request id. */
export function keepAsk(cardId: string, text: string, answer = false): string {
  const requestId = newRequestId();
  const k: KeptAsk = { cardId, text, requestId, at: Date.now(), ...(answer ? { answer } : {}) };
  asksHere.set(cardId, k);
  try {
    window.localStorage.setItem(ASK_KEY + cardId, JSON.stringify(k));
  } catch {
    /* storage blocked: the question is sent anyway, only not kept across a closed page */
  }
  return requestId;
}
export function dropAsk(cardId: string) {
  asksHere.delete(cardId);
  try {
    window.localStorage.removeItem(ASK_KEY + cardId);
  } catch {
    /* nothing kept */
  }
}
export function keptAsks(): KeptAsk[] {
  const out: KeptAsk[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k?.startsWith(ASK_KEY)) continue;
      try {
        const v = JSON.parse(window.localStorage.getItem(k) ?? "null") as KeptAsk | null;
        if (v && typeof v.text === "string" && typeof v.requestId === "string") out.push(v);
      } catch {
        /* unreadable entry: skipped */
      }
    }
  } catch {
    /* storage blocked */
  }
  for (const k of asksHere.values()) if (!out.some((o) => o.cardId === k.cardId)) out.push(k);
  return out;
}
