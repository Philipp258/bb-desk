// Reply buttons inside an agent's message: the agent ends its reply with
//   ::reply{options="Apply|Skip|Show me the text first"}
// and bb draws one button per option here (bb's own chat view and the chat in Desk). A tap sends the
// button's text into the thread as a normal message from the user, queued if the agent is busy. Nothing waits meanwhile:
// the thread is idle and holds no slot, and the buttons never expire. Which option the user sent is kept on the thread
// itself (this plugin's metadata, one key per message: "reply:<message id>"), so the buttons show it after a reload.
import { useSdk, type PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { readMerged } from "./legacy.js";

const MAX_OPTIONS = 8;
const MAX_LABEL = 120;

/** Options from the directive: trimmed, unique, at most 8. Labels that would run as a command are refused. */
export function parseOptions(raw: string | undefined): { options: string[]; dropped: number; refused: boolean } {
  const all = [...new Set((raw ?? "").split("|").map((s) => s.trim()).filter(Boolean))];
  const refused = all.some((s) => s.startsWith("/") || s.startsWith("$"));
  return { options: all.slice(0, MAX_OPTIONS).map((s) => (s.length > MAX_LABEL ? s.slice(0, MAX_LABEL) : s)), dropped: Math.max(0, all.length - MAX_OPTIONS), refused };
}

type Mark = { text: string; at: string; queued?: boolean };
/** Stored per message: everything sent from its buttons, in order (an old single mark is read as a list of one). */
const asList = (v: unknown): Mark[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []).filter((m): m is Mark => !!m && typeof (m as Mark).text === "string");

export function ReplyButtons({ attributes, message, source }: PluginMessageDirectiveProps) {
  const sdk = useSdk();
  const { options, dropped, refused } = parseOptions(attributes.options);
  const metaKey = `reply:${message.id}`;
  const [sent, setSent] = useState<Mark[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    readMerged(sdk, message.threadId)
      .then((m) => {
        if (!gone)
          setSent((mine) => {
            const stored = asList((m as Record<string, unknown>)[metaKey]);
            const seen = new Set(stored.map((x) => x.at + x.text));
            return [...stored, ...mine.filter((x) => !seen.has(x.at + x.text))];
          });
      })
      .catch((e) => !gone && setWarn(`Couldn't check whether you already answered: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      gone = true;
    };
  }, [sdk, message.threadId, metaKey]);

  // Nothing usable, or a label that would run as a command: show the line as written.
  if (!options.length || refused) return <code className="text-xs">{source}</code>;

  const send = async (text: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSending(text);
    setError(null);
    setWarn(null);
    try {
      const r = (await withTimeout(sdk.threads.send({ threadId: message.threadId, input: [{ type: "text", text, mentions: [] }], mode: "queue-if-active" }), 30_000)) as { delivery?: string };
      const mark: Mark = { text, at: new Date().toISOString(), ...(r?.delivery === "queued" ? { queued: true } : {}) };
      let list = [...sent, mark];
      setSent(list);
      try {
        // Read again before writing, so a send from another view (bb's thread view) isn't overwritten.
        const now = asList(((await withTimeout(readMerged(sdk, message.threadId), 15_000)) as Record<string, unknown>)[metaKey]);
        const seen = new Set(now.map((m) => m.at + m.text));
        list = [...now, ...list.filter((m) => !seen.has(m.at + m.text))].sort((a, b) => a.at.localeCompare(b.at));
        setSent(list);
        await withTimeout(sdk.threads.updatePluginMetadata({ threadId: message.threadId, set: { [metaKey]: list } }), 15_000);
      } catch (e) {
        setWarn(`Sent, but couldn't save the "Sent" mark (${e instanceof Error ? e.message : String(e)}); after a reload it won't show.`);
      }
    } catch (e) {
      setError(`Couldn't confirm the send: ${e instanceof Error ? e.message : String(e)}. Look in the chat before tapping again.`);
    } finally {
      inFlight.current = false;
      setBusy(false);
      setSending(null);
    }
  };

  return (
    <div className="my-3 flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            disabled={busy || sent.some((m) => m.text === o)}
            onClick={() => void send(o)}
            className={
              "min-h-11 max-w-full rounded-xl border px-4 py-2 text-left text-[15px] font-semibold leading-snug sm:min-h-9 sm:text-sm " +
              (sending === o || sent.some((m) => m.text === o) ? "border-foreground bg-foreground text-background" : sent.length || sending ? "bg-background text-muted-foreground hover:bg-accent disabled:opacity-60" : "border-foreground/40 bg-background hover:bg-accent disabled:opacity-60")
            }
          >
            {sent.some((m) => m.text === o) ? "✓ " : ""}
            {o}
          </button>
        ))}
      </div>
      {dropped ? <div className="text-xs text-muted-foreground">{dropped} more option{dropped === 1 ? "" : "s"} in the line above aren't shown as buttons.</div> : null}
      {sending ? <div className="text-xs text-muted-foreground">Sending “{sending}”…</div> : null}
      {sent.length && !sending ? (
        <div className="text-xs text-muted-foreground">
          ✓ Sent {sent.map((m) => `“${m.text}”`).join(", then ")}
          {sent[sent.length - 1]!.queued ? " (queued: goes in when the agent's current turn ends)" : ""}. Tapping another option sends another message.
        </div>
      ) : null}
      {warn ? <div className="text-xs text-amber-700 dark:text-amber-300">{warn}</div> : null}
      {error ? <div className="text-xs text-destructive">{error}</div> : null}
    </div>
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((res, rej) => {
    const t = window.setTimeout(() => rej(new Error(`no answer from bb after ${ms / 1000} s`)), ms);
    p.then(
      (v) => (window.clearTimeout(t), res(v)),
      (e) => (window.clearTimeout(t), rej(e)),
    );
  });
}
