// The voice app: is it all right, what failed (and did it go through), how long its steps take, which speech model is
// how fast. The numbers come from the app itself (src/voice.ts). Everything opens in place, down to the single event.
import { AlertTriangle, AudioLines, BrainCircuit, Cable, Check, ChevronDown, ChevronRight, CircleHelp, CloudUpload, HeartPulse, Hourglass, Laptop, Loader2, MessageCircle, Mic, Network, Phone, Send, ShieldCheck, Signal, Smartphone, Trash2, Wifi, WifiOff, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ChiefPart, SpeedCell, VoiceDevice, VoiceFilter, VoiceProblem, VoiceRow, VoiceStep, VoiceView } from "../../src/voice";
import { ago, cn, ErrorLine, Note, when } from "../bits.js";
import { chain, type ChainRow, dur, messageWords, PROBLEM, verdict, waitingWords } from "./voiceWords.js";
import { errText, useDeskRpc, useLive, withTimeout } from "../data.js";

const RED = "text-red-600 dark:text-red-400";
const AMBER = "text-amber-700 dark:text-amber-300";
const GREEN = "text-green-700 dark:text-green-400";

const size = (b: number) => (b < 1000 ? `${b} B` : b < 1e6 ? `${Math.round(b / 1e3)} kB` : `${(b / 1e6).toFixed(1)} MB`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const agoWords = (t: number) => (ago(t) === "just now" ? "just now" : `${ago(t)} ago`);
/** "google/gemini-3-flash" → "gemini-3-flash" (the full name is in each event). */
const modelName = (m: string) => m.split("/").pop() || m;

const NET: Record<string, [LucideIcon, string]> = { mobile: [Signal, "mobile"], wifi: [Wifi, "wifi"], ethernet: [Cable, "cable"], vpn: [ShieldCheck, "vpn"], none: [WifiOff, "no network"], other: [Network, "other network"] };
function NetSign({ net }: { net: string | null }) {
  const [I, label] = NET[net ?? "other"] ?? NET.other!;
  return <I role="img" aria-label={label} className="size-3.5 shrink-0 text-muted-foreground" />;
}

const Pills = <T extends string | number>({ value, set, items }: { value: T; set: (v: T) => void; items: readonly (readonly [T, string])[] }) => (
  <>
    {items.map(([v, label]) => (
      <button key={v} type="button" aria-pressed={value === v} onClick={() => set(v)} className={cn("h-9 rounded-full border px-3 text-sm", value === v ? "border-foreground/50 font-semibold" : "border-transparent text-muted-foreground hover:bg-accent/50")}>
        {label}
      </button>
    ))}
  </>
);
const Head = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="flex items-end gap-3 px-4 pb-1 pt-5 text-xs text-muted-foreground">
    <h3 className="flex-1 font-semibold">{children}</h3>
    {right}
  </div>
);
const Chevron = ({ open }: { open: boolean }) => (open ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />);

export function VoiceApp() {
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [open, setOpen] = useState<string | null>(null);
  const live = useLive((r) => r.call("voice", { days }) as Promise<VoiceView>, [days]);
  const d = live.data;
  const toggle = (k: string) => setOpen(open === k ? null : k);
  if (!d)
    return live.error ? <ErrorLine className="mx-3 my-2">The voice app's data couldn't be read: {live.error}</ErrorLine> : <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" aria-label="Loading" />;
  const errors = (
    <>
      {live.error ? <ErrorLine closeKey={live.error} className="mx-3 mb-2">Not up to date{live.loadedAt ? ` (read ${agoWords(live.loadedAt)})` : ""}: {live.error}</ErrorLine> : null}
      {d.intakeError ? <ErrorLine className="mx-3 mb-2">{d.intakeError}</ErrorLine> : null}
      {d.chiefError ? <ErrorLine className="mx-3 mb-2">{d.chiefError}</ErrorLine> : null}
      {d.tellError ? <ErrorLine className="mx-3 mb-2">{d.tellError}</ErrorLine> : null}
    </>
  );
  const period = (
    <div className="flex items-center gap-1 px-3 pt-3">
      <Pills value={days} set={setDays} items={[[1, "24 h"], [7, "7 days"], [30, "30 days"]]} />
    </div>
  );
  const head = <Head right={<><span className="w-16 text-right">typical</span><span className="w-20 text-right">slowest</span><span className="w-4" /></>}>How long</Head>;
  const chief = <Chief parts={d.chief} behind={d.chiefBehind && !d.chiefError} few={d.few} since={d.since} open={open === "chief"} onTap={() => toggle("chief")} />;
  if (!d.devices.length)
    return (
      <div className="pt-2">
        {errors}
        <div className="flex flex-col items-center gap-2 px-8 py-12 text-center text-sm text-muted-foreground">
          <AudioLines className="size-7" />
          <span className="text-[15px] font-medium text-foreground">No data yet</span>
          The app sends it from its next version on.
        </div>
        {period}
        {head}
        {chief}
      </div>
    );
  const problems = d.problems;
  return (
    <div>
      {errors}
      <Verdict d={d} />
      <div className="mx-3 rounded-xl border bg-card py-1">
        {d.devices.map((x) => (
          <Device key={x.id} x={x} since={d.since} open={open === x.id} onTap={() => toggle(x.id)} reload={live.reload} />
        ))}
      </div>
      {period}
      {problems.length ? <Head>Problems</Head> : null}
      <Capped n={8}>
        {problems.map((p) => (
          <Problem key={p.id} p={p} open={open === p.id} onTap={() => toggle(p.id)} />
        ))}
      </Capped>
      {head}
      {d.steps.map((s) => (
        <Step key={s.kind} s={s} few={d.few} since={d.since} open={open === s.kind} onTap={() => toggle(s.kind)} />
      ))}
      {chief}
      <Speed d={d} open={open} onTap={toggle} />
      <button type="button" aria-expanded={open === "all"} onClick={() => toggle("all")} className="mt-4 flex min-h-12 w-full items-center gap-2 border-t px-4 text-left text-[15px] hover:bg-accent/50">
        <span className="flex-1">All events</span>
        {d.failed ? <span className={cn("text-xs", RED)}>{d.failed} failed</span> : null}
        <span className="text-xs tabular-nums text-muted-foreground">{d.events.toLocaleString("en-GB")}</span>
        <Chevron open={open === "all"} />
      </button>
      {open === "all" ? <Events filter={{ since: d.since }} sorts={["Newest", "Failed"]} /> : null}
    </div>
  );
}

const SIGN = { bad: [AlertTriangle, RED], wait: [Hourglass, AMBER], unsure: [CircleHelp, AMBER], ok: [Check, GREEN] } as const;
function Verdict({ d }: { d: VoiceView }) {
  const { sign, text } = verdict(d);
  const [I, cls] = SIGN[sign];
  return (
    <div className="flex items-center gap-2 px-4 pb-3 pt-2">
      <I className={cn("size-5 shrink-0", cls)} />
      <span className="min-w-0 flex-1 truncate text-[17px] font-semibold">{text}</span>
      {d.heardAt ? <span className="shrink-0 text-xs text-muted-foreground">data {agoWords(d.heardAt)}</span> : null}
    </div>
  );
}

/** Asks first, and says what goes with it. */
function RemoveDevice({ x, reload }: { x: VoiceDevice; reload: () => Promise<void> }) {
  const rpc = useDeskRpc();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await withTimeout(rpc.call("voiceDeviceRemove", { device: x.id }), 20_000, "removing it");
      await reload();
    } catch (e) {
      setError(errText(e));
      void reload(); // a lost answer: the list then shows whether it is gone
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="px-3 pb-2">
      {ask ? (
        <div className="rounded-lg border p-3 text-sm">
          <div>{x.events ? `Its ${x.events.toLocaleString("en-GB")} event${x.events === 1 ? "" : "s"} and its problems go too.` : "It has no events."} It's back when it sends again.</div>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void remove()} className={cn("min-h-11 flex-1 rounded-full border border-destructive/40 px-3 font-medium disabled:opacity-60", RED)}>
              {busy ? "Removing…" : "Remove"}
            </button>
            <button type="button" disabled={busy} onClick={() => (setAsk(false), setError(null))} className="min-h-11 flex-1 rounded-full border px-3 disabled:opacity-60">
              Keep
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAsk(true)} className="flex min-h-11 items-center gap-2 px-1 text-sm text-muted-foreground hover:text-foreground">
          <Trash2 className="size-4" /> Remove from the list
        </button>
      )}
      {error ? <ErrorLine className="mt-2">{x.label} couldn't be removed: {error}</ErrorLine> : null}
    </div>
  );
}
function Device({ x, since, open, onTap, reload }: { x: VoiceDevice; since: number; open: boolean; onTap: () => void; reload: () => Promise<void> }) {
  const I = x.platform === "mac" ? Laptop : Smartphone;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onTap} className="flex min-h-11 w-full items-center gap-2 px-3 text-left hover:bg-accent/50">
        <I className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 py-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 truncate text-[15px]", x.state === "gone" && "text-muted-foreground")}>{x.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{x.app}</span>
          </span>
          {x.waiting || x.queued ? (
            <span className="block text-xs">
              <span className={AMBER}>{waitingWords(x.waiting, x.queued)} waiting</span>
              {x.waitingAt ? <span className="text-muted-foreground">, {agoWords(x.waitingAt)}</span> : null}
            </span>
          ) : null}
        </span>
        <span className={cn("flex shrink-0 items-center gap-1 text-xs tabular-nums", x.state === "quiet" ? cn("font-medium", AMBER) : "text-muted-foreground")}>
          {x.state === "quiet" ? <Hourglass className="size-3.5" aria-label="silent for" /> : null}
          {x.state === "gone" ? `last ${when(x.heardAt, false)}` : ago(x.heardAt)}
        </span>
        <Chevron open={open} />
      </button>
      {open ? (
        <div>
          <Facts
            rows={[
              ["Last data", when(x.heardAt)],
              ["System", [x.platform === "mac" ? "macOS" : cap(x.platform), x.os].filter(Boolean).join(" ")],
              ["Not written down", x.waitingAt ? `${x.waiting} (${when(x.waitingAt)})` : "not reported yet"],
              ["Not sent", x.waitingAt ? `${x.queued} (${when(x.waitingAt)})` : "not reported yet"],
              ...(x.dropped ? ([["Lost in 7 days", `${x.dropped} events (too many or too old for the app to keep)`]] as [string, string][]) : []),
              ...(x.refused ? ([["Refused in 7 days", `${x.refused} events (Desk couldn't read them)`]] as [string, string][]) : []),
            ]}
          />
          <Events filter={{ device: x.id, since }} sorts={["Newest", "Failed"]} />
          <RemoveDevice x={x} reload={reload} />
        </div>
      ) : null}
    </div>
  );
}
const WHAT: Record<string, LucideIcon> = { recording: Mic, message: Send, call: Phone, "live text": AudioLines, voice: AudioLines, skills: CircleHelp, update: CloudUpload, crash: AlertTriangle, other: AlertTriangle };
function Problem({ p, open, onTap }: { p: VoiceProblem; open: boolean; onTap: () => void }) {
  const I = WHAT[p.what] ?? AlertTriangle;
  const title = PROBLEM[p.what] ?? PROBLEM.other!;
  const bad = p.state === "open";
  return (
    <div className={cn(bad && "bg-red-500/[0.07]")}>
      <button type="button" aria-expanded={open} onClick={onTap} className="flex min-h-12 w-full items-center gap-2.5 px-4 py-1.5 text-left hover:bg-accent/50">
        <I className={cn("size-4 shrink-0", bad ? RED : "text-muted-foreground")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px]">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[p.error, p.count > 1 ? `${p.count}×` : null, p.label].filter(Boolean).join(", ")}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end text-xs tabular-nums">
          <span className="text-muted-foreground">{ago(p.last)}</span>
          {p.letGo ? (
            <span className="text-muted-foreground">let go</span>
          ) : p.state === "resolved" ? (
            <span className={cn("flex items-center gap-1", GREEN)} aria-label={p.resolved! > p.first ? `went through after ${dur(p.resolved! - p.first)}` : "went through"}>
              <Check className="size-3.5" /> {p.resolved! > p.first ? dur(p.resolved! - p.first) : null}
            </span>
          ) : bad ? (
            <span className={cn("font-medium", RED)}>open</span>
          ) : (
            <span className="text-muted-foreground">past</span>
          )}
        </span>
        <Chevron open={open} />
      </button>
      {open ? (
        <div>
          <Facts
            rows={[
              ["First", when(p.first)],
              ["Last", when(p.last)],
              ["Times", String(p.count)],
              ["Reason", p.error ?? "not given"],
              p.letGo ? ["Let go", when(p.resolved!)] : ["Went through", p.resolved ? when(p.resolved) : p.what === "crash" ? "a crash can't" : p.state === "past" ? "never reported" : "not yet"],
            ]}
          />
          <Note className="px-4 pt-1">On this device at the time</Note>
          <Events filter={{ device: p.device, since: p.first - 2 * 60_000, until: (p.resolved ?? p.last) + 2 * 60_000 }} sorts={["Newest", "Failed"]} />
        </div>
      ) : null}
    </div>
  );
}

const STEP: Record<VoiceStep["kind"], [LucideIcon, string]> = { dictation: [Mic, "Stop to text"], message: [Send, "Stop to delivered"], answer: [MessageCircle, "Delivered to answer"] };
function Step({ s, few, since, open, onTap }: { s: VoiceStep; few: number; since: number; open: boolean; onTap: () => void }) {
  const [I, title] = STEP[s.kind];
  const thin = s.n < few;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onTap} className="flex min-h-12 w-full items-center gap-2.5 px-4 py-1.5 text-left hover:bg-accent/50">
        <I className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px]">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {s.n && thin ? <span className={AMBER}>only {s.n}</span> : `${s.n}×`}
            {s.failed ? <span className={RED}>, {s.failed} failed{s.message ? (s.failed === 1 ? " try" : " tries") : ""}</span> : null}
          </span>
          {s.message?.lastTry ? <span className="block truncate text-xs text-muted-foreground">{s.message.lastTry} last try only</span> : null}
          {s.message?.waiting ? <span className={cn("block truncate text-xs", RED)}>{s.message.waiting} still waiting, {dur(s.message.waitingFor)} so far</span> : null}
        </span>
        <span className={cn("w-16 shrink-0 text-right text-[15px] tabular-nums", thin ? "text-muted-foreground" : "font-semibold")}>{s.typical === null ? "–" : `${thin ? "~" : ""}${dur(s.typical)}`}</span>
        <span className="w-20 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{s.slowest === null ? "–" : dur(s.slowest)}</span>
        <Chevron open={open} />
      </button>
      {open ? <Events filter={{ kind: s.kind, since }} sorts={s.kind === "answer" ? ["Slowest", "Newest"] : ["Slowest", "Newest", "Failed"]} /> : null}
    </div>
  );
}

/** From the message to the end of the turn that took it: the user may have the answer well before that. From bb, not the app. */
function Chief({ parts, behind, few, since, open, onTap }: { parts: ChiefPart[]; behind: boolean; few: number; since: number; open: boolean; onTap: () => void }) {
  const all = parts.find((p) => p.part === "all")!;
  const name = { all: "Chief is done", call: "In calls", dictated: "Dictated", idle: "After 1 h or more of quiet" };
  const row = (p: ChiefPart, main: boolean) => {
    const thin = p.n < few;
    return (
      <>
        {main ? <BrainCircuit className="size-4 shrink-0 text-muted-foreground" /> : <span className="w-4 shrink-0" />}
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", main ? "text-[15px]" : "text-sm")}>{name[p.part]}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {p.n && thin ? <span className={AMBER}>only {p.n}</span> : `${p.n}×`}
            {behind ? ", still counting" : null}
            {p.failed ? <span className={RED}>, {p.failed} failed</span> : null}
          </span>
        </span>
        <span className={cn("w-16 shrink-0 text-right text-[15px] tabular-nums", thin ? "text-muted-foreground" : "font-semibold")}>{p.typical === null ? "–" : `${thin ? "~" : ""}${dur(p.typical)}`}</span>
        <span className="w-20 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{p.slowest === null ? "–" : dur(p.slowest)}</span>
      </>
    );
  };
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onTap} className="flex min-h-12 w-full items-center gap-2.5 px-4 py-1.5 text-left hover:bg-accent/50">
        {row(all, true)}
        <Chevron open={open} />
      </button>
      {open ? (
        <>
          {parts.filter((p) => p.part !== "all").map((p) => (
            <div key={p.part} className="flex min-h-11 items-center gap-2.5 px-4 py-1">
              {row(p, false)}
              <span className="w-4 shrink-0" />
            </div>
          ))}
          <Events filter={{ kind: "chief", since }} sorts={["Slowest", "Newest", "Failed"]} />
        </>
      ) : null}
    </div>
  );
}

const LENGTH = ["to 15 s", "to 1 min", "to 5 min", "longer"];
/** The speech models side by side for recordings of about the same length: stop to text, on mobile data and on wifi. */
function Speed({ d, open, onTap }: { d: VoiceView; open: string | null; onTap: (k: string) => void }) {
  const most = d.speed.reduce((a, b) => (b.n > a.n ? b : a), d.speed[0]!);
  const [picked, setPicked] = useState<number | null>(null);
  if (!most.n) return null;
  const now = d.speed[picked ?? most.length]!;
  const max = Math.max(1, ...now.models.flatMap((m) => [m.mobile, m.wifi, m.other].map((c) => c?.typical ?? 0)));
  return (
    <div>
      <Head>Speech models, by length of recording</Head>
      <div className="flex items-center gap-1 px-3 pb-1">
        <Pills value={now.length} set={setPicked} items={LENGTH.map((l, i) => [i, l] as const)} />
      </div>
      {!now.models.length ? <div className="px-4 py-3 text-sm text-muted-foreground">None.</div> : null}
      {now.models.map((m) => (
        <div key={m.model} className="py-1.5">
          <div className="truncate px-4 text-[15px]">{modelName(m.model)}</div>
          {(["mobile", "wifi", "other"] as const).map((net) => {
            const c: SpeedCell | null = m[net];
            const key = `${m.model}|${net}|${now.length}`;
            if (!c) return null;
            const thin = c.n < d.few;
            return (
              <div key={net}>
                <button type="button" aria-expanded={open === key} aria-label={`${modelName(m.model)}, ${NET[net]![1]}: ${dur(c.typical)}, ${c.n} recordings`} onClick={() => onTap(key)} className="flex min-h-9 w-full items-center gap-2 px-4 text-left hover:bg-accent/50">
                  <NetSign net={net} />
                  <span className="flex h-2 min-w-0 flex-1 items-center">
                    <span className={cn("block h-2 rounded-r", thin ? "border border-blue-500/70" : "bg-blue-500/70")} style={{ width: `${Math.max(2, (c.typical / max) * 100)}%` }} />
                  </span>
                  <span className={cn("w-16 shrink-0 text-right text-sm tabular-nums", thin ? "text-muted-foreground" : "font-semibold")}>{thin ? "~" : ""}{dur(c.typical)}</span>
                  <span className={cn("w-12 shrink-0 text-right text-xs tabular-nums", thin ? AMBER : "text-muted-foreground")}>{thin ? `only ${c.n}` : `${c.n}×`}</span>
                  <Chevron open={open === key} />
                </button>
                {open === key ? <Events filter={{ kind: "dictation", model: m.model, length: now.length, net, since: d.since }} sorts={["Slowest", "Newest"]} /> : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Capped({ children, n }: { children: ReactNode[]; n: number }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {all ? children : children.slice(0, n)}
      {!all && children.length > n ? (
        <button type="button" onClick={() => setAll(true)} aria-label={`Show ${children.length - n} more`} className="min-h-11 w-full px-4 text-left text-sm text-muted-foreground hover:bg-accent/50">
          +{children.length - n}
        </button>
      ) : null}
    </>
  );
}

const Facts = ({ rows }: { rows: [string, string][] }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-4 py-2 text-[13px]">
    {rows.map(([k, v]) => (
      <div key={k} className="contents">
        <dt className="text-muted-foreground">{k}</dt>
        <dd className="min-w-0 break-words tabular-nums">{v}</dd>
      </div>
    ))}
  </dl>
);

/** The user's stop → text → each try → delivered → answer → chief done. */
const Chain = ({ rows }: { rows: ChainRow[] }) => (
  <ol className="mx-4 mt-1 border-l pl-3 text-[13px]">
    {rows.map((r) => (
      <li key={r.label} className="flex gap-3 py-0.5">
        <span className="w-24 shrink-0 text-muted-foreground">{r.label}</span>
        <span className={cn("min-w-0 break-words tabular-nums", r.bad && RED)}>{r.value}</span>
      </li>
    ))}
  </ol>
);

type Sort = "Newest" | "Slowest" | "Failed";
/** Single events, a page at a time; each opens to everything the app sent about it. */
function Events({ filter, sorts }: { filter: VoiceFilter; sorts: Sort[] }) {
  const rpc = useDeskRpc();
  const [sort, setSort] = useState<Sort>(sorts[0]!);
  const [rows, setRows] = useState<VoiceRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  // `since` moves with every refresh of the view above; the list is read when opened, sorted, or asked for more.
  const base = useRef(filter);
  const seq = useRef(0);
  const read = useCallback(
    async (after?: VoiceRow) => {
      const mine = ++seq.current;
      try {
        const f: VoiceFilter = { ...base.current, ...(sort === "Slowest" ? { slowest: true } : {}), ...(sort === "Failed" ? { bad: true } : {}), ...(after ? { before: { at: after.at, n: after.n } } : {}) };
        const r = (await withTimeout(rpc.call("voiceEvents", f as never), 20_000, "reading the events")) as { rows: VoiceRow[]; more: boolean };
        if (mine !== seq.current) return;
        setRows((o) => (after ? [...(o ?? []), ...r.rows] : r.rows));
        setMore(r.more);
        setError(null);
      } catch (e) {
        if (mine === seq.current) setError(errText(e));
      }
    },
    [rpc, sort],
  );
  useEffect(() => {
    setRows(null);
    setOpen(null);
    void read();
  }, [read]);
  const last = rows?.[rows.length - 1];
  return (
    <div className="mb-2 border-b bg-muted/30 pb-1">
      <div className="flex gap-1 px-3 pt-1">
        <Pills value={sort} set={setSort} items={sorts.map((s) => [s, s] as const)} />
      </div>
      {!rows && !error ? <Loader2 className="mx-auto my-4 size-4 animate-spin text-muted-foreground" aria-label="Loading" /> : null}
      {rows?.map((r) => <EventRow key={r.n} r={r} open={open === r.n} onTap={() => setOpen(open === r.n ? null : r.n)} />)}
      {rows && !rows.length ? <div className="px-4 py-3 text-sm text-muted-foreground">None.</div> : null}
      {error ? (
        <ErrorLine className="mx-3 my-2">
          The events couldn't be read: {error}{" "}
          <button type="button" className="underline" onClick={() => void read(last)}>
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {more && last ? (
        <button type="button" onClick={() => void read(last)} className="min-h-11 w-full px-4 text-left text-sm text-muted-foreground hover:bg-accent/50">
          More
        </button>
      ) : null}
    </div>
  );
}

const KIND: Record<VoiceRow["kind"], [LucideIcon, string]> = { request: [CloudUpload, "Request"], dictation: [Mic, "Dictation"], message: [Send, "Message"], answer: [MessageCircle, "Answer"], call: [Phone, "Call"], problem: [AlertTriangle, "Problem"], alive: [HeartPulse, "Daily sign"], chief: [BrainCircuit, "Chief"] };
const FIELD: Record<string, string> = { what: "What", result: "Result", error: "Reason", model: "Model", status: "HTTP status", ms: "Took", waitMs: "Since your stop", audioMs: "Recording", up: "Sent", down: "Received", retry: "Retry", tries: "Tries", parts: "Parts", format: "Format", handsFree: "In a call", gap: "Quiet before", letGo: "Let go", again: "Written down by Retry", turns: "Turns", ended: "Ended", reconnects: "Reconnects", liveModel: "Live model", count: "Times", first: "First", last: "Last", resolved: "Went through", waiting: "Not written down", queued: "Not sent", flow: "Note", request: "Request", key: "Key" };
function EventRow({ r, open, onTap }: { r: VoiceRow; open: boolean; onTap: () => void }) {
  const [I, title] = KIND[r.kind];
  const x = r.data;
  const ended = r.kind === "problem" && !!x.resolved;
  const name = r.kind === "request" ? cap(String(x.what ?? "request")) : r.kind === "problem" ? (PROBLEM[String(x.what)] ?? PROBLEM.other!) : title;
  const m = r.message;
  const why = m ? null : r.bad ? String(x.error ?? x.ended ?? x.result ?? "failed") : null;
  const val = (k: string, v: string | number | boolean) =>
    k === "ms" || k === "waitMs" || k === "audioMs" || k === "gap" ? dur(Number(v)) : k === "up" || k === "down" ? size(Number(v)) : k === "first" || k === "last" || k === "resolved" ? (Number(v) ? when(Number(v)) : "no") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onTap} className="flex min-h-10 w-full items-center gap-2 px-4 text-left text-sm hover:bg-accent/50">
        <I className={cn("size-3.5 shrink-0", r.bad ? RED : "text-muted-foreground")} />
        <span className="min-w-0 flex-1 truncate">
          {name}
          {why ? <span className={RED}> {why}</span> : ended ? <span className="text-muted-foreground"> {x.letGo ? "let go" : "went through"}</span> : null}
          {m ? <span className={r.bad && m.state === "waiting" ? RED : "text-muted-foreground"}> {messageWords(m)}</span> : null}
        </span>
        {m ? <span className="shrink-0 tabular-nums">{dur(m.wait)}</span> : typeof x.ms === "number" ? <span className="shrink-0 tabular-nums">{dur(x.ms)}</span> : null}
        {r.kind === "chief" ? x.handsFree ? <Phone role="img" aria-label="in a call" className="size-3.5 shrink-0 text-muted-foreground" /> : <Mic role="img" aria-label="dictated" className="size-3.5 shrink-0 text-muted-foreground" /> : <NetSign net={r.net} />}
        <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{ago(r.at)}</span>
      </button>
      {open && m ? <Chain rows={chain(m, x.handsFree === true)} /> : null}
      {open ? <Facts rows={[...(r.kind === "chief" ? ([["When", when(r.at)]] as [string, string][]) : ([["When", `${when(r.at)}, ${r.label}`], ["Network", (NET[r.net ?? "other"] ?? NET.other!)[1]]] as [string, string][])), ...Object.entries(FIELD).flatMap(([k, label]): [string, string][] => (x[k] === undefined || (m && ["ms", "waitMs", "tries", "result", "error"].includes(k)) ? [] : [[k === "resolved" && x.letGo ? "Settled" : label, val(k, x[k]!)]]))]} /> : null}
    </div>
  );
}
