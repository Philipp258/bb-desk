// Usage: where the tokens went. On top how full the providers say their limits are; then a stretch of time as columns
// (a tap on one, or on a moment a limit was full, narrows the lists to it); then which tasks, chats and jobs it was.
// Counted and weighed in src/usage.ts. What Desk can't know is said here, never shown as zero.
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Info, ListChecks, Loader2, MessageCircle, Repeat, Star, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { LimitView, Range, SourceView, UsageRow, UsageView } from "../../src/usage";
import { ago, cn, ErrorLine, Note } from "../bits.js";
import { useLive, useNav } from "../data.js";
import { clock, day, model, moment, percent, tokens, UsageTitle } from "./words.js";

const RANGE: [Range, string][] = [["window", "5 hours"], ["today", "Today"], ["7", "7 days"], ["30", "30 days"]];
const BY = [["tasks", "Tasks"], ["chats", "Chats"], ["jobs", "Jobs"]] as const;
type By = (typeof BY)[number][0];

export function UsageScreen({ params, onChange, onBack }: { params: Record<string, string>; onChange: (p: Record<string, string>) => void; onBack: () => void }) {
  const range = (RANGE.some(([r]) => r === params.usage) ? params.usage : "today") as Range;
  const by = (BY.some(([b]) => b === params.by) ? params.by : "tasks") as By;
  const src = params.src === "grok" || params.src === "claude" ? params.src : undefined;
  const m = /^(\d+)-(\d+)$/.exec(params.part ?? "");
  const part = m ? { from: Number(m[1]), to: Number(m[2]) } : null;
  const [info, setInfo] = useState(false);
  const u = useLive((r) => r.call("usage", { ...(src ? { source: src } : {}), range, part }) as Promise<UsageView>, [src, range, params.part], 30_000);
  const d = u.data;
  // While another stretch is being read, the old numbers stay, dimmed: they are not those of the new choice.
  const stale = !!d && (d.range !== range && !(range === "window" && d.source === "grok") || (src !== undefined && d.source !== src) || (d.part?.from ?? 0) !== (part?.from ?? 0) || (d.part?.to ?? 0) !== (part?.to ?? 0));
  const setPart = (p: { from: number; to: number } | null) => onChange({ part: p && !(part && p.from === part.from && p.to === part.to) ? `${p.from}-${p.to}` : "" });
  const source = d?.sources.find((s) => s.id === d.source);
  const window5 = source?.id !== "grok";
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background" role="dialog" aria-label={UsageTitle}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-1.5">
        <button type="button" onClick={onBack} aria-label="Back" className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-accent">
          <ChevronLeft className="size-5" />
        </button>
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{UsageTitle}</span>
        {(d && (stale || d.counting)) || (!d && !u.error) ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="reading" /> : null}
        <button type="button" onClick={() => setInfo(!info)} aria-expanded={info} aria-label="How this is counted" className={cn("flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-accent", info && "bg-accent")}>
          <Info className="size-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-2xl pb-8">
          {info ? <How /> : null}
          {u.error ? <ErrorLine className="mx-3 mt-3">{d ? "Not up to date: " : "Usage couldn't be read: "}{u.error}</ErrorLine> : null}
          {d ? (
            <>
              <section aria-label="Limits" className="space-y-4 px-4 pb-1 pt-4">
                {d.sources.map((s) => <Limits key={s.id} s={s} now={d.now} />)}
                {!d.sources.length && !d.counting ? <Note>No use of Claude or Grok found on this computer.</Note> : null}
              </section>
              <div className="flex flex-wrap items-center gap-2 px-3 pt-4">
                {d.sources.length > 1 ? (
                  <Choice label="Provider" value={d.source} options={d.sources.map((s) => [s.id, s.name] as const)} onPick={(v) => onChange({ src: v, part: "" })} />
                ) : null}
                <Choice label="Time" value={d.range === range || stale ? range : d.range} options={window5 ? RANGE : RANGE.slice(1)} onPick={(v) => onChange({ usage: v, part: "" })} />
              </div>
              <div className={cn(stale && "opacity-50")} aria-busy={stale}>
                <Head d={d} onClear={() => setPart(null)} />
                <Columns d={d} onPick={setPart} />
                {d.full.length ? (
                  <div className="flex items-center gap-1.5 overflow-x-auto px-4 pb-1 pt-2 [scrollbar-width:none]" role="group" aria-label="When a limit was full">
                    <span className="flex shrink-0 items-center gap-1 text-[13px] text-muted-foreground"><AlertTriangle className="size-3.5 text-red-600 dark:text-red-400" aria-hidden /> Limit full</span>
                    {[...d.full].reverse().map((f) => {
                      const on = part?.from === f.from && part.to === f.at;
                      const short = f.resets - f.at < 86_400_000;
                      return (
                        <button key={`${f.kind}${f.resets}`} type="button" aria-pressed={on} onClick={() => setPart({ from: f.from, to: f.at })} className={cn("min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-[13px] tabular-nums hover:bg-accent", on && "border-foreground/50 bg-accent font-semibold")}>
                          {f.kind === "five_hour" ? "" : `${f.label}: `}{d.range === "today" || d.range === "window" ? "" : `${d.range === "7" ? new Date(f.at).toLocaleDateString("en-GB", { weekday: "short" }) : day(f.at)} `}{clock(f.at)}–{short ? clock(f.resets) : day(f.resets)}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {source?.readError ? <ErrorLine className="mx-3 mt-3">{source.name}'s files couldn't be read, so newer use is missing: {source.readError}</ErrorLine> : null}
                <div className="px-3 pt-5">
                  <Choice label="Split by" value={by} options={BY} onPick={(v) => onChange({ by: v })} />
                </div>
                <List d={d} by={by} />
                <Gaps d={d} />
              </div>
              <Services d={d} />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full rounded-full bg-muted p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => v !== value && onPick(v)} className={cn("h-9 whitespace-nowrap rounded-full px-3 text-sm", v === value ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Limits({ s, now }: { s: SourceView; now: number }) {
  const at = s.limits.length ? Math.max(...s.limits.map((l) => l.at)) : null;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[15px] font-semibold">{s.name}</span>
        {at ? <span className="text-xs text-muted-foreground">{now - at < 90_000 ? "read just now" : `read ${ago(at)} ago`}</span> : null}
      </div>
      {s.limits.map((l) => <Meter key={l.kind} l={l} now={now} />)}
      {s.limitError ? <div className="mt-1.5 text-[13px] text-destructive">{s.limits.length ? "Couldn't be read again: " : "Limit couldn't be read: "}{s.limitError}</div> : null}
      {s.limitNote && !s.limitError ? <Note className="mt-1.5">Limit {s.limitNote}.</Note> : null}
    </div>
  );
}
function Meter({ l, now }: { l: LimitView; now: number }) {
  const p = l.used === null ? null : Math.round(l.used * 100);
  const full = p !== null && p >= 100;
  return (
    <div className="mt-1.5 grid grid-cols-[4rem_1fr_2.75rem] items-center gap-x-2 text-[13px]">
      <span>{l.label}</span>
      <span role="meter" aria-label={`${l.label} used`} aria-valuenow={p ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-valuetext={p === null ? "not known" : `${p}%`} className="h-2 overflow-hidden rounded-full bg-muted">
        {p ? <span className={cn("block h-full rounded-full", full ? "bg-red-600 dark:bg-red-500" : "bg-blue-600 dark:bg-blue-500")} style={{ width: `${Math.min(100, Math.max(1.5, p))}%` }} /> : null}
      </span>
      <span className={cn("text-right font-semibold tabular-nums", full && "text-red-600 dark:text-red-400")}>{p === null ? "–" : `${p}%`}</span>
      <span className="col-start-2 col-span-2 text-xs text-muted-foreground">
        {l.ended ? `ended ${moment(l.resets!, now)}, nothing read since` : `${full ? "full, " : ""}${l.resets ? `resets ${moment(l.resets, now)}` : ""}`}
      </span>
    </div>
  );
}

/** What the lists below are about: the stretch in words, its tokens, and a way back from a part the user tapped. */
function Head({ d, onClear }: { d: UsageView; onClear: () => void }) {
  const t = d.total;
  const f = d.part && d.full.find((x) => x.from === d.part!.from && x.at === d.part!.to);
  const oneDay = d.part && d.part.to - d.part.from > 20 * 3_600_000 && d.part.to - d.part.from < 26 * 3_600_000;
  const what = d.part
    ? f ? `${day(f.at, true)}, ${clock(d.part.from)}–${clock(d.part.to)}, until it was full` : oneDay ? day(d.part.from, true) : `${day(d.part.from, true)}, ${clock(d.part.from)}–${clock(d.part.to)}`
    : d.range === "window" ? `Since ${clock(d.from)}` : d.range === "today" ? "Today" : `Since ${day(d.from)}`;
  return (
    <div className="flex items-start gap-2 px-4 pt-4">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-muted-foreground">{what}</div>
        <div className="text-[26px] font-semibold leading-tight">{tokens(t.total)} <span className="text-[15px] font-normal">tokens</span></div>
        {t.total ? <div className="text-[13px] text-muted-foreground">{percent(t.reread, t.total)} of them read again from memory, {tokens(t.written)} written</div> : null}
      </div>
      {d.part ? (
        <button type="button" onClick={onClear} className="flex min-h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-[13px] hover:bg-accent">
          <X className="size-3.5" /> Show all
        </button>
      ) : null}
    </div>
  );
}

function Columns({ d, onPick }: { d: UsageView; onPick: (p: { from: number; to: number }) => void }) {
  const max = Math.max(...d.buckets.map((b) => b.weight), 0);
  const n = d.buckets.length;
  const every = n <= 10 ? (n === 10 ? 2 : 1) : n === 30 ? 7 : 6;
  const daily = d.range === "7" || d.range === "30";
  if (!max) return <div className="px-4 py-6 text-sm text-muted-foreground">Nothing used.</div>;
  return (
    <div className="px-4 pt-3">
      <div className="flex h-28 items-stretch border-b">
        {d.buckets.map((b) => {
          const on = !!d.part && b.from < d.part.to && b.to > d.part.from;
          const full = d.full.some((f) => f.at >= b.from && f.at < b.to);
          const name = daily ? day(b.from, true) : `${clock(b.from)}–${clock(b.to)}`;
          return (
            <button key={b.from} type="button" disabled={!b.total} onClick={() => onPick({ from: b.from, to: b.to })} aria-pressed={on} title={`${name}: ${tokens(b.total)} tokens`} aria-label={`${name}: ${tokens(b.total)} tokens${full ? ", a limit was full" : ""}`} className="group flex min-w-0 flex-1 flex-col items-center justify-end px-px">
              {full ? <AlertTriangle className={cn("mb-0.5 shrink-0 text-red-600 dark:text-red-400", n > 20 ? "size-2.5" : "size-3.5")} aria-hidden /> : null}
              <span className={cn("block w-full max-w-6 rounded-t bg-blue-600 group-hover:opacity-80 dark:bg-blue-500", d.part && !on && "opacity-35")} style={{ height: b.weight ? `max(2px, ${(b.weight / max) * 82}%)` : 0 }} />
            </button>
          );
        })}
      </div>
      <div className="flex text-[11px] text-muted-foreground" aria-hidden>
        {d.buckets.map((b, i) => (
          <span key={b.from} className="relative h-4 min-w-0 flex-1">
            {i % every === 0 ? <span className={cn("absolute top-0.5 whitespace-nowrap tabular-nums", n <= 7 ? "left-1/2 -translate-x-1/2" : i >= n - 2 ? "right-0" : "left-0")}>{daily ? (n <= 7 ? new Date(b.from).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }) : day(b.from)) : clock(b.from)}</span> : null}
          </span>
        ))}
      </div>
    </div>
  );
}

function List({ d, by }: { d: UsageView; by: By }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const list = d[by];
  const max = list[0]?.weight || 1;
  const rows = all ? list : list.slice(0, 15);
  const left = d.more[by];
  const hidden = list.length - rows.length;
  const sum = list.reduce((s, r) => s + r.weight, 0) + left.weight;
  const rest = d.total.weight - sum;
  return (
    <div className="pt-1">
      {rows.map((r) => <Row key={r.key} r={r} max={max} whole={d.total.weight} open={open === r.key} onToggle={() => setOpen(open === r.key ? null : r.key)} />)}
      {list.length > rows.length ? (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 w-full px-4 text-left text-sm text-muted-foreground hover:bg-accent/50">
          {hidden + left.rows} more, together {percent(list.slice(rows.length).reduce((s, r) => s + r.weight, 0) + left.weight, d.total.weight)}
        </button>
      ) : null}
      {!hidden && left.rows ? <div className="px-4 py-2 text-[13px] text-muted-foreground">{left.rows} smaller ones, together {percent(left.weight, d.total.weight)}</div> : null}
      {!list.length && d.total.total ? <div className="px-4 py-4 text-sm text-muted-foreground">{by === "jobs" ? "No regular job started a chat in this time." : "Nothing here."}</div> : null}
      {list.length && rest > d.total.weight * 0.005 ? <div className="px-4 py-2 text-[13px] text-muted-foreground">{by === "jobs" ? "Everything else" : "Regular jobs"}: {percent(rest, d.total.weight)}</div> : null}
    </div>
  );
}
const ICON: Record<UsageRow["kind"], ReactNode> = {
  chief: <Star className="size-3.5 fill-current text-amber-500" aria-label="the chief" />,
  task: <ListChecks className="size-3.5" aria-hidden />, none: <MessageCircle className="size-3.5" aria-hidden />, chat: <MessageCircle className="size-3.5" aria-hidden />,
  job: <Repeat className="size-3.5" aria-hidden />, outside: null,
};
function Row({ r, max, whole, open, onToggle }: { r: UsageRow; max: number; whole: number; open: boolean; onToggle: () => void }) {
  const nav = useNav();
  const facts = [
    [tokens(r.total), "tokens"], [tokens(r.reread), "read again"], [tokens(r.written), "written"], [r.calls.toLocaleString("en-GB"), "model calls"],
  ];
  return (
    <div className={cn(open && "bg-accent/30")}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="block w-full px-4 py-2 text-left hover:bg-accent/50">
        <span className="flex items-start gap-1.5 text-[15px] leading-snug">
          {ICON[r.kind] ? <span className="mt-[3px] shrink-0 text-muted-foreground">{ICON[r.kind]}</span> : null}
          <span className={cn("min-w-0 flex-1", !open && "line-clamp-2")}>{r.title}</span>
          {r.kind === "job" ? <span className="shrink-0 text-[13px] text-muted-foreground">{r.runs}×</span> : null}
          <span className="w-11 shrink-0 text-right font-semibold tabular-nums">{percent(r.weight, whole)}</span>
          <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </span>
        <span className="mr-[4.5rem] mt-1.5 block h-1.5"><span className="block h-full rounded-r-full bg-blue-600 dark:bg-blue-500" style={{ width: `${Math.max(0.7, (r.weight / max) * 100)}%` }} /></span>
      </button>
      {open ? (
        <div className="space-y-3 px-4 pb-3 pt-1 text-[13px]">
          <div className="grid grid-cols-4 gap-2">
            {facts.map(([v, k]) => (
              <span key={k}>
                <span className="block text-sm font-medium tabular-nums">{v}</span>
                <span className="text-xs text-muted-foreground">{k}</span>
              </span>
            ))}
          </div>
          <div className="text-muted-foreground">
            {r.models.slice(0, 4).map((m) => `${model(m.model)} ${percent(m.weight, r.weight)}`).join(" · ")}
            {r.helpers > 0 ? ` · ${percent(r.helpers, r.weight)} by helpers it started` : ""}
          </div>
          {r.chats.length && !(r.kind === "job") ? (
            <div>
              {r.chats.map((c) =>
                r.kind === "outside" ? (
                  <div key={c.id} className="flex min-h-8 items-center gap-2"><span className="min-w-0 flex-1 truncate">{c.title}</span><span className="tabular-nums text-muted-foreground">{percent(c.weight, whole)}</span></div>
                ) : (
                  <button key={c.id} type="button" onClick={() => nav.openChat(c.id)} className="flex min-h-11 w-full items-center gap-2 border-t text-left hover:bg-accent/50">
                    <span className="min-w-0 flex-1 truncate">{c.title}</span><span className="tabular-nums text-muted-foreground">{percent(c.weight, whole)}</span><ChevronRight className="size-4 text-muted-foreground" />
                  </button>
                ),
              )}
              {r.runs > r.chats.length ? <div className="pt-1 text-muted-foreground">and {r.runs - r.chats.length} smaller ones</div> : null}
            </div>
          ) : null}
          {(r.chat && r.kind !== "none") || r.task ? (
            <div className="flex flex-wrap gap-2">
              {r.chat ? <Open onClick={() => nav.openChat(r.chat!)}>Open the chat</Open> : null}
              {r.task ? <Open onClick={() => nav.openTask(r.task!)}>Open its task</Open> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
const Open = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="flex min-h-9 items-center gap-0.5 rounded-full border bg-background px-3 text-foreground hover:bg-accent">
    {children} <ChevronRight className="size-3.5" />
  </button>
);

/** What isn't in the numbers above, for this stretch of time. */
function Gaps({ d }: { d: UsageView }) {
  const from = d.part?.from ?? d.from;
  const lines = [
    d.counting ? "Still counting older files: the numbers will grow." : null,
    d.known && d.known - from > 86_400_000 ? `Nothing is known from before ${day(d.known)}.` : null,
    d.uncounted > 0 && !d.counting ? `${d.uncounted} chat${d.uncounted === 1 ? "" : "s"} worked in this time but left no token numbers on this computer.` : null,
    ...d.unpriced.map((x) => `${tokens(x.total)} tokens of ${model(x.model)} have no known price and count as 0% in the shares.`),
  ].filter(Boolean);
  if (!lines.length) return null;
  return <div className="space-y-1 px-4 pt-3 text-[13px] text-amber-700 dark:text-amber-300">{lines.map((l) => <div key={l}>{l}</div>)}</div>;
}

function Services({ d }: { d: UsageView }) {
  if (!d.services.length) return null;
  return (
    <section className="px-4 pt-7">
      <h2 className="text-[15px] font-semibold">Paid per use</h2>
      <div className="mt-1 divide-y">
        {d.services.map((s) => (
          <div key={s.name} className="py-2 text-[13px]">
            <div className="text-sm">{s.name}</div>
            {s.lines.map((l) => <div key={l} className="text-muted-foreground">{l}</div>)}
            {s.error ? <div className="text-destructive">{s.error}</div> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

function How() {
  return (
    <div className="mx-3 mt-3 space-y-2 rounded-lg border bg-card px-3 py-3 text-[13px] leading-relaxed">
      <p><b>The limits</b> are what Claude and Grok report themselves. Desk asks while chats are working, at most every few minutes.</p>
      <p><b>Tokens</b> are counted from the files Claude Code and Grok keep of every call on this computer.</p>
      <p><b>The percentages and columns are an estimate.</b> With every step a chat reads its whole conversation again. That makes up most tokens, but each costs little; a written token costs a lot. So tokens are weighed by the providers' price lists. Neither provider says how its limits really count.</p>
      <p><b>Not in here:</b> use of the same subscription elsewhere, in the Claude or Grok app or on another computer. It fills the same limits, so they can be fuller than the lists explain.</p>
      <p><b>Outside your chats</b> is what scripts and tests used without a chat.</p>
    </div>
  );
}
