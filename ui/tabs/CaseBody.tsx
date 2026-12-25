// One case, opened in Improve > Cases: what happened, what else was possible, what should have come out (a part the
// draft doesn't have is named as missing, never filled in), and the user's answer: right, not right, talk about it. Each can
// be undone. An answer that couldn't be saved or delivered stays on screen in red, with the user's words still in the field.
import { enterSends } from "../mouse.js";
import { Check, MessageCircle, Undo2, X } from "lucide-react";
import { useRef, useState } from "react";
import type { ImproveView } from "../../src/improve";
import { cn, ErrorLine, isLong, TooLong, when } from "../bits.js";
import { MAX_WRITTEN } from "../../src/limits.js";
import { dropSent, joined, markSent, readDraft, useDraft, useSent } from "../drafts.js";
import { SentBox } from "../SentBox.js";
import { errText, pokeLive, TapError, tapCall, useDeskRpc } from "../data.js";

export type Case = ImproveView["cases"][number];
type Verdict = NonNullable<Case["verdict"]>;
const SAID: Record<Verdict, string> = { right: "Right", "not right": "Not right", talk: "To talk about" };

/** Where a case stands, on its row: a draft is dashed and grey, an approved one filled and green. */
export function CaseSign({ c }: { c: Case }) {
  if (c.replacedBy) return <span className="shrink-0 text-xs text-muted-foreground">replaced</span>;
  const chip = "flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs";
  if (c.verdict === "right") return <span className={cn(chip, "border-emerald-600 bg-emerald-600 font-semibold text-white")}><Check className="size-3.5" />Right</span>;
  if (c.verdict === "not right") return <span className={cn(chip, "border-red-500/60 text-red-700 dark:text-red-300")}><X className="size-3.5" />Not right</span>;
  if (c.verdict === "talk") return <span className={cn(chip, "border-blue-500/60 text-blue-700 dark:text-blue-300")}><MessageCircle className="size-3.5" />Talk</span>;
  return <span className={cn(chip, "border-dashed border-muted-foreground/60 text-muted-foreground")}>Draft</span>;
}

function Part({ k, v }: { k: string; v: string | null }) {
  return (
    <div>
      <div className="text-xs font-semibold text-muted-foreground">{k}</div>
      {v ? <div className="whitespace-pre-wrap">{v}</div> : <div className="text-amber-700 dark:text-amber-300">Missing in this draft</div>}
    </div>
  );
}

export function CaseBody({ c, all, findings, onOpen, onFinding }: { c: Case; all: Case[]; findings: ImproveView["findings"]; onOpen: (id: string) => void; onFinding: (id: string) => void }) {
  const rpc = useDeskRpc();
  type Words = { asking: "not right" | "talk"; words: string };
  const key = `case:${c.id}`;
  // The field the user opened and the user's words in it are kept (ui/drafts.ts) until they are sent or the user taps Cancel.
  const [draft, setDraft] = useDraft<Words>(key);
  /** What is being sent: it stays in the field until Desk confirms it, but is no longer an unsent draft. */
  const [out, setOut] = useState<Words | null>(null);
  const [opened, setOpened] = useState<Words["asking"] | null>(null);
  const asking = (out ?? draft)?.asking ?? opened;
  const words = (out ?? draft)?.words ?? "";
  const setAsking = (a: Words["asking"] | null) => (setOpened(a), setDraft(undefined));
  const setWords = (words: string) => asking && (setOpened(asking), setDraft(words ? { asking, words } : undefined));
  const before = useSent<Words>(key, (v) => setDraft({ asking: v.asking, words: joined(v.words, readDraft<Words>(key)?.words) }));
  const [busy, setBusy] = useState<string | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const old = c.replaces ? all.find((x) => x.id === c.replaces) : undefined;

  const judge = async (verdict: Verdict | null, said = "") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(verdict ?? "undo");
    setError(null);
    before.clear();
    const mine = asking && said ? { asking, words: said } : null;
    setOut(mine);
    const requestId = mine ? markSent(key, mine) : undefined;
    try {
      await tapCall(rpc, (requestId) => rpc.call("caseJudge", { id: c.id, verdict, seen: c.verdict, ...(said.trim() ? { words: said.trim() } : {}), requestId }), { ms: 40_000, what: "saving your answer", status: setLine, requestId });
      dropSent(key);
      setAsking(null);
      await pokeLive();
    } catch (e) {
      if (mine && e instanceof TapError && e.outcome === "maybe-sent") before.unsure(mine, `Not sure it was saved: ${errText(e)}`);
      else {
        dropSent(key);
        if (mine) setDraft(mine);
        setError(`${e instanceof TapError && e.outcome === "maybe-sent" ? "Not sure it was saved" : "Not saved"}: ${errText(e)}${said.trim() ? " Your text is still here." : ""}`);
      }
      void pokeLive();
    } finally {
      inFlight.current = false;
      setOut(null);
      setBusy(null);
    }
  };
  const btn = "flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-[14px] font-semibold hover:bg-accent disabled:opacity-40";

  return (
    <div className="space-y-3">
      <Part k="What happened" v={c.situation} />
      {c.happened || c.situation ? <Part k={c.mark === "+" ? "What went right" : "Where it went wrong"} v={c.happened} /> : null}
      {c.fact ? <Part k="What decides it" v={c.fact} /> : null}
      {/* Nothing went wrong in a + case, so there another choice is extra, not missing. */}
      {c.other || c.mark === "-" ? <Part k="What else was possible" v={c.other} /> : null}
      <Part k="What should have come out" v={c.expected} />
      <div className="text-xs text-muted-foreground">{[c.moment, c.level ? `level proposed by the agent: ${c.level}` : null].filter(Boolean).join(" · ")}</div>
      {c.findings.map((id) => {
        const f = findings.find((x) => x.id === id);
        return f ? <Link key={id} onClick={() => onFinding(id)}>From the finding: {f.title}</Link> : null;
      })}
      {old ? (
        <div className="border-l-2 border-muted-foreground/40 pl-3 text-[13px] text-muted-foreground">
          New version of a case you called {old.verdict ? SAID[old.verdict].toLowerCase() : "nothing yet"}{old.words ? `: “${old.words}”` : ""}
          <Link onClick={() => onOpen(old.id)}>The old version</Link>
        </div>
      ) : null}

      {c.replacedBy ? (
        <Link onClick={() => onOpen(c.replacedBy!)}>The new version</Link>
      ) : asking ? (
        <div className="space-y-2">
          <textarea autoFocus onKeyDown={(e) => enterSends(e, () => !isLong(words, MAX_WRITTEN) && void judge(asking, words))} value={words} onChange={(e) => setWords(e.target.value)} disabled={!!busy} rows={3} placeholder={asking === "talk" ? "What about it? (optional)" : "What is off? (optional)"} aria-label={asking === "talk" ? "What about it" : "What is off"} className="block w-full resize-none rounded-xl border bg-background px-3 py-2 text-[15px] outline-none focus:border-foreground/40" />
          <TooLong text={words} max={MAX_WRITTEN} />
          <div className="flex gap-2">
            <button type="button" className={cn(btn, "flex-1")} disabled={!!busy} onClick={() => { setAsking(null); setError(null); }}>Cancel</button>
            <button type="button" className={cn(btn, "flex-1 border-blue-600 bg-blue-600 text-white hover:bg-blue-700")} disabled={!!busy || isLong(words, MAX_WRITTEN)} onClick={() => void judge(asking, words)}>{busy ? "Sending…" : asking === "talk" ? "Send" : "Not right"}</button>
          </div>
        </div>
      ) : (
        <>
          {c.verdict ? (
            <div className="flex items-center gap-2 rounded-xl bg-muted/60 py-1 pl-3 pr-1">
              <div className="min-w-0 flex-1 text-[13px]">
                <span className="font-semibold">{SAID[c.verdict]}</span>{c.verdictAt ? <span className="text-muted-foreground"> · {when(c.verdictAt)}</span> : null}
                {c.words ? <div className="whitespace-pre-wrap">“{c.words}”</div> : null}
              </div>
              <button type="button" className={cn(btn, "shrink-0 border-0")} disabled={!!busy} onClick={() => void judge(null)}><Undo2 className="size-4" />{busy === "undo" ? "Undoing…" : "Undo"}</button>
            </div>
          ) : null}
          {!c.verdict || c.verdict === "talk" ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={cn(btn, "flex-1 whitespace-nowrap")} disabled={!!busy} onClick={() => void judge("right")}><Check className="size-4 text-emerald-600" />{busy === "right" ? "Saving…" : "Right"}</button>
              <button type="button" className={cn(btn, "flex-1 whitespace-nowrap")} disabled={!!busy} onClick={() => setAsking("not right")}><X className="size-4 text-red-500" />Not right</button>
              {c.verdict ? null : <button type="button" className={cn(btn, "w-full")} disabled={!!busy} onClick={() => setAsking("talk")}><MessageCircle className="size-4 text-blue-600" />Talk about it</button>}
            </div>
          ) : null}
        </>
      )}
      {line ? <div className="text-xs text-muted-foreground">{line}</div> : null}
      <SentBox st={before.st} text={(v) => v.words} onPutBack={before.putBack} onClear={before.clear} />
      {error ? <ErrorLine>{error}</ErrorLine> : null}
    </div>
  );
}

function Link({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className="block min-h-9 text-left text-sm text-blue-600 hover:underline dark:text-blue-400">{children} ›</button>;
}
