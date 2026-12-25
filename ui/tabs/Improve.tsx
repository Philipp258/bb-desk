// Improve: what a
// regular job found (Findings), the cases made from findings with the user (Cases), and what was changed (Changes).
// Rows are short; a tap opens a row in place. The round chat
// button on every view opens the one improvement chat, where cases and changes are made. The user's answer on a case (ui/tabs/CaseBody.tsx) is the only thing
// that changes anything here.
import { ChevronDown, MessageCircle } from "lucide-react";
import { useState } from "react";
import type { ImproveView } from "../../src/improve";
import { cn, ErrorLine, when } from "../bits.js";
import { useLive, useNav } from "../data.js";
import { CaseBody, CaseSign } from "./CaseBody.js";
import { draftIds } from "../drafts.js";
import { openWeb } from "../filelink.js";
import { loc } from "../route.js";

type View = "findings" | "cases" | "changes";
const VIEWS: { id: View; label: string }[] = [
  { id: "findings", label: "Findings" },
  { id: "cases", label: "Cases" },
  { id: "changes", label: "Changes" },
];
const LEVEL: Record<string, string> = { you: "you", setup: "setup", tooling: "tooling", harness: "harness", model: "model" };

function Mark({ m }: { m: string }) {
  return (
    <span className={cn("w-4 shrink-0 text-center text-[17px] font-extrabold leading-snug", m === "+" ? "text-emerald-500" : "text-red-500")} aria-label={m === "+" ? "went well" : "went wrong"}>
      {m === "+" ? "+" : "−"}
    </span>
  );
}

function Level({ l }: { l: string | null }) {
  return l ? <span className="ml-1.5 font-semibold text-amber-600 dark:text-amber-400">{LEVEL[l] ?? l}</span> : null;
}

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function Improve() {
  const live = useLive((r) => r.call("improve", null) as Promise<ImproveView>, [], 30_000);
  const nav = useNav();
  const here = nav.locOf("improve");
  const view: View = (VIEWS.some((v) => v.id === here.params.v) ? here.params.v : "findings") as View;
  const setView = (v: View) => nav.go(loc("improve", [], v === "findings" ? {} : { v }), { replace: true });
  // A case the user had begun to answer is open again after a reload, with the user's words.
  const [open, setOpen] = useState<string | null>(() => draftIds("case")[0] ?? null);
  const d = live.data;
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  const openLink = (l: string) => {
    const m = /^(thr_[A-Za-z0-9]+)/.exec(l);
    if (m) return nav.openChat(m[1]!);
    if (l.startsWith("card_")) return nav.openCard(l);
    openWeb(l);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-2xl pb-8">
        {d && !d.chat ? <ErrorLine className="mx-4 mt-2">No improvement chat is set up, so its button can't open one.</ErrorLine> : null}
        <div className="flex items-center gap-1.5 px-3 pt-3" role="tablist">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)} className={cn("h-10 flex-1 rounded-full border text-sm font-semibold", view === v.id ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:bg-accent")}>
              {v.label}
              {d ? <span className="ml-1 font-normal opacity-70">{v.id === "findings" ? d.findings.length : v.id === "cases" ? d.cases.length : d.changes.length}</span> : null}
            </button>
          ))}
          <button type="button" aria-label="Talk about improving" disabled={!d?.chat} onClick={() => d?.chat && nav.openChat(d.chat)} className="flex size-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white disabled:opacity-50">
            <MessageCircle className="size-[18px]" />
          </button>
        </div>
        {live.error ? (
          <ErrorLine className="mx-4 mt-3">
            Improve couldn't be read: {live.error}{" "}
            <button type="button" className="underline" onClick={() => void live.reload()}>
              Try again
            </button>
          </ErrorLine>
        ) : null}
        {!d ? (
          !live.error ? <div className="px-4 py-8 text-sm text-muted-foreground">Reading…</div> : null
        ) : (
          <ul className="mt-2 divide-y">
            {view === "findings"
              ? d.findings.map((f) => (
                  <Row key={f.id} open={open === f.id} onTap={() => toggle(f.id)} mark={f.mark} title={f.title} meta={null}>
                    <p className="text-xs text-muted-foreground">{[f.place, day(f.happenedAt ?? f.foundAt)].filter(Boolean).join(", ")}<Level l={f.level} /></p>
                    {f.what ? <p className="whitespace-pre-wrap">{f.what}</p> : null}
                    {([["How it happened", f.how], ["Responsible, and why", f.whyResponsible], ["Proposed classification", f.proposed], ["Not known", f.unknown]] as const).map(([k, v]) =>
                      v ? (
                        <p key={k} className="whitespace-pre-wrap">
                          <span className="font-semibold">{k}:</span> {v}
                        </p>
                      ) : null,
                    )}
                    <p className="text-xs text-muted-foreground">
                      {f.happenedAt ? `Happened ${when(f.happenedAt)} · ` : ""}found {when(f.foundAt)}
                    </p>
                    {f.link ? <LinkBtn onClick={() => openLink(f.link!)}>Open where it happened</LinkBtn> : null}
                  </Row>
                ))
              : view === "cases"
                ? d.cases.map((c) => (
                    <Row key={c.id} open={open === c.id} onTap={() => toggle(c.id)} mark={c.mark} title={c.title} meta={null} sign={<CaseSign c={c} />} dim={!!c.replacedBy}>
                      <CaseBody c={c} all={d.cases} findings={d.findings} onOpen={setOpen} onFinding={(id) => { setView("findings"); setOpen(id); }} />
                    </Row>
                  ))
                : d.changes.map((c) => (
                    <Row key={c.id} open={open === c.id} onTap={() => toggle(c.id)} title={c.title} meta={<>{c.part} · {day(c.at)}</>}>
                      {c.why ? <Field k="Why">{c.why}</Field> : null}
                      {c.before ? <Field k="Before">{c.before}</Field> : null}
                      {c.after ? <Field k="After">{c.after}</Field> : null}
                      {c.chat ? <LinkBtn onClick={() => nav.openChat(c.chat!)}>Open the chat where it was decided</LinkBtn> : null}
                    </Row>
                  ))}
            {(view === "findings" ? d.findings : view === "cases" ? d.cases : d.changes).length === 0 ? (
              <li className="px-4 py-6 text-sm text-muted-foreground">
                {view === "findings" ? "No findings yet. The daily review adds them." : view === "cases" ? "No cases yet. They are made with you in the improvement chat." : "Nothing changed yet. Changes decided in the improvement chat show here."}
              </li>
            ) : null}
          </ul>
        )}
      </div>
    </div>
  );
}

function Row({ mark, title, meta, sign, dim, open, onTap, children }: { mark?: string; title: string; meta: React.ReactNode; sign?: React.ReactNode; dim?: boolean; open: boolean; onTap: () => void; children: React.ReactNode }) {
  return (
    <li>
      <button type="button" onClick={onTap} aria-expanded={open} className={cn("flex w-full items-start gap-2 px-4 py-2.5 text-left hover:bg-accent/50", dim && "opacity-60")}>
        {mark ? <Mark m={mark} /> : null}
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-snug">{title}</span>
          {meta ? <span className="block text-[13px] text-muted-foreground">{meta}</span> : null}
        </span>
        {sign}
        <ChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open ? <div className={cn("space-y-2 px-4 pb-3 text-[14px] leading-snug", mark && "pl-10")}>{children}</div> : null}
    </li>
  );
}

function Field({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{k}</div>
      <div className="whitespace-pre-wrap">{children}</div>
    </div>
  );
}

function LinkBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="min-h-9 text-sm text-blue-600 hover:underline dark:text-blue-400">
      {children} ›
    </button>
  );
}
