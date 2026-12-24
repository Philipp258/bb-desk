// Knowledge, read only: what the agents know about the user and how they work. "Always in mind" (their profile, the
// chief's rules), the notes by folder (folders fold open), the skills, and a search. A file opens as a readable
// page with Back; the list keeps its place underneath. Read errors show in red where they happen.
import { Markdown } from "@get-bb/plugin-sdk/app";
import { BookOpen, ChevronDown, ChevronRight, Folder, PanelsTopLeft, RefreshCw, Search, Sparkles, Star, X } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";
import type { KFile } from "../../src/views";
import { cn, ErrorLine } from "../bits.js";
import { errText, useDeskRpc, useNav, withTimeout } from "../data.js";
import { loc } from "../route.js";
import { FilePage } from "../knowledge/FilePage.js";
import { useTree } from "../knowledge/tree.js";
import { humanName, plainLine, snippet } from "../knowledge/plain.js";

/** A skill's file title is its kebab-case name ("chief-of-staff", "calendar"): shown in words. */
const readableTitle = (t: string) => (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(t) ? humanName(t) : t);

type Hit = { path: string; title: string; lines: string[]; page?: "ok" | "broken" };

export function Knowledge() {
  const tree = useTree();
  const nav = useNav();
  // The open file is in the address (knowledge/<path>?t=<title>, ui/route.ts), so back closes it and a reload keeps it.
  const here = nav.locOf("knowledge");
  // Knowledge paths are absolute: the address holds them without the leading "/".
  const file = here.rest.length ? { path: `/${here.rest.join("/")}`, title: here.params.t ?? here.rest[here.rest.length - 1]! } : null;
  const setFile = (f: { path: string; title: string } | null) => (f ? nav.push(loc("knowledge", f.path.split("/").filter(Boolean), { t: f.title })) : nav.up(loc("knowledge")));
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (n: string) => setOpen((s) => (s.has(n) ? new Set([...s].filter((x) => x !== n)) : new Set([...s, n])));
  const t = tree.data;
  // bb loads its text formatter on first use (about half a second): done once the list is up, so the first file opens at once.
  const [warm, setWarm] = useState(false);
  const listed = !!t;
  useEffect(() => {
    if (!listed) return;
    const k = window.setTimeout(() => startTransition(() => setWarm(true)), 300);
    return () => window.clearTimeout(k);
  }, [listed]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", file && "hidden")} aria-hidden={!!file}>
        <div className="mx-auto w-full max-w-2xl pb-8">
          <div className="px-4 pb-1 pt-3">
            <label className="flex h-11 items-center gap-2 rounded-full border bg-card px-4 focus-within:ring-2 focus-within:ring-ring">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" />
              {q ? (
                <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="-mr-2 flex size-9 items-center justify-center rounded-full hover:bg-accent">
                  <X className="size-4" />
                </button>
              ) : null}
            </label>
          </div>
          {tree.error ? (
            <ErrorLine className="mx-4 my-2">
              Knowledge couldn't be read: {tree.error}{" "}
              <button type="button" className="underline" disabled={tree.busy} onClick={() => void tree.reload(true)}>
                Try again
              </button>
            </ErrorLine>
          ) : null}
          {t?.errors.length ? (
            <ErrorLine className="mx-4 my-2">
              <div className="font-medium">{t.errors.length === 1 ? "One thing isn't right here:" : `${t.errors.length} things aren't right here:`}</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                {t.errors.map((e, k) => (
                  <li key={k} className="break-words">
                    {e}
                  </li>
                ))}
              </ul>
            </ErrorLine>
          ) : null}
          {q.trim() ? (
            <SearchResults q={q.trim()} onOpen={(h) => setFile({ path: h.path, title: readableTitle(h.title) })} />
          ) : !t ? (
            !tree.error ? <div className="px-4 py-8 text-sm text-muted-foreground">Reading…</div> : null
          ) : (
            <>
              <Head>Always in mind</Head>
              <Group>
                {t.always.map((f, k) => (
                  <FileRow key={f.path} f={f} icon={k === 0 ? <BookOpen className="size-4" /> : <Star className="size-4" />} onOpen={setFile} />
                ))}
                {!t.always.length ? <Empty>No profile (profile.md in the notes folder) and no rules file yet.</Empty> : null}
              </Group>

              <Head>
                Notes <span className="normal-case tracking-normal">· {t.folders.reduce((s, f) => s + f.files.length, 0)}</span>
              </Head>
              <Folders list={t.folders} open={open} toggle={toggle} onOpen={setFile} none="No notes yet. Which folder they are in is set with bb desk setup --notes." />

              {/* An answer from an older server has no instructions. */}
              {t.instructions ? (
                <>
                  <Head>
                    What agents are told <span className="normal-case tracking-normal">· {t.instructions.reduce((s, f) => s + f.files.length, 0)}</span>
                  </Head>
                  <Folders list={t.instructions} open={open} toggle={toggle} onOpen={setFile} none="Nothing could be read." />
                </>
              ) : null}

              {(t.skillGroups ?? [{ name: "Skills", skills: [] }]).map((g) => (
                <div key={g.name}>
                  <Head>
                    {g.name} <span className="normal-case tracking-normal">· {g.skills.length}</span>
                  </Head>
                  <Group>
                    {g.skills.map((k) => {
                      const id = `skill:${k.path}`;
                      return (
                        <div key={k.path}>
                          <button type="button" onClick={() => (k.files.length > 1 ? toggle(id) : setFile({ path: k.path, title: readableTitle(k.title) }))} aria-expanded={k.files.length > 1 ? open.has(id) : undefined} className="flex min-h-12 w-full items-center gap-3 py-2 pl-4 pr-3 text-left hover:bg-accent/50">
                            {k.files.length > 1 ? (open.has(id) ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />) : <Sparkles className="size-4 shrink-0 text-muted-foreground" />}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15px]">{readableTitle(k.title)}</span>
                            </span>
                            {k.files.length > 1 ? <span className="shrink-0 text-sm text-muted-foreground">{k.files.length}</span> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
                          </button>
                          {k.files.length > 1 && open.has(id) ? (
                            <div className="border-t bg-background/40 pb-1">
                              {k.files.map((x, i) => (
                                <FileRow key={x.path} f={{ ...x, title: i === 0 ? `${readableTitle(k.title)} (SKILL.md)` : x.title, sub: undefined }} indent onOpen={(f) => setFile({ path: f.path, title: i === 0 ? readableTitle(k.title) : `${readableTitle(k.title)}: ${x.title}` })} />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                    {!g.skills.length ? <Empty>No skills.</Empty> : null}
                  </Group>
                </div>
              ))}
              {t.readAt ? (
                <div className="flex items-center justify-center gap-2 px-4 pt-4 text-xs text-muted-foreground">
                  Read at {new Date(t.readAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                  <button type="button" onClick={() => void tree.reload(true)} disabled={tree.busy} aria-label="Read again" className="flex size-9 items-center justify-center rounded-full hover:bg-accent">
                    <RefreshCw className={cn("size-3.5", tree.busy && "animate-spin")} />
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
      {warm ? (
        <div hidden aria-hidden>
          <Markdown content="." />
        </div>
      ) : null}
      {file ? <FilePage key={file.path} path={file.path} title={file.title} onBack={() => setFile(null)} onOpen={(f) => setFile(f)} /> : null}
    </div>
  );
}

const Head = ({ children }: { children: React.ReactNode }) => <div className="px-5 pb-1.5 pt-5 text-xs font-medium uppercase tracking-widest text-muted-foreground">{children}</div>;
const Group = ({ children }: { children: React.ReactNode }) => <div className="mx-4 divide-y overflow-hidden rounded-2xl border bg-card">{children}</div>;
const Empty = ({ children }: { children: React.ReactNode }) => <div className="px-4 py-3 text-sm text-muted-foreground">{children}</div>;

/** Folders that fold open to their files. */
function Folders({ list, open, toggle, onOpen, none }: { list: { name: string; files: KFile[] }[]; open: Set<string>; toggle: (n: string) => void; onOpen: (f: { path: string; title: string }) => void; none: string }) {
  return (
    <Group>
      {list.map((f) => (
        <div key={f.name}>
          <button type="button" onClick={() => toggle(f.name)} aria-expanded={open.has(f.name)} className="flex min-h-12 w-full items-center gap-3 px-4 text-left hover:bg-accent/50">
            {open.has(f.name) ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
            <Folder className="size-4 shrink-0 text-blue-500 dark:text-blue-400" />
            <span className="min-w-0 flex-1 truncate text-[15px]">{f.name}</span>
            <span className="shrink-0 text-sm text-muted-foreground">{f.files.length}</span>
          </button>
          {open.has(f.name) ? (
            <div className="border-t bg-background/40 pb-1">
              {f.files.map((x) => (
                <FileRow key={x.path} f={x} indent onOpen={onOpen} />
              ))}
            </div>
          ) : null}
        </div>
      ))}
      {!list.length ? <Empty>{none}</Empty> : null}
    </Group>
  );
}

function FileRow({ f, icon, indent, wrap, onOpen }: { f: KFile; icon?: React.ReactNode; indent?: boolean; wrap?: boolean; onOpen: (f: { path: string; title: string }) => void }) {
  return (
    <button type="button" onClick={() => onOpen({ path: f.path, title: f.title })} className={cn("flex min-h-12 w-full items-center gap-3 py-2 pr-3 text-left hover:bg-accent/50", indent ? "pl-11" : "pl-4")}>
      {icon ? <span className="shrink-0 text-muted-foreground">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{f.title}</span>
        {f.sub && wrap ? <span className="block text-xs text-muted-foreground">{f.sub}</span> : null}
      </span>
      {f.page ? <PageSign broken={!!f.pageError} /> : null}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** Says that an entry opens as a page (drawings, buttons), not as text. */
function PageSign({ broken }: { broken?: boolean }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs", broken ? "border-destructive/40 text-destructive" : "text-muted-foreground")}>
      <PanelsTopLeft className="size-3" /> {broken ? "Page missing" : "Page"}
    </span>
  );
}

/** Search as the user types (after a short pause); an older answer never replaces a newer one. */
function SearchResults({ q, onOpen }: { q: string; onOpen: (h: Hit) => void }) {
  const rpc = useDeskRpc();
  const [res, setRes] = useState<{ q: string; hits: Hit[]; errors: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setBusy(true);
    const t = window.setTimeout(() => {
      withTimeout(rpc.call("knowledgeSearch", { q: q.slice(0, 200) }) as Promise<{ q: string; hits: Hit[]; errors: string[] }>, 20_000, "searching")
        .then((r) => mine === seq.current && (setRes(r), setError(null)))
        .catch((e) => mine === seq.current && setError(errText(e)))
        .finally(() => mine === seq.current && setBusy(false));
    }, 300);
    return () => window.clearTimeout(t);
  }, [q, rpc, n]);
  return (
    <div className="pt-1">
      {error ? (
        <ErrorLine className="mx-4 my-2">
          The search failed: {error}{" "}
          <button type="button" className="underline" onClick={() => setN(n + 1)}>
            Try again
          </button>
        </ErrorLine>
      ) : null}
      {res?.errors.length ? <ErrorLine className="mx-4 my-2">Some files couldn't be searched: {res.errors.join("; ")}</ErrorLine> : null}
      {busy && !res ? <div className="px-4 py-6 text-sm text-muted-foreground">Searching…</div> : null}
      {res ? (
        <>
          <div className="px-5 pb-1.5 pt-2 text-xs text-muted-foreground">
            {res.hits.length ? `${res.hits.length}${res.hits.length >= 50 ? "+" : ""} file${res.hits.length === 1 ? "" : "s"} with “${res.q}”` : `Nothing contains “${res.q}”.`}
            {busy ? " · searching…" : ""}
          </div>
          {res.hits.length ? (
            <Group>
              {res.hits.map((h) => (
                <button key={h.path} type="button" onClick={() => onOpen(h)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left hover:bg-accent/50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{readableTitle(h.title)}</span>
                    {h.lines.map((l, k) => (
                      <span key={k} className="block break-words text-xs text-muted-foreground">
                        {/* The server cuts each line at 200 characters (measured before Markdown is taken off), so such a line ends mid-text. */}
                        <Mark text={plainLine(l)} q={res.q} cut={l.length >= 200} />
                      </span>
                    ))}
                  </span>
                  {h.page ? <PageSign broken={h.page === "broken"} /> : null}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </Group>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Mark({ text, q, cut }: { text: string; q: string; cut: boolean }) {
  const sn = snippet(text, q, 90, cut);
  return (
    <>
      {sn.lead ? "… " : ""}
      {sn.before}
      {sn.match ? <mark className="rounded bg-amber-400/30 px-0.5 text-foreground">{sn.match}</mark> : null}
      {sn.after}
      {sn.tail ? " …" : ""}
    </>
  );
}
