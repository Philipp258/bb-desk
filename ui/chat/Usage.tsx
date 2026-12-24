// Usage: how many tokens each chat and job used, today and in the last 7 days, most first. Counted from Claude Code's
// own session files (src/usage.ts), never estimated; what isn't counted is said.
import { ChevronRight, CircleSlash2, Loader2, Repeat } from "lucide-react";
import { useState } from "react";
import type { UsageView } from "../../src/usage";
import { cn, ErrorLine, Note } from "../bits.js";
import { useLive } from "../data.js";

/** 1,234,567 → "1.2 M". */
const n = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)} B` : v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)} M` : v >= 1e3 ? `${Math.round(v / 1e3)} k` : String(v));

export function Usage({ onOpen }: { onOpen: (id: string) => void }) {
  const [days, setDays] = useState<0 | 7>(0);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const u = useLive((r) => r.call("usage", { days }) as Promise<UsageView>, [days], 30_000);
  const d = u.data;
  const max = d?.rows[0]?.total ?? 1;
  const rows = d ? (all ? d.rows : d.rows.slice(0, 40)) : [];
  return (
    <div>
      <div className="flex items-center gap-1 px-3 py-2">
        {([[0, "Today"], [7, "7 days"]] as const).map(([v, label]) => (
          <button key={v} type="button" aria-pressed={days === v} onClick={() => setDays(v)} className={cn("h-9 rounded-full border px-3 text-sm", days === v ? "border-foreground/50 font-semibold" : "border-transparent text-muted-foreground hover:bg-accent/50")}>
            {label}
          </button>
        ))}
        <span className="flex-1" />
        {d?.reading ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="reading" /> : null}
        {d ? <span className="text-sm font-semibold tabular-nums">{n(d.total)} tokens</span> : null}
      </div>
      {u.error ? <ErrorLine className="mx-3 mb-2">Usage couldn't be read: {u.error}</ErrorLine> : null}
      {d?.error ? <ErrorLine className="mx-3 mb-2">Not up to date{d.readAt ? ` (last read ${new Date(d.readAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })})` : ""}: {d.error}</ErrorLine> : null}
      {d && (d.leftBytes > 0 || !d.readAt || d.unread > 0) && !d.error ? <Note className="px-4 pb-2">Still counting, numbers will grow.</Note> : null}
      {!d && !u.error ? <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" aria-label="Loading" /> : null}
      {rows.map((r) => (
        <div key={r.key}>
          <button type="button" aria-expanded={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)} className="block w-full px-4 py-2 text-left hover:bg-accent/50">
            <span className="flex items-center gap-1.5 text-[15px]">
              {r.kind === "job" ? <Repeat className="size-3.5 shrink-0 text-muted-foreground" aria-label="job" /> : null}
              <span className="min-w-0 flex-1 truncate">{r.title}</span>
              {r.kind === "job" ? <span className="text-xs text-muted-foreground">{r.runs}×</span> : null}
              <span className="shrink-0 text-sm tabular-nums">{n(r.total)}</span>
            </span>
            <span className="mt-1 block h-1 rounded-full bg-blue-500/70" style={{ width: `${Math.max(1, (r.total / max) * 100)}%` }} />
          </button>
          {open === r.key ? (
            <div className="flex items-end gap-4 px-4 pb-2 text-xs text-muted-foreground">
              {([["new", r.fresh], ["reread", r.reread], ["written", r.written]] as const).map(([k, v]) => (
                <span key={k}>
                  <span className="block text-sm tabular-nums text-foreground">{n(v)}</span>
                  {k}
                </span>
              ))}
              <span className="flex-1" />
              {r.kind === "chat" && r.chat ? (
                <button type="button" onClick={() => onOpen(r.chat!)} className="flex min-h-9 items-center rounded-full border px-3 text-foreground hover:bg-accent">
                  Open <ChevronRight className="size-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
      {d && d.rows.length > rows.length ? (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 w-full px-4 text-left text-sm text-muted-foreground hover:bg-accent/50">
          +{d.rows.length - rows.length}
        </button>
      ) : null}
      {d && !d.rows.length && d.readAt ? <div className="px-4 py-6 text-sm text-muted-foreground">Nothing used.</div> : null}
      {d && d.uncounted > 0 && !d.leftBytes && !d.unread ? (
        <Note className="flex items-center gap-1.5 px-4 py-2">
          <CircleSlash2 className="size-3.5" /> {d.uncounted} chat{d.uncounted === 1 ? "" : "s"} not counted (no session file on this server)
        </Note>
      ) : null}
    </div>
  );
}
