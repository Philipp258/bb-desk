// What Desk does with bb: answers and messages from a card go to its responsible chat, a task started with its
// chat, chats started under a task's chat inheriting it, dates becoming cards, failed job runs becoming cards,
// archived responsible chats handing over to the chief, and replies to what the user wrote on cards read back from the chat.
// bb is reached only through the small `Bb` interface below, so tests can stand in for it.
import { apartFor, type Apart } from "./apart.js";
import type { Pick } from "./chat-model.js";
import { Conflict, Invalid, MAX_TITLE, NotFound, Store, type Actor, type AskRow, type Card, type ItemAnswer, type Stuck, type TaskRow, text } from "./store.js";
import { MAX_WHY, MAX_WRITTEN } from "./limits.js";
import { stampOf } from "./screen.js";

export type ThreadInfo = {
  id: string;
  title: string | null;
  status: string;
  parentThreadId: string | null;
  projectId: string;
  environmentId: string | null;
  archivedAt: number | null;
  deletedAt?: number | null;
  originPluginId?: string | null;
  updatedAt?: number;
  statusChangedAt?: number;
};
export type TimelineRow = { id?: string; role?: string; text?: string; createdAt?: number; turnId?: string; kind?: string };
export type Automation = {
  id: string;
  projectId: string;
  name: string;
  enabled: boolean;
  trigger: { triggerType: string; cron?: string; timezone?: string };
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastRunStatus: string | null;
  lastRunThreadId: string | null;
  lastError: string | null;
};
export type AutomationRun = { id: string; automationId: string; threadId: string | null; status: string; error: string | null; skipReason?: string | null; startedAt: number | null; finishedAt: number | null; scheduledFor?: number | null };

export type TimelineCursor = { anchorId: string; anchorSeq: number };
export interface Bb {
  thread(id: string): Promise<ThreadInfo | null>;
  send(threadId: string, text: string): Promise<"sent" | "queued">;
  spawn(args: { projectId: string; environmentId: string | null; parentThreadId: string | null; title: string; prompt: string; model: string; reasoningLevel: string; permissionMode: string; serviceTier: string; providerId: string; taskId?: string; skipInherit?: boolean; apart?: boolean }): Promise<string>;
  /** A new empty folder for one chat, in bb's personal project: its environment id. A chat started below another takes that one's folder unless it is given one. */
  ownFolder(name: string): Promise<string>;
  dropFolder(environmentId: string): Promise<void>;
  /** The permission modes a provider knows. */
  modes(providerId: string): Promise<string[]>;
  /** One page of a chat's timeline, newest first page without a cursor; `older` reads the page before it. */
  timeline(threadId: string, older?: TimelineCursor | null): Promise<{ rows: TimelineRow[]; older: TimelineCursor | null }>;
  /** The texts of the messages waiting to reach a chat. */
  queued(threadId: string): Promise<string[]>;
  /** Why a chat stopped with an error, in the provider's words; null: it doesn't say. */
  lastError(threadId: string): Promise<string | null>;
  automations(): Promise<Automation[]>;
  runs(projectId: string, automationId: string): Promise<AutomationRun[]>;
  changed(): void;
}

export type Settings = {
  chief: string;
  childModel: string;
  childReasoning: string;
  childPermission: string;
  childTier: string;
  childProvider: string;
  /** Whose chats get an empty folder of their own (src/apart.ts). */
  apart: Apart;
};

const q = (s: string) => `“${s.replace(/[“”]/g, '"')}”`;

/** bb's own id for chats without a project, the same in every bb. */
export const PERSONAL_PROJECT = "proj_personal";

/**
 * What a brand-new chat is linked to. `skip`: the user started it themselves, so it has no task.
 * `{ task }`: task start put that task on the chat. `inherit`: the parent's task.
 */
export function linkForNewChat(meta: { task?: unknown; skipInherit?: unknown } | null | undefined): "skip" | "inherit" | { task: string } {
  if (meta?.skipInherit === true) return "skip";
  if (typeof meta?.task === "string" && meta.task) return { task: meta.task };
  return "inherit";
}

export class Desk {
  constructor(
    readonly store: Store,
    private bb: Bb,
    private settings: () => Settings,
  ) {}

  /** The chief's chat, or "" while none is set. */
  get chief() {
    return this.settings().chief;
  }
  /** The chief's chat, where one is needed: without one nothing is sent, and the user reads why. */
  mustChief(): string {
    if (!this.chief) throw new Conflict("No chat is responsible for this, and no chief is set yet. In the chat that should be the chief, run: bb desk setup");
    return this.chief;
  }

  /** A chat that can take a message: exists, not archived, not deleted. Throws when bb can't be asked. */
  async usable(threadId: string | null): Promise<ThreadInfo | null> {
    if (!threadId) return null;
    // A failed lookup is not "gone": it throws, so the caller fails visibly instead of rerouting.
    const t = await this.bb.thread(threadId);
    return t && !t.archivedAt && !t.deletedAt ? t : null;
  }

  /** Where answers and questions about a card go: the card's own chat, else its task's, else the chief. */
  async targetFor(card: Card): Promise<{ thread: string; why: string }> {
    const task = this.store.mustTask(card.task_id);
    if (card.responsible && (await this.usable(card.responsible))) return { thread: card.responsible, why: "the card's chat" };
    if (task.responsible && (await this.usable(task.responsible))) return { thread: task.responsible, why: "the task's responsible chat" };
    return { thread: this.mustChief(), why: "the chief (no responsible chat)" };
  }

  /** The chat responsible for a task, or the chief. */
  async taskTarget(task: TaskRow): Promise<string> {
    if (task.responsible && (await this.usable(task.responsible))) return task.responsible;
    return this.mustChief();
  }

  // -------------------------------------------------------------- answering a card
  /**
   * The user's answer to a card, in one step: a button, their own words, the rows of a group card, or a send from its page.
   * The card is claimed first (a second tap can't answer twice), then the message goes to the responsible chat; only
   * when bb accepted it is the card answered. A failure leaves the card open with the reason on it.
   */
  /** Sends still running after answer() returned (wait: false); tests and shutdown can wait for them. */
  private inFlight = new Set<Promise<unknown>>();
  async idle() {
    await Promise.allSettled([...this.inFlight]);
  }

  /**
   * The user's answer to a card. Recorded at once (one answer per card: the card is "sending" and can't be answered again).
   * With wait: false it returns right then and the send to the chat goes on here in the background, so the inbox
   * moves on at once; a failure puts the card back (open, with the reason, and a problem), no confirmation within
   * the send's time-out makes it unsure, both visible in the inbox. With wait: true it returns when bb confirmed.
   * `drawing`: the one on the user's screen (stampOf). If the agent has redrawn the card since, it is told.
   */
  async answer(cardId: string, a: { kind: "option"; option: string } | { kind: "text"; text: string } | { kind: "items"; items: ItemAnswer[] } | { kind: "page"; text: string } | { kind: "dismiss"; reason?: string }, opts: { wait?: boolean; drawing?: string } = {}): Promise<Card> {
    const card = this.store.mustCard(cardId);
    let answer: string;
    if (a.kind === "option") {
      if (!card.options.includes(a.option)) throw new Invalid(`“${a.option}” isn't one of this card's buttons.`);
      answer = a.option;
    } else if (a.kind === "items") {
      if (!card.items.length) throw new Invalid("This card has no rows.");
      const labels = new Set(card.items.map((i) => i.label));
      for (const it of a.items) if (!labels.has(it.label)) throw new Invalid(`“${it.label}” isn't a row of this card.`);
      if (!a.items.length) throw new Invalid("No row was decided.");
      const by = new Map(a.items.map((i) => [i.label, i.answer]));
      answer = card.items.map((i) => `${i.label}: ${by.get(i.label) === "yes" ? "yes" : by.get(i.label) === "no" ? "no" : "not decided"}`).join("\n");
    } else if (a.kind === "dismiss") {
      const why = (a.reason ?? "").trim();
      answer = why ? `Dismissed: ${why}` : "Dismissed";
      if (answer.length > MAX_WRITTEN + 20) throw new Invalid(`The reason is too long (${why.length} characters, at most ${MAX_WRITTEN}).`);
    } else {
      answer = a.text.trim();
      if (!answer) throw new Invalid("The answer is empty.");
      if (answer.length > MAX_WRITTEN) throw new Invalid(`The answer is too long (${answer.length} characters, at most ${MAX_WRITTEN}).`);
    }
    // Plain facts handled by code: a card the plugin made for a date answers itself.
    if ((card.source === "due" || card.source === "back" || card.source === "job") && (a.kind === "option" || a.kind === "dismiss")) return this.answerOwn(card, answer);

    const { attempt } = this.store.beginAnswer(card.id, answer, a.kind);
    this.bb.changed();
    const older = !!opts.drawing && opts.drawing !== (card.screen && stampOf(card.screen));
    const run = this.deliverAnswer(card, attempt, answer, a.kind, older);
    if (opts.wait !== false) return run;
    const p = run.catch(() => undefined).finally(() => this.inFlight.delete(p));
    this.inFlight.add(p);
    return this.store.mustCard(card.id);
  }

  private async deliverAnswer(card: Card, attempt: string, answer: string, kind: string, older: boolean): Promise<Card> {
    const a = { kind };
    let target: { thread: string; why: string };
    let sending = false;
    try {
      target = await this.targetFor(card);
      this.store.sendingTo(card.id, attempt, target.thread);
      const task = this.store.mustTask(card.task_id);
      // The user's words first, exactly as the user gave them; Desk's context after a rule, marked [Desk], in neutral words.
      const how = a.kind === "page" ? "Sent from the page behind" : a.kind === "option" ? "Tapped on" : a.kind === "items" ? "Rows marked on" : a.kind === "dismiss" ? "Dismissed (Dismiss: the user wants it gone, nothing more asked) on" : "Answer to";
      const wrote = this.store.asks(card.id).some((x) => x.status !== "failed");
      const msg = deskNote(answer, `${how} your card ${q(card.title)} in task ${q(task.title)}${task.state === "open" ? "" : ", which is closed"}. The card has left the inbox.${older ? " You have redrawn this card, but the user still had the version before your last change on screen when they answered: the answer is to that version, and they haven't seen the new one." : ""}${wrote ? " They had also written on it before: what you already did on those words, don't do again." : ""} (${card.id}, ${task.id})`);
      sending = true;
      const delivery = await this.bb.send(target.thread, msg);
      const done = this.store.finishAnswer(card.id, attempt, answer, kind, target.thread, delivery, "user");
      if (!done) {
        // A late confirmation of an attempt the user already settled: the chat may now hold two answers. Say so.
        this.store.problem(`late:${card.id}`, `A late answer to “${card.title}” reached its chat after all`, `bb confirmed “${answer.slice(0, 200)}” only after the card had moved on. The chat may have two answers from you; look in it.`);
        this.bb.changed();
        return this.store.mustCard(card.id);
      }
      if (task.state !== "open") this.store.log("answer", `Answered after its task was closed.`, "desk", { task: task.id, card: card.id });
      if (a.kind === "page") this.store.pageSent(card.id, answer, delivery);
      if (this.chief && target.thread === this.chief && card.responsible !== this.chief && this.store.mustTask(card.task_id).responsible !== this.chief)
        this.store.log("answer", `Sent to the chief: ${target.why}`, "desk", { task: card.task_id, card: card.id });
      this.bb.changed();
      return done;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (sending && e instanceof Unsure) {
        this.store.markUnsure(card.id, attempt, `bb didn't confirm the answer: ${m}. It may have reached the chat.`);
        this.bb.changed();
        throw new Error(`bb didn't confirm your answer (${m}). It may have arrived: look in its chat, then say on the card whether it did.`);
      }
      this.store.failAnswer(card.id, attempt, `Couldn't send the answer to the chat: ${m}`);
      this.store.problem(`answer:${card.id}`, `An answer to the card ${q(card.title)} didn't reach its chat`, m);
      this.bb.changed();
      throw new Error(`Couldn't send the answer to the chat: ${m}. The card is open again; nothing was answered.`);
    }
  }

  /** Cards Desk made itself (a due date, a "comes back" date): their buttons act directly. */
  private async answerOwn(card: Card, option: string): Promise<Card> {
    const { attempt } = this.store.beginAnswer(card.id, option, "option");
    let done: Card;
    try {
      const task = this.store.mustTask(card.task_id);
      if (card.source === "due" && option === "Done" && task.state === "open") this.store.closeTask(task.id, "Done (from the due card)", "user");
      done = this.store.finishAnswer(card.id, attempt, option, "option", null, "none", "user")!;
    } catch (e) {
      this.store.failAnswer(card.id, attempt, e instanceof Error ? e.message : String(e));
      this.bb.changed();
      throw e;
    }
    // The user's answer is recorded. Telling the task's chat is separate: if that fails, it is retried, never undone.
    const task = this.store.mustTask(card.task_id);
    if (card.source !== "job" && task.responsible) {
      this.store.setNotify(card.id, task.responsible, `[Desk] The ${card.source === "due" ? "due" : "comes-back"} card ${q(card.title)} (${card.id}) of the task ${q(task.title)} (${task.id}) was answered in the inbox: ${option}${card.source === "due" && option === "Done" ? ". The task is closed." : "."}`);
      await this.deliverNotifies(card.id);
    }
    this.bb.changed();
    return done;
  }

  /** Messages about answers Desk handled itself, still owed to a chat: delivered now, or retried each minute. */
  async deliverNotifies(only?: string) {
    for (const n of this.store.pendingNotifies()) {
      if (only && n.id !== only) continue;
      const card = this.store.mustCard(n.id);
      try {
        const to = (await this.usable(n.notify_to)) ? n.notify_to : this.mustChief();
        await this.bb.send(to, n.notify_text);
        this.store.setNotify(n.id, null, null);
        this.store.resolve(`notify:${n.id}`);
      } catch (e) {
        this.store.problem(`notify:${n.id}`, `Your answer to “${card.title}” is recorded, but its chat hasn't been told yet`, `${e instanceof Error ? e.message : String(e)}\nDesk tries again every minute.`);
      }
    }
  }

  // -------------------------------------------------------------- where a card stands in the inbox
  private telling = false;
  /**
   * The chief hears of every card nobody has placed yet, and of every card the user moved. Called right
   * after a card is made or moved, and every minute, to catch cards made in other ways and messages that failed. Without a
   * chief, cards stay ordered by priority, due date and age.
   */
  async tellPlaces() {
    if (this.telling) return;
    if (!this.chief) return this.store.resolve("places");
    this.telling = true;
    try {
      if (!(await this.usable(this.chief))) return; // told once it is back; that it is gone is a problem of its own
      for (;;) {
        const inbox = this.store.inbox();
        const untold = inbox.filter((c) => c.place_told === null);
        const moved = untold.find((c) => c.place_by === "user");
        const batch = moved ? [moved] : untold;
        if (!batch.length) {
          this.store.resolve("places");
          break;
        }
        const told = () => batch.forEach((c) => this.store.placeTold(c.id, c.place_at));
        try {
          await this.bb.send(this.chief, moved ? movedNote(moved, inbox) : newNote(batch, inbox));
        } catch (e) {
          if (e instanceof Unsure) told(); // it may have arrived: not sent a second time, and said below
          throw e;
        }
        told();
        this.store.resolve("places-unsure");
      }
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (e instanceof Unsure) this.store.problem("places-unsure", "The chief may not know about new cards to put in order", `${m}\nThey stand by their priority. The list of all cards says which ones it hasn't placed.`);
      else this.store.problem("places", "The chief couldn't be told about cards to put in order", `${m}\nNew cards stand by their priority until then. Desk tries again every minute.`);
      this.bb.changed();
    } finally {
      this.telling = false;
    }
  }
  /** Runs tellPlaces in the background, so the command or tap that caused it returns at once. */
  tellPlacesSoon() {
    const p = this.tellPlaces().finally(() => this.inFlight.delete(p));
    this.inFlight.add(p);
  }
  userPlaces(cardId: string, before: string | null, why: string | null): Card {
    const c = this.store.placeCard(cardId, before ? { before } : "last", why, "user");
    this.bb.changed();
    this.tellPlacesSoon();
    return c;
  }

  // -------------------------------------------------------------- what the user writes on a card
  /**
   * The user's words on a card. The card stays open; its agent judges from the words whether they settle it (`bb desk card
   * done`) or want a reply, which is read back from the chat (collectAnswers). With wait: false it returns once the words
   * are recorded; how the sending went stands with them on the card.
   */
  async askOnCard(cardId: string, txt: string, opts: { wait?: boolean; again?: string } = {}) {
    const ask = this.store.beginAsk(cardId, txt, opts.again);
    this.bb.changed();
    const run = this.deliverAsk(this.store.mustCard(cardId), ask, !!opts.again);
    if (opts.wait !== false) return run;
    const p = run.catch(() => undefined).finally(() => this.inFlight.delete(p));
    this.inFlight.add(p);
    return ask;
  }
  private async deliverAsk(card: Card, ask: AskRow, again: boolean): Promise<AskRow> {
    let sending = false;
    try {
      const target = await this.targetFor(card);
      const task = this.store.mustTask(card.task_id);
      this.store.askTo(ask.id, target.thread);
      sending = true;
      const delivery = await this.bb.send(target.thread, askNote(card, ask, task, again));
      this.store.askSent(ask.id, target.thread, delivery);
      return this.store.ask(ask.id)!;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (sending && e instanceof Unsure) {
        this.store.askUnsure(ask.id, m);
        throw new Error(`bb didn't confirm your message (${m}). Desk looks in its chat whether it arrived.`);
      }
      this.store.askFailed(ask.id, m);
      throw new Error(`Couldn't send it to the chat: ${m}`);
    } finally {
      this.bb.changed();
    }
  }

  /**
   * Replies to what the user wrote on cards come from the chat itself: the agent's text after that message, which carries
   * its id, so the right one is found even when it waited behind other work. Where no reply can come any more, or none has
   * for long, the message says why and the card is the user's again; that is looked at anew each time.
   */
  async collectAnswers(onlyThread?: string, now = Date.now()): Promise<number> {
    let n = 0;
    let moved = false;
    const pending = this.store.pendingAsks().filter((a) => a.thread_id && (!onlyThread || a.thread_id === onlyThread));
    const byThread = new Map<string, typeof pending>();
    for (const a of pending) byThread.set(a.thread_id!, [...(byThread.get(a.thread_id!) ?? []), a]);
    for (const [threadId, asks] of byThread) {
      const stuck = (a: AskRow, s: Stuck | null, why: string | null = null) => {
        if (this.store.askStuck(a.id, s, why)) moved = true;
      };
      /** Nothing is wrong so far; after half an hour the user hears that there is no reply yet. */
      const wait = (a: AskRow) => stuck(a, now - a.at > REPLY_LATE_MS ? "late" : null);
      let t: ThreadInfo | null;
      try {
        t = await this.bb.thread(threadId);
      } catch {
        asks.forEach((a) => now - a.at > REPLY_LATE_MS && wait(a)); // bb can't be asked right now: next time
        continue;
      }
      const busy = !!t && ["active", "starting", "stopping"].includes(t.status);
      const over = !t || !!t.archivedAt || !!t.deletedAt;
      if (busy && !over && asks.every((a) => a.status === "sent")) {
        asks.forEach(wait); // the reply isn't finished
        continue;
      }
      // Read back page by page until every message is found, or the chat's start, or a page older than the
      // oldest message (a busy chat may have pushed it out of the newest page).
      let rows: TimelineRow[] = [];
      let complete = false;
      let queue: string[] = [];
      try {
        let cursor: TimelineCursor | null | undefined = undefined;
        const oldest = Math.min(...asks.map((a) => a.at));
        for (let page = 0; t && page < 40; page++) {
          const r: { rows: TimelineRow[]; older: TimelineCursor | null } = await this.bb.timeline(threadId, cursor);
          rows = [...r.rows, ...rows];
          const found = asks.every((a) => rows.some((x) => says(x, a.id)));
          const first = r.rows.find((x) => typeof x.createdAt === "number")?.createdAt;
          if (found || !r.older || (first !== undefined && first < oldest - 60_000)) {
            complete = true;
            break;
          }
          cursor = r.older;
        }
        if (!over && asks.some((a) => !rows.some((x) => says(x, a.id)))) queue = await this.bb.queued(threadId);
        this.store.resolve(`collect:${threadId}`);
      } catch (e) {
        // A deleted chat has nothing to read any more; that is no failure of reading.
        if (!over) {
          this.store.problem(`collect:${threadId}`, `Couldn't read a chat for the reply to what you wrote on a card`, `${t?.title ?? threadId}: ${e instanceof Error ? e.message : String(e)}`);
          asks.forEach((a) => now - a.at > REPLY_LATE_MS && wait(a));
          continue;
        }
      }
      const failed = t?.status === "error";
      const why = failed && !over ? await this.bb.lastError(threadId).catch(() => null) : null;
      for (const a of asks) {
        const young = now - a.at < SETTLE_MS;
        const at = rows.map((r) => says(r, a.id)).lastIndexOf(true);
        if (at < 0) {
          if (over) {
            if (a.status === "unsure") this.store.askFailed(a.id, "Its chat was closed before it arrived."), (moved = true);
            else stuck(a, "gone");
          } else if (queue.some((x) => x.includes(a.id))) {
            if (a.status === "unsure") this.store.askSent(a.id, threadId, "queued"), (moved = true);
            if (failed) stuck(a, "error", why);
            else wait(a);
          } else if (complete && !young) {
            // Neither in the chat nor waiting for it.
            if (a.status === "unsure") this.store.askFailed(a.id, "It didn't arrive in its chat."), (moved = true);
            else {
              const c = this.store.card(a.card_id);
              stuck(a, "lost");
              this.store.problem(`collect-miss:${a.id}`, `What you wrote on “${c?.title ?? a.card_id}” isn't in its chat`, `Desk couldn't find it in ${t?.title ? `“${t.title}”` : "its chat"} or among the messages waiting for it. The card says so; you can send it again there.`);
            }
          }
          continue;
        }
        if (a.status === "unsure") this.store.askSent(a.id, threadId, "sent"), (moved = true); // it arrived after all
        this.store.resolve(`collect-miss:${a.id}`); // found after all
        if (busy && !over) {
          wait(a);
          continue;
        }
        // Several messages on one card can reach the agent together: the reply is the last one's.
        const siblings = this.store.asks(a.card_id).filter((x) => x.id !== a.id).map((x) => x.id);
        let from = at + 1;
        while (rows[from]?.role === "user" && siblings.some((id) => says(rows[from]!, id))) from++;
        const after: string[] = [];
        let ended = false;
        for (const r of rows.slice(from)) {
          if (r.role === "user") {
            ended = true;
            break;
          }
          if (r.role === "assistant" && r.text?.trim()) after.push(r.text.trim());
        }
        if (failed && !over && !ended) stuck(a, "error", why); // it broke off in the middle of this one
        else if (after.length) {
          this.store.askAnswered(a.id, from > at + 1 ? "" : after.join("\n\n"));
          n++;
        } else if (over) stuck(a, "gone");
        else if (!young) stuck(a, "silent");
      }
    }
    if (n || moved) this.bb.changed();
    return n;
  }

  // -------------------------------------------------------------- "tell it what changed"
  async tellTask(taskId: string, txt: string) {
    const task = this.store.mustTask(taskId);
    const s = txt.trim();
    if (!s) throw new Invalid("Nothing to tell: the text is empty.");
    text(s, "The message", MAX_WRITTEN);
    const target = await this.taskTarget(task);
    const delivery = await this.bb.send(target, deskNote(s, `Written on the screen of the task ${q(task.title)}, under "Tell it what changed". (${task.id})`));
    this.store.log("told", `You said: ${s.slice(0, 500)} (to ${target}${delivery === "queued" ? ", queued" : ""})`, "user", { task: task.id });
    this.bb.changed();
    return { to: target, delivery };
  }

  // -------------------------------------------------------------- handing a task over (the You / Agent switch)
  private handing = new Set<string>();
  /**
   * The user tapped You or Agent on a task's screen. The responsible chat is told first (else the chief), and the task
   * changes hands only when bb took the message; so the switch never shows a hand-over nobody knows of:
   * - bb refuses the message, or can't be asked: nothing changed, the user sees why, and it is a problem in the app.
   * - bb doesn't confirm it: nothing changed here, the message may have arrived; the user is told both. The message itself
   *   tells the chat to go by what `bb desk task show` says, and tapping again settles it.
   * - It is already theirs (a second tap, another device): nothing is sent. While one is on its way, another is refused.
   */
  async handOver(taskId: string, owner: "you" | "agent"): Promise<{ owner: "you" | "agent"; to: string | null; delivery: "sent" | "queued" | "none"; noChat: boolean }> {
    const task = this.store.mustTask(taskId);
    if (task.state !== "open") throw new Conflict("This task is closed: reopen it to hand it over.");
    if (task.owner === owner) return { owner, to: null, delivery: "none", noChat: false };
    if (this.handing.has(task.id)) throw new Conflict("This task is being handed over right now.");
    this.handing.add(task.id);
    const name = owner === "you" ? "you" : "the agent";
    const key = `handover:${task.id}`;
    let sending = false;
    let told = false;
    try {
      const own = task.responsible ? await this.usable(task.responsible) : null;
      const to = own ? own.id : this.mustChief();
      const what = owner === "agent" ? `The user handed the task ${q(task.title)} to you: on its screen they switched who has it from You to Agent.` : `The user took over the task ${q(task.title)} from you: on its screen they switched who has it from Agent to You (themselves).`;
      const msg = `[Desk] ${what}${own ? "" : " It has no responsible chat, so this comes to you as the chief."} They wrote nothing with it, and nothing else on the task changed. \`bb desk task show ${task.id}\` shows who has it now, if in doubt.`;
      sending = true;
      const delivery = await this.bb.send(to, msg);
      sending = false;
      told = true;
      const now = this.store.mustTask(task.id);
      if (now.owner !== owner) this.store.updateTask(task.id, { owner }, "user");
      this.store.log("told", `${own ? "Its chat" : "The chief (no responsible chat)"} was told that ${name === "you" ? "you have" : "the agent has"} it now${delivery === "queued" ? " (it reads it when its current turn ends)" : ""}`, "desk", { task: task.id });
      this.store.resolve(key);
      return { owner, to, delivery, noChat: !own };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const still = `“${task.title}” is still with ${owner === "you" ? "the agent" : "you"}`;
      if (sending && e instanceof Unsure) {
        this.store.problem(key, `${still}: its chat may or may not have been told that ${name} should have it`, `${m}\nThe task didn't change hands. Tap ${owner === "you" ? "You" : "Agent"} on its screen again to settle it.`);
        throw new Unsure(`bb didn't confirm the message to its chat (${m}), so the task stays with ${owner === "you" ? "the agent" : "you"}. The chat may have got it; tap again to settle it.`);
      }
      if (told) {
        this.store.problem(key, `${still}: its chat was told, but the change couldn't be saved`, `${m}\nTap the switch on its screen again.`);
        throw new Error(`its chat was told, but the change couldn't be saved (${m}): tap again.`);
      }
      this.store.problem(key, `${still}: its chat couldn't be told`, `${m}\nThe task didn't change hands; nothing was sent.`);
      throw new Error(`its chat couldn't be told (${m}), so the task stays with ${owner === "you" ? "the agent" : "you"}.`);
    } finally {
      this.handing.delete(task.id);
      this.bb.changed();
    }
  }
  /** A hand-over cut off by a restart: whether its chat was told is unknown, and the user is told so. */
  cutOffHandOvers() {
    for (const r of this.store.cutOffRequests("taskHandOver", 2 * 60_000, "Desk was interrupted while handing the task over.")) {
      const t = this.store.task(r.ref?.split("#")[0] ?? "");
      if (!t) continue;
      this.store.problem(`handover:${t.id}`, `Handing “${t.title}” over was interrupted`, `Desk restarted while telling its chat, which may or may not know. The task is with ${t.owner === "you" ? "you" : "the agent"}. Tap the switch on its screen again if that isn't what you wanted.`);
      this.bb.changed();
    }
  }

  // -------------------------------------------------------------- a task and its chat in one step
  async startTask(args: { by: string; task: Parameters<Store["createTask"]>[0]; prompt: string; chatTitle?: string; model?: string; reasoning?: string; permission?: string; tier?: string; provider?: string; environment?: string }) {
    const caller = await this.bb.thread(args.by);
    if (!caller) throw new NotFound(`The chat starting this (${args.by}) wasn't found.`);
    const prompt = args.prompt.trim();
    if (!prompt) throw new Invalid("--prompt is empty: the new chat needs its first message.");
    const task = this.store.createTask(args.task, args.by);
    const s = this.settings();
    const rule = args.environment ? undefined : apartFor(s.apart, args.provider ?? s.childProvider, args.model ?? s.childModel);
    const apart = !!rule;
    let folder: string | null = null;
    const spawn = async (parent: string | null) => {
      if (apart) folder ??= await this.bb.ownFolder(task.title);
      return this.bb.spawn({
        projectId: folder ? PERSONAL_PROJECT : caller.projectId,
        environmentId: folder ?? args.environment ?? caller.environmentId,
        apart,
        parentThreadId: parent,
        title: args.chatTitle?.trim() || task.title,
        prompt: `${prompt}\n\n(This chat is responsible for the task ${q(task.title)}, ${task.id}, in Desk.)`,
        model: args.model ?? s.childModel,
        reasoningLevel: args.reasoning ?? s.childReasoning,
        permissionMode: args.permission ?? (rule?.mode || s.childPermission),
        serviceTier: args.tier ?? s.childTier,
        providerId: args.provider ?? s.childProvider,
        taskId: task.id,
      });
    };
    let threadId: string;
    let note: string | null = null;
    try {
      try {
        threadId = await spawn(args.by);
      } catch (e) {
        // bb refuses chats nested too deep (three levels below a top-level chat): start it at top level instead.
        if (!/parent thread is invalid/i.test(e instanceof Error ? e.message : String(e))) throw e;
        threadId = await spawn(null);
        note = `bb didn't take the new chat as a child of this one (“Parent thread is invalid”: chats can be nested only three levels deep), so it was started at top level in the same project. It is linked to the task and responsible for it; it isn't under your chat in bb's tree.`;
        this.store.log("note", `Its chat was started at top level: bb refused it as a child of ${args.by} (too deep).`, "desk", { task: task.id });
      }
    } catch (e) {
      // Nothing half-made: the task is taken back, and the caller gets why.
      const m = e instanceof Error ? e.message : String(e);
      try {
        this.store.discardTask(task.id);
      } catch {
        // bb made the chat after all (it is linked to the task by now) but didn't confirm in time: keep both.
        this.store.problem(`start:${task.id}`, `Not sure the chat for the task ${q(task.title)} started properly`, m);
        this.bb.changed();
        throw new Error(`bb didn't confirm starting the chat (${m}), but a chat for the task ${task.id} exists and is linked to it. The task is kept: look at it with bb desk task show ${task.id}.`);
      }
      this.bb.changed();
      throw new Error(`Nothing was made: the chat for the task couldn't be started (${m}), so the task was taken back too. Try again, or make the task alone with bb desk task new and start a chat yourself.`);
    }
    this.store.linkChat(threadId, task.id, "start", args.by, true);
    this.bb.changed();
    return { task: this.store.task(task.id)!, thread: threadId, note };
  }

  /**
   * A chat the user starts in Desk: a child of the chief, in the chief's project and folder. While no chief is set it
   * stands on its own, in bb's personal project (what bb uses for "no project").
   * The first message is the user's words only. It is not linked to the chief's task.
   */
  async startChat(args: { title?: string; prompt: string; pick?: Pick }): Promise<{ thread: string; title: string }> {
    const prompt = args.prompt.trim();
    if (!prompt) throw new Invalid("The new chat needs a first message.");
    text(prompt, "The first message", MAX_WRITTEN);
    const chief = this.chief ? await this.usable(this.chief) : null;
    if (this.chief && !chief) throw new NotFound("The chief's chat isn't there (archived or deleted), so no chat was started. `bb desk setup` in another chat makes that one the chief.");
    if (chief && !chief.projectId) throw new Invalid("The chief's chat has no project, so no chat was started.");
    const rawTitle = args.title?.trim() || prompt.split("\n").find((l) => l.trim()) || "Chat";
    const title = rawTitle.slice(0, 200);
    const s = this.settings();
    const provider = args.pick?.providerId ?? s.childProvider;
    const rule = apartFor(s.apart, provider, args.pick?.model ?? s.childModel);
    const apart = !!rule;
    let permissionMode = rule?.mode || s.childPermission;
    // The usual mode, where the chosen provider knows it; else that provider's own default.
    if (args.pick && provider !== s.childProvider && permissionMode && !(await this.bb.modes(provider)).includes(permissionMode)) permissionMode = "";
    const folder = apart ? await this.bb.ownFolder(title) : null;
    const thread = await this.bb
      .spawn({
        projectId: folder ? PERSONAL_PROJECT : (chief?.projectId ?? PERSONAL_PROJECT),
        environmentId: folder ?? chief?.environmentId ?? null,
        apart,
        parentThreadId: chief?.id ?? null,
        title,
        prompt,
        model: args.pick?.model ?? s.childModel,
        reasoningLevel: args.pick?.reasoningLevel ?? s.childReasoning,
        permissionMode,
        serviceTier: args.pick ? (args.pick.serviceTier ?? "") : s.childTier,
        providerId: provider,
        skipInherit: true,
      })
      .catch(async (e: unknown) => {
        const m = e instanceof Error ? e.message : String(e);
        // bb gave no clear answer, so the chat may exist: said so (the page keeps the user's text apart), never "not started".
        if (e instanceof Unsure || /ECONNRESET|socket hang up|EPIPE|aborted|timed? ?out|didn't return/i.test(m)) throw new Unsure(`${NOT_SURE} the chat was started (${m}). Look in the list before starting it again.`);
        if (folder) await this.bb.dropFolder(folder).catch(() => undefined); // empty, nothing is lost if it stays
        throw new Invalid(m);
      });
    this.store.markOwnChat(thread);
    this.bb.changed();
    return { thread, title };
  }

  /** A chat started under a task's chat gets that task (nearest linked ancestor). */
  async inherit(threadId: string, parentId: string | null) {
    if (!parentId || this.store.chatTask(threadId) || this.store.isOwnChat(threadId)) return null;
    let cur: string | null = parentId;
    for (let depth = 0; cur && depth < 20; depth++) {
      const t = this.store.chatTask(cur);
      if (t) {
        this.store.linkChat(threadId, t.id, "inherit", "desk");
        this.bb.changed();
        return t;
      }
      if (this.store.isOwnChat(cur)) return null; // the user started it without a task: nothing from above it
      const info: ThreadInfo | null = await this.bb.thread(cur).catch(() => null);
      cur = info?.parentThreadId ?? null;
    }
    return null;
  }

  async chatGone(threadId: string, why: "archived" | "deleted") {
    if (this.chief && threadId === this.chief) {
      this.store.problem("chief-gone", `The chief's chat (${threadId}) was ${why}`, "Answers to cards without a responsible chat go to the chief; with its chat gone they can't be delivered. Unarchive it, or set another chief in Desk's settings.");
      this.bb.changed();
      return;
    }
    const r = this.store.chatGone(threadId, this.chief, why);
    if (r.tasks.length || r.cards.length) this.bb.changed();
    return r;
  }

  // -------------------------------------------------------------- the schedule
  /** Dates that have come become cards: a due task of the user's, a task coming back on its day. */
  dates(now = Date.now()) {
    const { due, back } = this.store.dueWork(now);
    const made: string[] = [];
    // Each task on its own: one that can't be carded is a problem for that task only; the rest go on.
    const one = (t: TaskRow, kind: "due" | "back", make: () => void) => {
      try {
        make();
        this.store.resolve(`${kind}:${t.id}`);
      } catch (e) {
        this.store.problem(`${kind}:${t.id}`, `Couldn't make the ${kind === "due" ? "due" : "comes-back"} card for the task ${q(t.title)}`, e instanceof Error ? e.message : String(e));
        this.bb.changed();
      }
    };
    for (const t of due)
      one(t, "due", () => {
        const when = t.due!.length > 10 ? `due ${t.due!.slice(11)} today` : "due today";
        const c = this.store.createCard({ task: t.id, title: fitTitle("", t.title, `: ${when}`), context: `Your task ${q(t.title)} has today as its date.`, body: [t.stands, t.next_step ? `Next: ${t.next_step}` : null].filter(Boolean).join("\n") || null, options: ["Done"], source: "due" }, "desk");
        this.store.markDueCarded(t.id, t.due!);
        made.push(c.id);
      });
    for (const t of back)
      one(t, "back", () => {
        const c = this.store.createCard({ task: t.id, title: fitTitle("Back on your list: ", t.title, ""), context: `You had put the task ${q(t.title)} aside until today.`, body: [t.stands ? `Where it stands: ${t.stands}` : null, t.next_step ? `Next: ${t.next_step}` : null].filter(Boolean).join("\n") || null, options: ["Got it"], source: "back" }, "desk");
        this.store.markBackCarded(t.id, t.back_on!);
        made.push(c.id);
      });
    if (made.length) this.bb.changed();
    return made;
  }


  /**
   * Failed job runs become cards (once per run), under the task the job belongs to, else under Desk's own
   * "Regular jobs" task. On the first look ever, runs from before Desk existed are only noted, not carded.
   */
  /** Where a failed run's card goes: the job's task; if that is done, its nearest open parent; else "Regular jobs". */
  jobCardTask(automationId: string): { taskId: string; why: string | null } {
    const linked = this.store.jobTask(automationId);
    if (!linked) return { taskId: this.store.systemTask("Regular jobs", "Agent system", this.chief).id, why: null };
    const own = this.store.task(linked);
    for (let t = own; t; t = t.parent_id ? this.store.task(t.parent_id) : undefined)
      if (t.state === "open") return { taskId: t.id, why: t.id === linked ? null : `Its task ${q(own!.title)} is done, so this card is on ${q(t.title)}, the open task it sits in.` };
    return { taskId: this.store.systemTask("Regular jobs", "Agent system", this.chief).id, why: `Its task ${q(own?.title ?? linked)} is done, so this card is on "Regular jobs".` };
  }

  /** Per job: its last run as bb last reported it, so its runs are read again only when that changes (reading every
   *  job's runs on each look took 13–26 s). And the time of its latest run, when bb's own lastRunAt is empty. */
  private runsSeenFor = new Map<string, { mark: string; at: number }>();
  readonly latestRunAt = new Map<string, number>();

  async jobs(): Promise<{ automations: Automation[]; carded: string[] }> {
    const list = await this.bb.automations();
    const first = !this.store.anyRunSeen();
    const carded: string[] = [];
    for (const a of list) {
      if (!a.lastRunAt && !a.lastRunStatus) continue; // never ran (a manual run may leave lastRunAt empty)
      const mark = `${a.lastRunAt ?? ""}|${a.lastRunStatus ?? ""}|${a.lastRunThreadId ?? ""}`;
      // Unchanged and read in the last 5 minutes: skip. (A manual run can leave the time empty, so two failed runs
      // in a row may look the same from here; they are still read every 5 minutes.)
      const seen = this.runsSeenFor.get(a.id);
      if (seen && seen.mark === mark && Date.now() - seen.at < 5 * 60_000) continue;
      let runs: AutomationRun[];
      try {
        runs = await this.bb.runs(a.projectId, a.id);
        this.store.resolve(`runs:${a.id}`);
        this.runsSeenFor.set(a.id, { mark, at: Date.now() });
        const latest = Math.max(0, ...runs.map((r) => r.finishedAt ?? r.startedAt ?? 0));
        if (latest) this.latestRunAt.set(a.id, latest);
      } catch (e) {
        this.store.problem(`runs:${a.id}`, `Couldn't read the runs of the job ${q(a.name)}`, String(e));
        continue;
      }
      for (const r of runs) {
        if (!["failed", "succeeded", "skipped", "cancelled"].includes(r.status)) continue; // still running
        if (this.store.runSeen(r.id)) continue;
        if (r.status !== "failed" || first) {
          this.store.markRun(r.id, a.id, r.status, null);
          continue;
        }
        // Each run on its own: one that can't be carded is a problem for that job only; the rest go on.
        try {
          const { taskId, why } = this.jobCardTask(a.id);
          const when = r.finishedAt ?? r.startedAt ?? Date.now();
          const c = this.store.createCard(
            {
              task: taskId,
              title: fitTitle("Job failed: ", shortName(a.name), ""),
              context: `${q(shortName(a.name))} is a job that runs regularly by itself; one of its runs failed.`,
              body: `The run at ${new Date(when).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} failed: ${(r.error ?? "no reason given by bb").slice(0, 600)}${why ? `\n${why}` : ""}`,
              options: ["Got it"],
              source: "job",
              jobRun: r.id,
              responsible: null,
            },
            "desk",
          );
          this.store.markRun(r.id, a.id, r.status, c.id);
          this.store.resolve(`jobcard:${a.id}`);
          carded.push(c.id);
        } catch (e) {
          this.store.problem(`jobcard:${a.id}`, `A failed run of the job ${q(shortName(a.name))} couldn't be put in your inbox`, e instanceof Error ? e.message : String(e));
        }
      }
    }
    if (carded.length) this.bb.changed();
    return { automations: list, carded };
  }
}

/** A message in the user's name: their words exactly as written, then Desk's context on its own line after a rule. */
export const deskNote = (words: string, context: string) => `${words}\n\n---\n[Desk] ${context}`;

/** No reply for this long: the card is the user's again and says so. */
export const REPLY_LATE_MS = 30 * 60_000;
/** A message this young may not show in its chat yet. */
const SETTLE_MS = 60_000;
const says = (r: TimelineRow, id: string) => r.role === "user" && typeof r.text === "string" && r.text.includes(id);

/** What the user wrote on a card, as its chat gets it. It says all that is needed to handle it, for an agent that knows nothing of Desk. */
const askNote = (card: Card, ask: AskRow, task: TaskRow, again: boolean) =>
  deskNote(
    ask.text,
    `Written on your card ${q(card.title)} in task ${q(task.title)}${task.state === "open" ? "" : ", which is closed"}. The card is still open; you judge from these words whether it is done. A question or a remark: just reply. Your reply to this message is shown under the card, which stays open with its buttons. The words settle the card (a decision, an answer to what it asks, or they want it gone): first run \`bb desk card done ${card.id} ${ask.id}\`, which takes it out of their inbox. If that is refused, it says why: then don't act on these words alone. If it worked, carry out what they decided and reply in a line or two. Both (they also ask something), or not sure: reply and leave the card open.${again ? " (Sent again, because no reply came the first time: what you already did on it, don't do again.)" : ""} (${card.id}, ${ask.id}, ${task.id})`,
  );

type Listed = Card & { task: TaskRow };
/** New cards, as the chief gets them: with the whole order, so it can place them without asking for it. */
const newNote = (news: Listed[], inbox: Listed[]) => {
  const open = (c: Listed) => news.includes(c) || !c.place_by;
  const about = (c: Listed) =>
    [
      `${open(c) ? "TO PLACE " : ""}${q(c.title)} (${c.id})`,
      `task ${q(c.task.title)}`,
      `${c.priority ?? c.task.priority}${c.task.due ? `, due ${c.task.due}` : ""}`,
      ...(c.place_by === "user" ? ["the user put it here"] : []),
      ...(c.place_why ? [c.place_why] : []),
    ].join(" · ") + (open(c) && c.context ? `\n   ${c.context.replace(/\s+/g, " ")}` : "");
  return `[Desk] To be placed in the user's inbox: ${news.map((c) => q(c.title)).join(", ")} (new, or with another priority or due date than before). As the chief you decide where they stand among the cards that wait: the user takes them from the top, so what matters most to them comes first and small things come late.

The inbox now (the ones to place stand where priority, due date and age put them):
${inbox.map((c, i) => `${i + 1}. ${about(c)}`).join("\n")}

For each one marked TO PLACE: \`bb desk card place card_… --before card_… | --after card_… | --first | --last --why "…"\`, also when it already stands right. The why is one short line the user reads on the card, at most ${MAX_WHY} characters, the point in the first 50: what puts it before or after its neighbours, not its priority again. What decides it is often only in the card's text: \`bb desk card list\` has them all. A card the user moved stays where it is, and you can't move a card past it if that card was already open when the user made the move. This is between Desk and you: write nothing to the user about it.`;
};

/** The user moved a card: said to the chief, so it places the next ones better. */
const movedNote = (c: Listed, inbox: Listed[]) => {
  const i = inbox.indexOf(c);
  const beside = [inbox[i - 1] ? `after ${q(inbox[i - 1]!.title)}` : "", inbox[i + 1] ? `before ${q(inbox[i + 1]!.title)}` : ""].filter(Boolean).join(" and ");
  const what = `The user moved the card ${q(c.title)} (task ${q(c.task.title)}) in their inbox from place ${c.place_from} to ${i + 1} of ${inbox.length}${beside ? `, now ${beside}` : ""}. ${c.place_why ? "The words above are their reason." : "They gave no reason."} It stays there. Use it as one example of what comes first for them when you place the next cards, not as a rule. Nothing else is asked: write nothing to the user about it. (${c.id})`;
  return c.place_why ? deskNote(c.place_why, what) : `[Desk] ${what}`;
};

/** bb didn't say whether a message arrived (no answer in time, the connection broke): it may have. */
export class Unsure extends Error {}
/** How a message to the user begins when something may have gone out; the app knows it by this (ui/drafts.ts). */
export const NOT_SURE = "Not sure whether";

/** A title Desk builds from a task's title, cut (with …) to fit a card's title. */
export function fitTitle(before: string, title: string, after: string): string {
  const room = MAX_TITLE - before.length - after.length;
  return before + (title.length > room ? `${title.slice(0, room - 1).trimEnd()}…` : title) + after;
}

/** A job's name without the long explanation agents put in brackets. */
export const shortName = (n: string) => n.replace(/\s*\(.*$/, "").trim() || n;

export { Conflict, Invalid, NotFound };
