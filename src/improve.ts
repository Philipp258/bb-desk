// Self-improvement, first version.
// Only collecting runs by itself: a regular job adds findings (what went well, what went wrong or wasn't smooth, and
// who was responsible), each new one also a card in the user's inbox. Cases and changes are made with them in one
// improvement chat, which writes them here; applied changes form the changelog. Nothing here changes anything else.
import { Conflict, Invalid, newId, parseMoment, text, type Actor, type Store } from "./store.js";
import { MAX_WRITTEN } from "./limits.js";

export const MARKS = ["+", "-"] as const;
export type Mark = (typeof MARKS)[number];
/** Who was responsible, as on the concept page. */
export const LEVELS = ["you", "setup", "tooling", "harness", "model"] as const;
export type Level = (typeof LEVELS)[number];

/** What the user says about a case. Only "right" makes it a case; "talk" is still open. */
export const VERDICTS = ["right", "not right", "talk"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type FindingRow = { id: string; mark: Mark; title: string; what: string | null; how: string | null; why_responsible: string | null; proposed: string | null; unknown: string | null; level: Level | null; place: string | null; happened_at: number | null; link: string | null; ref: string | null; card_id: string | null; found_at: number; found_by: string | null };
export type CaseRow = { id: string; mark: Mark; title: string; situation: string | null; expected: string | null; level: Level | null; findings: string; confirmed: number; created_at: number; created_by: string | null; verdict: Verdict | null; verdict_words: string | null; verdict_at: number | null; verdict_told: string | null; fact: string | null; happened: string | null; other: string | null; moment: string | null; replaces: string | null };
export type ChangeRow = { id: string; title: string; part: string; before: string | null; after: string | null; why: string | null; chat: string | null; findings: string; cases: string; at: number; by: string | null };

const mark = (v: string): Mark => {
  const s = v.trim().replace("−", "-").toLowerCase();
  if (s === "+" || s === "well" || s === "good") return "+";
  if (s === "-" || s === "wrong" || s === "bad" || s === "not-smooth") return "-";
  throw new Invalid(`--mark must be + (went well) or - (went wrong or wasn't smooth), got "${v}".`);
};
const level = (v: string | null | undefined): Level | null => {
  if (!v || !v.trim()) return null;
  const s = v.trim().toLowerCase();
  if (!(LEVELS as readonly string[]).includes(s)) throw new Invalid(`--level must be one of ${LEVELS.join(", ")} (got "${v}").`);
  return s as Level;
};
const ids = (v: string[] | undefined, prefix: string, what: string): string[] => {
  const out = [...new Set((v ?? []).flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean))];
  for (const x of out) if (!x.startsWith(prefix + "_")) throw new Invalid(`${what} must be ${prefix}_… ids (got "${x}").`);
  return out;
};
const link = (v: string | null | undefined): string | null => {
  const s = text(v ?? null, "--link", 500);
  if (s && !/^(thr_[A-Za-z0-9]+|card_[A-Za-z0-9]+|https?:\/\/\S+)(#msg=\d+)?$/.test(s)) throw new Invalid(`--link must be a chat (thr_…, optionally #msg=N), a card (card_…) or a web address (got "${s}").`);
  return s;
};

/** A finding card's buttons; Dismiss is on every card. The answers go to the improvement chat, which acts with the user. */
export const FINDING_BUTTONS = ["Make it a case", "Talk about it", "Not a case"] as const;

export const LEVEL_WORDS: Record<Level, string> = { you: "you", setup: "the agents' setup (rules, skills, memory, settings)", tooling: "a tool or service the agents use", harness: "how bb or Desk work", model: "the model" };

const LABELS = [
  ["fact", "The fact that decides it:"],
  ["happened", "Where it went wrong:"],
  ["happened", "What went right:"],
  ["other", "The other choice there:"],
] as const;
/**
 * A case as the user reads it. Newer cases have a field per part; older ones hold them at the end of their situation, each
 * on its own line behind a fixed label. Only the lines from the first label on are split off; a line without a label
 * there leaves the whole text unsplit, so nothing is ever dropped. The stored text is not touched.
 */
export function caseParts(c: Pick<CaseRow, "situation" | "fact" | "happened" | "other" | "moment">) {
  const own = { situation: c.situation, fact: c.fact, happened: c.happened, other: c.other, moment: c.moment };
  if (!c.situation || c.fact || c.happened || c.other || c.moment) return own;
  const lines = c.situation.split("\n");
  const from = lines.findIndex((l, i) => i > 0 && !lines[i - 1]!.trim() && LABELS.some(([, w]) => l.startsWith(w)));
  if (from < 0) return own;
  const got: typeof own = { ...own, situation: lines.slice(0, from).join("\n").trimEnd() };
  for (const l of lines.slice(from)) {
    if (!l.trim()) continue;
    const at = LABELS.find(([, w]) => l.startsWith(w));
    const date = /^From (\d{1,2} \w+ \d{4})\.$/.exec(l);
    if (at && !got[at[0]]) got[at[0]] = l.slice(at[1].length).trim();
    else if (date && !got.moment) got.moment = date[1]!;
    else return own;
  }
  return got;
}

export class Improve {
  constructor(readonly store: Store, private now: () => number = Date.now) {}
  private get db() {
    return this.store.db;
  }

  // -------------------------------------------------------------- settings: the improvement chat and its task
  setting(key: "chat" | "task"): string | null {
    return (this.db.prepare(`SELECT value FROM improve_settings WHERE key = ?`).get(key) as { value: string } | undefined)?.value ?? null;
  }
  setSetting(key: "chat" | "task", value: string | null) {
    if (value === null) this.db.prepare(`DELETE FROM improve_settings WHERE key = ?`).run(key);
    else this.db.prepare(`INSERT INTO improve_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }
  /** The task the finding cards go on; refused with the reason when it isn't set up or is closed. */
  task() {
    const id = this.setting("task");
    if (!id) throw new Conflict("Self-improvement isn't set up: no task for its cards (bb desk improve setup --task task_… --chat thr_…).");
    const t = this.store.task(id);
    if (!t) throw new Conflict(`The self-improvement task ${id} doesn't exist any more (bb desk improve setup --task …).`);
    if (t.state === "done") throw new Conflict(`The self-improvement task “${t.title}” is closed; reopen it or set another (bb desk improve setup --task …).`);
    return t;
  }

  // -------------------------------------------------------------- findings
  finding(id: string): FindingRow | undefined {
    return this.db.prepare(`SELECT * FROM findings WHERE id = ?`).get(id.trim()) as FindingRow | undefined;
  }
  findings(limit = 300): FindingRow[] {
    return this.db.prepare(`SELECT * FROM findings ORDER BY COALESCE(happened_at, found_at) DESC, found_at DESC LIMIT ?`).all(limit) as FindingRow[];
  }
  /**
   * A new finding, and its card in the user's inbox (one write: if the card is refused, no finding is kept). A --ref already
   * known returns that finding and writes nothing (a job run again finds the same moment again).
   */
  addFinding(input: { mark: string; title: string; what?: string | null; how?: string | null; why?: string | null; proposed?: string | null; unknown?: string | null; level?: string | null; place?: string | null; happened?: string | null; link?: string | null; ref?: string | null; card?: boolean; context?: string | null; options?: string[] }, by: Actor): { finding: FindingRow; exists: boolean; card: string | null } {
    const ref = text(input.ref ?? null, "--ref", 200);
    if (ref) {
      const same = this.db.prepare(`SELECT * FROM findings WHERE ref = ?`).get(ref) as FindingRow | undefined;
      if (same) return { finding: same, exists: true, card: same.card_id };
    }
    const title = text(input.title, "The finding's title", 200);
    if (!title) throw new Invalid("A finding needs a title (--title).");
    const row: FindingRow = {
      id: newId("find"),
      mark: mark(input.mark),
      title,
      what: text(input.what ?? null, "--what", 4000),
      how: text(input.how ?? null, "--how", 4000),
      why_responsible: text(input.why ?? null, "--why", 2000),
      proposed: text(input.proposed ?? null, "--proposed", 2000),
      unknown: text(input.unknown ?? null, "--unknown", 2000),
      level: level(input.level),
      place: text(input.place ?? null, "--where", 80),
      happened_at: input.happened && input.happened.trim() ? parseMoment(input.happened, "--happened", this.now()) : null,
      link: link(input.link),
      ref,
      card_id: null,
      found_at: this.now(),
      found_by: by,
    };
    if (row.mark === "-" && !row.level) throw new Invalid("A finding that went wrong needs --level: who was responsible (you, setup, tooling, harness, model).");
    return this.db.transaction(() => {
      let card: string | null = null;
      if (input.card !== false) {
        const t = this.task();
        const chat = this.setting("chat");
        const c = this.putCard([row], { title: null, how: null, why: null, proposed: null, unknown: null, context: input.context ?? null, options: input.options }, t.id, chat, by);
        card = c.id;
        row.card_id = c.id;
      }
      const cols = Object.keys(row) as (keyof FindingRow)[];
      this.db.prepare(`INSERT INTO findings (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((k) => row[k]));
      this.store.log("finding", `Finding (${row.mark === "+" ? "+" : "−"}): “${title}”`, by, card ? { task: this.setting("task"), card } : {});
      return { finding: row, exists: false, card };
    })();
  }

  /** The card for one finding, or for several that share one cause (their titles as a list; the shared lines given). */
  private putCard(fs: FindingRow[], over: { title: string | null; how: string | null; why: string | null; proposed: string | null; unknown: string | null; context: string | null; options?: string[] }, task: string, chat: string | null, by: Actor) {
    const one = fs.length === 1 ? fs[0]! : null;
    const when = (f: FindingRow) => [f.place, f.happened_at ? new Date(f.happened_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null].filter(Boolean).join(", ");
    const good = fs.every((f) => f.mark === "+");
    const mixed = !good && fs.some((f) => f.mark === "+");
    const levels = [...new Set(fs.map((f) => f.level).filter((l): l is Level => !!l))];
    const went = good ? "went well" : mixed ? "went well or wasn't smooth" : "went wrong or wasn't smooth";
    const how = over.how ?? one?.how, why = over.why ?? one?.why_responsible, proposed = over.proposed ?? one?.proposed, unknown = over.unknown ?? one?.unknown;
    return this.store.createCard(
      {
        task,
        title: (over.title ?? one?.title ?? "").slice(0, 200),
        context: over.context?.trim() || `Self-improvement: the daily review found ${one ? `something that ${went}` : `${fs.length} moments with one cause that ${went}`}${levels.length ? `; responsible: ${levels.map((l) => LEVEL_WORDS[l]).join("; ")}` : ""}. Nothing changes unless you say so in the improvement chat.`,
        body:
          [
            one ? one.what : fs.map((f) => `- ${f.title}${when(f) ? ` (${when(f)})` : ""}`).join("\n"),
            how ? `**How it happened:** ${how}` : null,
            why ? `**Responsible, and why:** ${why}` : null,
            proposed ? `**Proposed classification:** ${proposed}` : null,
            unknown ? `**Not known:** ${unknown}` : null,
            one ? when(one) || null : null,
          ]
            .filter(Boolean)
            .join("\n\n") || null,
        // A card with a decision of its own shows those choices and "Talk about it"; otherwise the usual three.
        options: over.options?.length ? [...over.options, "Talk about it"] : [...FINDING_BUTTONS],
        ref: `finding:${fs.map((f) => f.id).join(",")}`.slice(0, 200),
        responsible: chat,
      },
      by,
    );
  }

  /** Fill in or change an existing finding; its id, card and place in the list stay. "" empties a line. */
  setFinding(id: string, input: { title?: string; what?: string; how?: string; why?: string; proposed?: string; unknown?: string; level?: string }, by: Actor): FindingRow {
    const f = this.finding(id);
    if (!f) throw new Invalid(`No finding ${id}.`);
    const set: Partial<FindingRow> = {};
    if (input.title !== undefined) {
      const t = text(input.title, "The finding's title", 200);
      if (!t) throw new Invalid("A finding needs a title; --title can't be empty.");
      set.title = t;
    }
    if (input.what !== undefined) set.what = text(input.what, "--what", 4000);
    if (input.how !== undefined) set.how = text(input.how, "--how", 4000);
    if (input.why !== undefined) set.why_responsible = text(input.why, "--why", 2000);
    if (input.proposed !== undefined) set.proposed = text(input.proposed, "--proposed", 2000);
    if (input.unknown !== undefined) set.unknown = text(input.unknown, "--unknown", 2000);
    if (input.level !== undefined) {
      set.level = level(input.level);
      if (f.mark === "-" && !set.level) throw new Invalid("A finding that went wrong needs a --level (you, setup, tooling, harness, model).");
    }
    const cols = Object.keys(set) as (keyof FindingRow)[];
    if (!cols.length) throw new Invalid("Nothing to change: give at least one of --title, --what, --how, --why, --proposed, --unknown, --level.");
    this.db.prepare(`UPDATE findings SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...cols.map((k) => set[k] ?? null), f.id);
    this.store.log("finding", `Finding changed (${cols.map((k) => (k === "why_responsible" ? "why" : k)).join(", ")}): “${set.title ?? f.title}”`, by);
    return this.finding(f.id)!;
  }

  /**
   * A new card for existing findings (several: one cause, one card). Their open old cards are taken back in the same
   * step, so nothing is in the user's inbox twice; the findings stay. An old card the user is answering right now refuses it all.
   */
  cardFor(idsIn: string[], input: { title?: string; how?: string; why?: string; proposed?: string; unknown?: string; context?: string; options?: string[] }, by: Actor): { card: string; findings: string[]; closed: string[] } {
    const list = ids(idsIn, "find", "A finding");
    if (!list.length) throw new Invalid("Which finding? Give one or more find_… ids.");
    const fs = list.map((id) => {
      const f = this.finding(id);
      if (!f) throw new Invalid(`No finding ${id}.`);
      return f;
    });
    const over = { title: text(input.title ?? null, "--title", 190), how: text(input.how ?? null, "--how", 4000), why: text(input.why ?? null, "--why", 2000), proposed: text(input.proposed ?? null, "--proposed", 2000), unknown: text(input.unknown ?? null, "--unknown", 2000), context: input.context ?? null, options: input.options };
    if (fs.length > 1 && !over.title) throw new Invalid("One card for several findings needs --title: what they have in common, in words the user knows.");
    return this.db.transaction(() => {
      const t = this.task();
      const closed: string[] = [];
      for (const id of new Set(fs.map((f) => f.card_id).filter((x): x is string => !!x))) {
        const c = this.store.card(id);
        if (c && (c.state === "open" || c.state === "sending")) closed.push(this.store.closeCard(id, "replaced by a new card on the same finding", by).id);
      }
      const c = this.putCard(fs, over, t.id, this.setting("chat"), by);
      this.db.prepare(`UPDATE findings SET card_id = ? WHERE id IN (${fs.map(() => "?").join(", ")})`).run(c.id, ...fs.map((f) => f.id));
      return { card: c.id, findings: fs.map((f) => f.id), closed };
    })();
  }

  // -------------------------------------------------------------- cases
  cases(): CaseRow[] {
    return this.db.prepare(`SELECT * FROM cases ORDER BY created_at DESC`).all() as CaseRow[];
  }
  addCase(input: { mark: string; title: string; situation?: string | null; expected?: string | null; level?: string | null; findings?: string[]; confirmed?: boolean; fact?: string | null; happened?: string | null; other?: string | null; moment?: string | null; replaces?: string | null }, by: Actor): CaseRow {
    const title = text(input.title, "The case's title", 200);
    if (!title) throw new Invalid("A case needs a title (--title).");
    const fs = ids(input.findings, "find", "--finding");
    for (const f of fs) if (!this.finding(f)) throw new Invalid(`No finding ${f}.`);
    const replaces = text(input.replaces ?? null, "--replaces", 60);
    if (replaces) {
      const old = this.mustCase(replaces);
      const newer = this.cases().find((c) => c.replaces === old.id);
      if (newer) throw new Conflict(`“${old.title}” is already replaced by “${newer.title}” (${newer.id}); replace that one.`);
      if (old.verdict === "right") throw new Conflict(`The user said “${old.title}” is right; a case the user approved isn't replaced.`);
    }
    const row: CaseRow = { id: newId("case"), mark: mark(input.mark), title, situation: text(input.situation ?? null, "--situation", 4000), expected: text(input.expected ?? null, "--expected", 4000), level: level(input.level), findings: JSON.stringify(fs), confirmed: input.confirmed ? 1 : 0, created_at: this.now(), created_by: by, verdict: input.confirmed ? "right" : null, verdict_words: null, verdict_at: input.confirmed ? this.now() : null, verdict_told: null, fact: text(input.fact ?? null, "--fact", 2000), happened: text(input.happened ?? null, "--happened", 4000), other: text(input.other ?? null, "--other", 4000), moment: text(input.moment ?? null, "--date", 60), replaces };
    const cols = Object.keys(row) as (keyof CaseRow)[];
    this.db.prepare(`INSERT INTO cases (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((k) => row[k]));
    this.store.log("case", `Case: “${title}”`, by);
    return row;
  }
  confirmCase(id: string, confirmed: boolean, by: Actor): CaseRow {
    const c = this.mustCase(id);
    if (!confirmed && c.verdict !== "right") throw new Conflict(c.verdict ? `The user answered “${c.verdict}” on this case; that stays (only the user takes it back, in Improve).` : "This case isn't confirmed; nothing changed.");
    return this.setVerdict(c.id, confirmed ? "right" : null, null, null, by);
  }
  mustCase(id: string): CaseRow {
    const c = this.db.prepare(`SELECT * FROM cases WHERE id = ?`).get(id.trim()) as CaseRow | undefined;
    if (!c) throw new Invalid(`No case ${id}.`);
    return c;
  }
  setVerdict(id: string, verdict: Verdict | null, words: string | null, told: string | null, by: Actor): CaseRow {
    const c = this.mustCase(id);
    this.db.prepare(`UPDATE cases SET verdict = ?, verdict_words = ?, verdict_at = ?, verdict_told = ?, confirmed = ? WHERE id = ?`).run(verdict, words, verdict ? this.now() : null, told, verdict === "right" ? 1 : 0, c.id);
    this.store.log("case", `Case ${verdict ? { right: "is right", "not right": "is not right", talk: "to talk about" }[verdict] : `open again${c.verdict ? ` (was: ${c.verdict})` : ""}`}: “${c.title}”${words ? ` “${words.slice(0, 400)}”` : ""}`, by);
    return this.mustCase(id);
  }
  /**
   * The user's tap on a case in the tab (null: undo). "Not right" and "talk about it" go to the improvement chat with their
   * words, and so does the undo of one that went there. Told first, kept after: if the chat can't be told, nothing
   * changes and the user sees why. `seen` is the verdict their page showed: a tap on an old page is refused, never applied.
   */
  async judge(id: string, verdict: Verdict | null, words: string | null, seen: Verdict | null, send: (chat: string, text: string) => Promise<string>): Promise<CaseRow> {
    const c = this.mustCase(id);
    if ((c.verdict ?? null) !== seen) throw new Conflict("This case changed in the meantime; nothing was saved. Look again.");
    if (verdict && this.cases().some((x) => x.replaces === c.id)) throw new Conflict("A newer version replaced this case; nothing was saved. Answer on that one.");
    if (verdict && c.verdict && c.verdict !== "talk") throw new Conflict("This case already has your answer; undo it first.");
    const w = text(words, "What you wrote", MAX_WRITTEN);
    // A talk that is settled with "right" is told too: the chat is waiting on it.
    const to = verdict === "right" || verdict === null ? c.verdict_told : this.setting("chat");
    if (!to && verdict && verdict !== "right") throw new Conflict("No improvement chat is set up, so nobody would get this; nothing was saved.");
    let told: string | null = null; // who really got it: the chief, if the improvement chat is gone
    if (to) {
      const line = verdict === "not right" ? "Not right" : verdict === "talk" ? "Talk about it" : verdict === "right" ? "Right" : "Undone";
      const how = verdict === null ? `The user took back “${c.verdict}” on the case “${c.title}” in Improve; it is open again.` : `${line} on the case “${c.title}” in Improve.${verdict === "not right" ? (w ? " Not used as a case." : " The user wrote nothing with it: it isn't used as a case, and no new draft is asked for.") : ""}`;
      told = await send(to, `${w ? `${line}: ${w}` : line}\n\n---\n[Desk] ${how} (${c.id})`);
    }
    return this.setVerdict(c.id, verdict, w, verdict === null ? null : told, "user");
  }
  /** For agents: every case with the user's verdict and what it replaces. */
  caseList() {
    const all = this.cases();
    return all.map((c) => ({ ...c, findings: JSON.parse(c.findings) as string[], verdict: c.verdict ?? "none", ...caseParts(c), text: c.situation, created_at: new Date(c.created_at).toISOString(), verdict_at: c.verdict_at ? new Date(c.verdict_at).toISOString() : null, replacedBy: all.find((x) => x.replaces === c.id)?.id ?? null }));
  }

  // -------------------------------------------------------------- changelog
  changes(): ChangeRow[] {
    return this.db.prepare(`SELECT * FROM changelog ORDER BY at DESC`).all() as ChangeRow[];
  }
  logChange(input: { title: string; part: string; before?: string | null; after?: string | null; why?: string | null; chat?: string | null; findings?: string[]; cases?: string[] }, by: Actor): ChangeRow {
    const title = text(input.title, "The change's title", 200);
    if (!title) throw new Invalid("A change needs a title (--title): what changed, in words the user knows.");
    const part = text(input.part, "--where", 120);
    if (!part) throw new Invalid("A change needs --where: the part that changed (e.g. the chief's rules, a skill's name, card instructions).");
    const chat = text(input.chat ?? null, "--chat", 40);
    if (chat && !/^thr_[A-Za-z0-9]+$/.test(chat)) throw new Invalid(`--chat must be a chat id (thr_…), got "${chat}".`);
    const row: ChangeRow = { id: newId("chg"), title, part, before: text(input.before ?? null, "--before", 20000), after: text(input.after ?? null, "--after", 20000), why: text(input.why ?? null, "--why", 2000), chat, findings: JSON.stringify(ids(input.findings, "find", "--finding")), cases: JSON.stringify(ids(input.cases, "case", "--case")), at: this.now(), by };
    if (!row.before && !row.after) throw new Invalid("A change needs the exact text: --after (and --before when something was replaced).");
    const cols = Object.keys(row) as (keyof ChangeRow)[];
    this.db.prepare(`INSERT INTO changelog (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((k) => row[k]));
    this.store.log("change", `Changed (${part}): “${title}”`, by);
    return row;
  }

  /** Everything the Improve screen shows. */
  view() {
    const f = this.findings();
    return {
      chat: this.setting("chat"),
      task: this.setting("task"),
      findings: f.map((x) => ({ id: x.id, mark: x.mark, title: x.title, what: x.what, how: x.how, whyResponsible: x.why_responsible, proposed: x.proposed, unknown: x.unknown, level: x.level, place: x.place, happenedAt: x.happened_at, link: x.link, cardId: x.card_id, foundAt: x.found_at })),
      cases: this.cases().map((c, _i, all) => ({ id: c.id, mark: c.mark, title: c.title, ...caseParts(c), expected: c.expected, level: c.level, findings: JSON.parse(c.findings) as string[], verdict: c.verdict, words: c.verdict_words, verdictAt: c.verdict_at, replaces: c.replaces, replacedBy: all.find((x) => x.replaces === c.id)?.id ?? null, createdAt: c.created_at })),
      changes: this.changes().map((c) => ({ id: c.id, title: c.title, part: c.part, before: c.before, after: c.after, why: c.why, chat: c.chat, findings: JSON.parse(c.findings) as string[], cases: JSON.parse(c.cases) as string[], at: c.at })),
    };
  }
}
export type ImproveView = ReturnType<Improve["view"]>;
