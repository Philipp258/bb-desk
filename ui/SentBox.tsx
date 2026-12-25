// What became of a text that was being sent when the page closed (ui/drafts.ts), next to the field it came from.
import { AlertBox, ErrorLine } from "./bits.js";
import type { SentState } from "./drafts.js";

const cut = (s: string) => (s.length > 90 ? `${s.slice(0, 89)}…` : s);
export function SentBox<T>({ st, text, onPutBack, onClear }: { st: SentState<T> | null; text: (v: T) => string; onPutBack: () => void; onClear: () => void }) {
  if (!st) return null;
  const t = text(st.v);
  if (st.state === "checking") return <div role="status" className="mt-2 text-xs text-muted-foreground">Checking whether “{cut(t)}” arrived…</div>;
  if (st.state === "arrived") return <div role="status" className="mt-2 text-xs text-muted-foreground">✓ Arrived: “{cut(t)}”</div>;
  if (st.state === "back") return <ErrorLine className="mt-2">Not sent, it is back in the field. {st.why}</ErrorLine>;
  return (
    <AlertBox className="mt-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
      <div>{st.why}</div>
      <div className="mt-1.5 max-h-40 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-background/60 px-3 py-2">{t}</div>
      <div className="mt-2 flex gap-2">
        <button type="button" className="min-h-10 flex-1 rounded-full border border-foreground/40 px-3 font-semibold hover:bg-accent" onClick={onClear}>
          It arrived
        </button>
        <button type="button" className="min-h-10 flex-1 rounded-full border border-foreground/40 px-3 font-semibold hover:bg-accent" onClick={onPutBack}>
          Back in the field
        </button>
      </div>
    </AlertBox>
  );
}
