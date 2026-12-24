// The Knowledge list, kept for the whole visit: read once ahead when Desk opens, shown at once when the tab opens, and
// read again when the files changed, the connection is back, or the user comes back to the page. Unlike useLive it doesn't
// read again on every "desk-changed" (a card or task changes nothing here), and an answer is never thrown away because
// another read started meanwhile.
import { useRealtime, useRealtimeConnectionState } from "@get-bb/plugin-sdk/app";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KTree } from "../../src/views";
import { errText, useDeskRpc, withTimeout, type Rpc } from "../data.js";

let last: KTree | null = null;
type Read = { fresh: boolean; done: Promise<KTree> };
let running: Read | null = null;
let next: Read | null = null;

/** One read at a time; one asked for while another runs starts after it (the files may have changed since). */
function read(rpc: Rpc, fresh: boolean): Promise<KTree> {
  if (running) {
    if (next) {
      next.fresh ||= fresh;
      return next.done;
    }
    const r: Read = { fresh, done: running.done.catch(() => null).then(() => ((next = null), start(rpc, r.fresh))) };
    next = r;
    return r.done;
  }
  return start(rpc, fresh);
}
function start(rpc: Rpc, fresh: boolean): Promise<KTree> {
  const done = withTimeout(rpc.call("knowledge", fresh ? { fresh } : null) as Promise<KTree>, 20_000, "reading")
    .then((t) => (last = t))
    .finally(() => (running = null));
  running = { fresh, done };
  return done;
}

/** Reads the list before the tab is opened. A failure isn't shown here: the tab reads again when it opens and says it. */
export const readAhead = (rpc: Rpc) => void (last || running || read(rpc, false).catch(() => {}));

export function useTree() {
  const rpc = useDeskRpc();
  const [data, setData] = useState<KTree | null>(last);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const reload = useCallback(
    async (fresh = false) => {
      setBusy(true);
      try {
        // Opened while the read-ahead is still under way: its answer is the one to wait for.
        const t = await (!last && running && !fresh ? running.done : read(rpc, fresh));
        if (alive.current) (setData(t), setError(null));
      } catch (e) {
        if (alive.current) setError(errText(e));
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [rpc],
  );
  useEffect(() => {
    alive.current = true;
    void reload();
    const again = () => document.visibilityState === "visible" && void reload();
    const t = window.setInterval(again, 5 * 60_000);
    document.addEventListener("visibilitychange", again);
    return () => {
      alive.current = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", again);
    };
  }, [reload]);
  useRealtime("knowledge-changed", () => void reload());
  const conn = useRealtimeConnectionState();
  const wasDown = useRef(false);
  useEffect(() => {
    if (conn !== "connected") wasDown.current = true;
    else if (wasDown.current) {
      wasDown.current = false;
      void reload();
    }
  }, [conn, reload]);
  return { data, error, busy, reload };
}
