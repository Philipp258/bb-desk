// `bb desk …`: how agents (and the migration) write topics, tasks, cards and chat links. Every wrong value is
// refused with the reason and nothing is written. Output is JSON on stdout.
import { PluginCliError, cliCommand, defineCli, type PluginCliContext } from "@get-bb/plugin-sdk";
import { readFile, stat, writeFile } from "node:fs/promises";
import { previewDocument } from "./preview.js";
import { dirname, isAbsolute } from "node:path";
import { Conflict, Invalid, NotFound, PRIORITIES, OWNERS, MAX_PAGE_BYTES, MAX_FACE_BYTES, MAX_RAW_BYTES, type Spot, type Store, type TaskInput, type TaskRow, type Card } from "./store.js";
import type { Desk } from "./desk.js";
import { MAX_WHY } from "./limits.js";
import { importPlan, runImport } from "./import.js";
import { Improve, LEVELS } from "./improve.js";
import { Runs } from "./runs.js";
import { sideTally } from "./runs-view.js";
import { CASE_BUTTONS, verdictForAgents } from "./verdict.js";
import { KINDS, Voice } from "./voice.js";
import { drawsOwnDiff, withParts, type Part } from "./parts.js";
import { leftForDesk, unknownAnswers } from "./screen.js";

const out = (v: unknown) => ({ exitCode: 0, stdout: JSON.stringify(v, null, 2) + "\n" });

/** A JSON object from a file on the bb server. */
async function jsonFile(path: string): Promise<Record<string, unknown>> {
  if (!isAbsolute(path)) throw new Invalid(`--file needs an absolute path (got "${path}").`);
  const s = await readFile(path, "utf8").catch((e: Error) => { throw new Invalid(`${path} couldn't be read: ${e.message}`); });
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch (e) {
    throw new Invalid(`${path} isn't valid JSON: ${(e as Error).message}`);
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Invalid(`${path} must hold one JSON object.`);
  return v as Record<string, unknown>;
}

/** Store errors become CLI errors with a code agents can read. */
async function guard<T>(f: () => Promise<T> | T): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof PluginCliError) throw e;
    if (e instanceof Invalid) throw new PluginCliError(e.message, { code: "invalid" });
    if (e instanceof NotFound) throw new PluginCliError(e.message, { code: "not_found" });
    if (e instanceof Conflict) throw new PluginCliError(e.message, { code: "conflict" });
    throw e;
  }
}

async function readServerFile(path: string, max: number, what: string): Promise<string> {
  if (!isAbsolute(path)) throw new PluginCliError(`${what} needs an absolute path (got "${path}").`, { code: "invalid" });
  try {
    const st = await stat(path);
    if (!st.isFile()) throw new Error("not a regular file");
    if (st.size > max) throw new Error(`${Math.ceil(st.size / 1024)} KB; at most ${Math.ceil(max / 1024)} KB`);
    return await readFile(path, "utf8");
  } catch (e) {
    throw new PluginCliError(`Couldn't read ${path}: ${e instanceof Error ? e.message : String(e)}. (The file has to be on the server bb runs on.)`, { code: "invalid" });
  }
}

const taskOptions = {
  title: { type: "string", description: "Short title, as the user would call it (at most 200 characters)" },
  topic: { type: "string", description: 'Topic (a label; made if new; "" for none). See: bb desk topic list' },
  parent: { type: "string", description: 'The task this one is inside (task_…; "" for none)', aliases: ["inside"] },
  owner: { type: "enum", values: OWNERS, description: "Who has it: you (the user) or agent" },
  priority: { type: "enum", values: PRIORITIES, description: "now | soon | later" },
  due: { type: "string", description: 'Due date: YYYY-MM-DD or "YYYY-MM-DD HH:MM" ("" clears). A task the user has (--owner you) puts a card in the inbox when due.' },
  "back-on": { type: "string", description: 'A day (YYYY-MM-DD) on which the task comes back to the user as a card ("" clears)' },
  stands: { type: "string", description: "Where it stands, one line (at most 1000 characters). Setting it, even unchanged, marks it current." },
  next: { type: "string", description: "The next step, one line" },
  "next-by": { type: "enum", values: OWNERS, description: "Who takes the next step: you or agent" },
  waiting: { type: "string", description: 'What it waits for (a date, a person, a machine), shown as waiting ("" clears)' },
  description: { type: "string", description: "What the task is, a few lines (part of the notes; or give --notes instead)" },
  notes: { type: "string", description: 'The task\'s notes, the one text the user reads on its screen (Markdown): a few plain lines on what this is, then "Now: …", "Next: …", "Waiting for: …" lines. Replaces --description, --stands, --next and --waiting together.' },
  responsible: { type: "string", description: 'The chat responsible for it (thr_…; "none" for the chief)' },
} as const;

function taskInput(o: Record<string, unknown>): TaskInput {
  const s = (k: string) => (o[k] === undefined ? undefined : String(o[k]));
  return {
    title: s("title"),
    topic: s("topic"),
    parent: s("parent"),
    owner: s("owner"),
    priority: s("priority"),
    due: s("due"),
    backOn: s("back-on"),
    stands: s("stands"),
    next: s("next"),
    nextBy: s("next-by"),
    waiting: s("waiting"),
    description: s("description"),
    notes: s("notes"),
    responsible: s("responsible"),
  };
}

/** A task as agents see it. */
export function taskView(store: Store, t: TaskRow, deep = false) {
  const base = {
    id: t.id,
    title: t.title,
    topic: store.topicOf(t),
    inside: t.parent_id,
    owner: t.owner,
    priority: t.priority,
    due: t.due,
    backOn: t.back_on,
    stands: t.stands,
    standsAt: t.stands_at ? new Date(t.stands_at).toISOString() : null,
    next: t.next_step,
    nextBy: t.next_by,
    waiting: t.waiting_for,
    responsible: t.responsible,
    state: t.state,
    ...(t.state === "done" ? { closedAt: new Date(t.closed_at!).toISOString(), closedBy: t.closed_by, note: t.close_note } : {}),
  };
  if (!deep) return base;
  return {
    ...base,
    description: t.description,
    lastConfirmedByHim: t.confirmed_at ? new Date(t.confirmed_at).toISOString() : null,
    path: store.path(t.id).map((p) => ({ id: p.id, title: p.title })),
    tasksInside: store.children(t.id).map((c) => ({ id: c.id, title: c.title, state: c.state, stands: c.stands })),
    openCards: store.cardsOf(t.id).map((c) => cardView(c)),
    chats: store.chatsOf(t.id).map((c) => ({ thread: c.thread_id, how: c.how, responsible: c.thread_id === t.responsible })),
    jobs: store.jobsOf(t.id),
    results: store.results(t.id).map((r) => ({ id: r.id, text: r.text, url: r.url, at: new Date(r.at).toISOString(), by: r.by })),
  };
}
export const cardView = (c: Card) => ({
  id: c.id,
  task: c.task_id,
  title: c.title,
  context: c.context,
  body: c.body,
  options: c.options,
  items: c.items,
  facts: c.facts,
  hasPage: !!c.page,
  html: c.html ? `${Buffer.byteLength(c.html)} bytes of HTML (the card's face)` : null,
  drawn: !!c.screen,
  drafts: c.drafts,
  ref: c.ref,
  arrivedAt: c.arrived_at ? new Date(c.arrived_at).toISOString() : null,
  responsible: c.responsible,
  source: c.source,
  state: c.state,
  place: { by: c.place_by, why: c.place_why },
  ...(c.later_at !== null && (c.state === "open" || c.state === "sending") ? { forLater: { since: new Date(c.later_at).toISOString(), by: c.later_by === "user" ? "user" : (c.later_by ?? "agent") } } : {}),
  createdAt: new Date(c.created_at).toISOString(),
  ...(c.answered_at ? { answer: c.answer, answeredAt: new Date(c.answered_at).toISOString(), answerWentTo: c.answer_to } : {}),
  ...(c.state === "closed" ? { closedNote: c.closed_note, closedAt: c.closed_at ? new Date(c.closed_at).toISOString() : null } : {}),
  ...(c.send_error ? { sendError: c.send_error } : {}),
});

const by = (ctx: PluginCliContext) => ctx.threadId ?? "cli";
const needThread = (ctx: PluginCliContext, opt: unknown, what: string) => {
  const id = typeof opt === "string" && opt.trim() ? opt.trim() : ctx.threadId;
  if (!id) throw new PluginCliError(`No chat: run this from an agent's chat, or pass ${what} thr_….`, { code: "invalid" });
  if (!/^thr_[A-Za-z0-9]+$/.test(id)) throw new PluginCliError(`"${id}" is not a chat id (thr_…).`, { code: "invalid" });
  return id;
};
/** The task named, or the task of the calling chat. */
const taskOf = (store: Store, ctx: PluginCliContext, id: string | undefined) => {
  if (id && id.trim()) return store.mustTask(id.trim());
  const t = ctx.threadId ? store.chatTask(ctx.threadId) : undefined;
  if (!t) throw new PluginCliError("No task given, and this chat isn't linked to one. Give the task id (task_…).", { code: "invalid", hint: "bb desk task list" });
  return t;
};

/** Output is JSON anyway; taken because bb.json() of bb's MCP server always adds it. */
const jsonFlag = { type: "boolean", hidden: true, description: "Output is always JSON" } as const;

export function deskCli(desk: Desk, oldChats: () => Promise<unknown>, library: () => { dir: string; parts: Part[] }, setup: (v: { chief?: string; tellAgents?: boolean; memoryDir?: string; rulesFile?: string }) => Promise<Record<string, unknown>>) {
  /** A card's own screen, or the page behind it, from a file, with the library's parts it uses written into it. */
  const readDrawn = async (path: string, what: "--screen-file" | "--page-file") => {
    const raw = await readServerFile(path, MAX_RAW_BYTES, what);
    if (drawsOwnDiff(raw))
      throw new PluginCliError(`${what} draws a diff of its own (--diff-added, --diff-removed). Use the part k-diff, for code and for text: it is readable on a phone, dark and light. Nothing was written.`, { code: "invalid", hint: "bb desk card parts diff" });
    let parts: Part[];
    try {
      parts = library().parts;
    } catch (e) {
      throw new PluginCliError(`The library of parts couldn't be read (${e instanceof Error ? e.message : String(e)}); nothing was written.`, { code: "invalid" });
    }
    return { ...withParts(raw, parts), dir: dirname(path) };
  };
  const screenNotes = (html: string, c: Card): string[] => {
    const shape = { options: c.options, items: c.items, drafts: c.drafts, hasPage: !!c.page };
    const wrong = unknownAnswers(html, shape);
    if (wrong.length) throw new PluginCliError(`The screen has buttons for answers this card doesn't have: ${wrong.map((w) => `“${w}”`).join(", ")}. data-answer needs the exact text of an --option, data-yes/data-no that of a --decide row. Nothing was written.`, { code: "invalid" });
    const left = leftForDesk(html, shape);
    const under = [...left.options.map((o) => `the button “${o}”`), ...(left.items ? ["the rows to decide (each needs data-yes and data-no, and one data-send-rows)"] : []), ...left.drafts.map((d) => `the text ${d.option ? `“${d.option}”` : "the card"} sends (it isn't on the screen word for word)`), ...(left.page ? ["the button to its page (data-open-page)"] : [])];
    return under.length ? [`Not on the screen itself, so Desk shows it under it: ${under.join("; ")}.`] : [];
  };
  /** A second open task with the same title in the same topic is refused (a retry after a timeout, or two chats
   *  starting the same thing): the existing one is named, to use instead. */
  const noDuplicateTask = (title: string | undefined, topic: string | undefined) => {
    const same = title ? store.openTaskNamed(title, topic ?? null) : undefined;
    if (same)
      throw new PluginCliError(`An open task with this title already exists${topic ? ` in “${topic}”` : " (no topic)"}: ${same.id} “${same.title}”. Nothing was written.`, { code: "exists", hint: `Use it (--task ${same.id}, bb desk task show ${same.id}), or give a different title.` });
  };

  const store = desk.store;
  const improve = new Improve(store);
  const runs = new Runs(store);
  const approveCase = (summary: string) =>
    cliCommand({
      summary,
      positionals: [{ name: "case", description: "case_…", required: true }],
      options: { no: { type: "boolean", description: "Not approved: a draft again" } },
      async run({ options, positionals }, ctx) {
        return guard(() => {
          const c = improve.confirmCase(positionals.case, options.no !== true, by(ctx));
          desk["bb"].changed();
          return out({ ok: true, case: { ...c, verdict: verdictForAgents(c.verdict) } });
        });
      },
    });
  const voice = new Voice(store);
  return defineCli({
    name: "desk",
    summary: "Desk: topics, tasks, the cards in the user's inbox, and which chat works on what.",
    description:
      "A task is something to get done or keep running, under a topic; it can hold smaller tasks, has a priority (now/soon/later), an optional due date, one line where it stands, and one responsible chat. A card is how a task reaches the user (a find, a question, a draft, a result): written once, answered in one step, then gone. Their answers and what they write on a card come to its responsible chat as messages with a [Desk] line, which says what to do.",
    commands: {
      setup: cliCommand({
        summary: "Set Desk up: the calling chat becomes the chief (or --chief), and every agent is told about Desk from its next session on.",
        description: "The chief is the chat that gets what no other chat is responsible for. Run it once, in that chat; run it again to change something.",
        options: {
          chief: { type: "string", description: "The chief's chat, thr_… (default: the chat this runs in; outside a chat: unchanged)" },
          "tell-agents": { type: "enum", values: ["yes", "no"] as const, description: "Whether agents are told about Desk (default: yes)" },
          notes: { type: "string", description: "Folder with your notes, shown in Knowledge (absolute path)" },
          rules: { type: "string", description: "The chief's rules file, shown in Knowledge (absolute path)" },
        },
        async run({ options }, ctx) {
          return guard(async () => {
            for (const k of ["notes", "rules"] as const) if (options[k] && !isAbsolute(options[k]!)) throw new PluginCliError(`--${k} needs an absolute path.`, { code: "invalid" });
            const chief = options.chief ?? ctx.threadId ?? undefined;
            const now = await setup({ ...(chief ? { chief } : {}), tellAgents: options["tell-agents"] !== "no", ...(options.notes ? { memoryDir: options.notes } : {}), ...(options.rules ? { rulesFile: options.rules } : {}) });
            return out({ ok: true, ...now, ...(now.chief ? {} : { note: "No chief is set: answers to cards without a responsible chat can't be delivered. Run this in the chat that should be the chief, or give --chief thr_…." }) });
          });
        },
      }),
      // ---------------------------------------------------------- tasks
      "task new": cliCommand({
        summary: "Make a task (without starting a chat). The calling chat becomes responsible unless --responsible says otherwise.",
        options: { ...taskOptions, title: { ...taskOptions.title, required: true }, priority: { ...taskOptions.priority, required: true }, "no-link": { type: "boolean", description: "Don't link the calling chat to the new task" } },
        async run({ options }, ctx) {
          return guard(() => {
            const input = taskInput(options as Record<string, unknown>);
            noDuplicateTask(options.title, options.topic);
            if (input.responsible === undefined && ctx.threadId && options["no-link"] !== true) input.responsible = ctx.threadId;
            const t = store.createTask({ ...input, title: options.title }, by(ctx));
            if (ctx.threadId && options["no-link"] !== true && !store.chatTask(ctx.threadId)) store.linkChat(ctx.threadId, t.id, "link", by(ctx));
            desk["bb"].changed();
            return out({ ok: true, task: taskView(store, t) });
          });
        },
      }),
      "task start": cliCommand({
        summary: "Make a task and start its chat in one step: the new chat (a child of yours) is linked and responsible.",
        description: "The chat runs with Desk's default model settings (see bb desk settings) unless given here. Chats it starts in turn carry the task too.",
        options: {
          ...taskOptions,
          title: { ...taskOptions.title, required: true },
          priority: { ...taskOptions.priority, required: true },
          prompt: { type: "string", description: "The new chat's first message (its brief)", required: true },
          "chat-title": { type: "string", description: "Title of the new chat (default: the task's title)" },
          model: { type: "string", description: "Model id (default from Desk's settings)" },
          "reasoning-level": { type: "string", description: "low | medium | high … (default from Desk's settings)" },
          "permission-mode": { type: "string", description: "accept-edits | auto | full (default from Desk's settings)" },
          "service-tier": { type: "string", description: "default | fast (default from Desk's settings)" },
          provider: { type: "string", description: "Provider id (default from Desk's settings)" },
          environment: { type: "string", description: "Environment id for the chat (default: yours)" },
        },
        async run({ options }, ctx) {
          return guard(async () => {
            if (!ctx.threadId) throw new PluginCliError("task start has to run from an agent's chat (the new chat becomes its child).", { code: "invalid" });
            const input = taskInput(options as Record<string, unknown>);
            delete input.responsible;
            noDuplicateTask(options.title, options.topic);
            const r = await desk.startTask({ by: ctx.threadId, task: { ...input, title: options.title }, prompt: options.prompt, chatTitle: options["chat-title"], model: options.model, reasoning: options["reasoning-level"], permission: options["permission-mode"], tier: options["service-tier"], provider: options.provider, environment: options.environment });
            return out({ ok: true, task: taskView(store, r.task), chat: r.thread, ...(r.note ? { note: r.note } : {}) });
          });
        },
      }),
      "task set": cliCommand({
        summary: "Change a task (only the fields given; \"\" clears a field). Without an id: the task of this chat.",
        positionals: [{ name: "task", description: "task_… (default: this chat's task)" }],
        options: taskOptions,
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const t = taskOf(store, ctx, positionals.task);
            const r = store.updateTask(t.id, taskInput(options as Record<string, unknown>), by(ctx));
            desk["bb"].changed();
            return out({ ok: true, changed: r.changed, task: taskView(store, r.task), ...(r.task.state === "done" ? { note: "This task is done; reopen it with bb desk task reopen to bring it back." } : {}) });
          });
        },
      }),
      "task show": cliCommand({
        summary: "Show a task with its open cards, tasks inside, chats, jobs and results. Without an id: this chat's task.",
        positionals: [{ name: "task", description: "task_…" }],
        options: { log: { type: "boolean", description: "Also show its log (what happened, newest first)" } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const t = taskOf(store, ctx, positionals.task);
            return out({ ...taskView(store, t, true), ...(options.log ? { log: store.events({ task: t.id, limit: 100 }).map((e) => ({ at: new Date(e.at).toISOString(), by: e.by, text: e.text })) } : {}) });
          });
        },
      }),
      "task list": cliCommand({
        summary: "List tasks (open ones by default), sorted by priority, then due date.",
        options: {
          topic: { type: "string", description: "Only this topic" },
          owner: { type: "enum", values: OWNERS, description: "Only the user's (you) or agents' (agent)" },
          done: { type: "boolean", description: "Done tasks instead of open ones" },
          all: { type: "boolean", description: "Open and done" },
        },
        async run({ options }) {
          return guard(() => out(store.tasks({ state: options.all ? "all" : options.done ? "done" : "open", topic: options.topic, owner: options.owner }).map((t) => taskView(store, t))));
        },
      }),
      "task close": cliCommand({
        summary: "Close a task (done, or no longer wanted). Its open cards close with it.",
        positionals: [{ name: "task", description: "task_… (default: this chat's task)" }],
        options: { note: { type: "string", description: "Why, in a few words (shown on the task)" } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const t = taskOf(store, ctx, positionals.task);
            const r = store.closeTask(t.id, options.note ?? null, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, task: taskView(store, r.task), cardsClosed: r.cardsClosed });
          });
        },
      }),
      "task reopen": cliCommand({
        summary: "Open a done task again.",
        positionals: [{ name: "task", description: "task_…", required: true }],
        async run({ positionals }, ctx) {
          return guard(() => {
            const t = store.reopenTask(positionals.task, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, task: taskView(store, t) });
          });
        },
      }),
      "task result": cliCommand({
        summary: "Add a result to a task (what came out: a report, a decision, a link). Shown on the task screen.",
        positionals: [{ name: "task", description: "task_… (default: this chat's task)" }],
        options: { text: { type: "string", description: "The result, a line or a few (at most 4000 characters)", required: true }, url: { type: "string", description: "A link or an absolute file path" } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const t = taskOf(store, ctx, positionals.task);
            const r = store.addResult(t.id, options.text, options.url ?? null, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, result: r });
          });
        },
      }),

      // ---------------------------------------------------------- cards
      "card new": cliCommand({
        summary: "Put a card in the user's inbox, on a task. You (the calling chat) become responsible for it: their answer and questions come to you.",
        description: `Draw the card: --screen-file /abs/card.html is the whole card as HTML, answered from within (the skill desk-cards; its parts: bb desk card parts). Title, context, options and rows are given as well: they are what the user answers, and the plain form. What a card says never changes after it is written; to correct it, close it (bb desk card close) and write a new one. Buttons: --option, repeatable, at most 8. Facts to read: --fact "label|detail" (no buttons). Rows to decide one by one (a group of finds): --decide "label|detail"; every such row gets ✓ and ✕, so never use it for something the user only reads. A richer page one tap behind the card: --page-file /abs/page.html (HTML, with photos as <img src="/abs/photo.jpg">; bb.send(text) from it answers the card), with --page-label for what its button says. The user can always answer in their own words or ask a question.`,
        constraints: [{ kind: "at-most-one", options: ["task", "new-task"] }, { kind: "requires", option: "new-task", needs: ["priority"] }],
        positionals: [],
        options: {
          task: { type: "string", description: "The task it belongs to (default: this chat's task)" },
          "new-task": { type: "string", description: "Make a new task with this title for the card (in the same step); needs --priority, takes --topic" },
          priority: { type: "enum", values: PRIORITIES, description: "Where it stands in the user's inbox: now | soon | later. With --new-task: the new task's. Without: this card's own, when it differs from its task's (default: its task's priority)" },
          topic: { type: "string", description: "With --new-task: the new task's topic" },
          "screen-file": { type: "string", description: "Absolute path (on the bb server) of the card drawn as a whole screen, HTML (the skill desk-cards). Photos as <img src=\"/abs/photo.jpg\"> or by web address" },
          title: { type: "string", description: "What it is about, one line", required: true },
          context: { type: "string", description: "Shown first on the card, above the title: the beginning of the story, in a few plain sentences, for a user who remembers nothing of it: what this is, what happens today and why that is a problem (e.g. \"Your bike search skipped good offers, because many sellers leave out the frame size. It now shows those too, marked 'size unknown'.\"). Plain text, at most 400 characters. Every card should have one." },
          body: { type: "string", description: "The rest of the story, briefly: what was done, what came out, then what you ask and what each answer leads to (Markdown)", aliases: ["text"] },
          arrived: { type: "string", description: 'When the thing itself arrived, if before now (a seller\'s reply, a find): YYYY-MM-DD, "YYYY-MM-DD HH:MM" or ISO time. Shown as the card\'s age and used for its order.' },
          ref: { type: "string", description: "A key of your own for this card (e.g. a ledger id), to find it and the user's answer later with bb desk card list --ref (at most 200 characters)" },
          draft: { type: "string", repeatable: true, description: 'The exact text a button sends to another person: "Button label|text" (repeatable, one per button), or plain text for the whole card. Shown on the card next to the buttons.' },
          option: { type: "string", repeatable: true, description: "A button label (repeatable, at most 8; at most 60 characters each)", aliases: ["button"] },
          fact: { type: "string", repeatable: true, description: 'A line that only tells the user something: "label|detail" (repeatable, at most 30). Drawn as plain text, no buttons.' },
          decide: { type: "string", repeatable: true, description: 'A row the user has to answer: "label|detail" (repeatable, at most 30). Drawn with ✓ and ✕; their answer lists yes or no per row. Not for facts.' },
          item: { type: "string", repeatable: true, description: "The old name of --decide (same ✓/✕ rows); still works. For facts use --fact." },
          "page-file": { type: "string", description: "Absolute path (on the bb server) of an HTML page shown behind the card, one tap away" },
          "page-label": { type: "string", description: 'What that page holds, in a few words ("The four pictures", "All 12 finds"): the button that opens it says this (at most 60 characters; default: the page\'s <title> or first heading)' },
          "html-file": { type: "string", description: "Absolute path (on the bb server) of HTML for the card's face in the inbox (Desk's parts: see COMMANDS.md, Card faces; at most 60 KB)" },
          later: { type: "boolean", description: "Into the user's \"For later\" list under the inbox instead of the inbox: not counted as waiting, doesn't come up with Next, nothing in it reminds them; the user opens it when it suits them and answers there. For something the user can't do from wherever the user is; whether that is so is yours to judge" },
          responsible: { type: "string", description: 'Another chat to answer for this card (thr_…; "none": the task\'s responsible chat)' },
        },
        async run({ options }, ctx) {
          return guard(async () => {
            // A retry is safe: the same --ref while that card is still in the user's inbox returns it instead of a second one.
            if (options.ref?.trim()) {
              const same = store.byRef(options.ref).find((c) => c.state === "open" || c.state === "sending");
              if (same) return out({ ok: true, exists: true, note: `A card with this --ref is already in the user's ${same.later_at !== null ? "For later list" : "inbox"}; nothing new was written.`, card: cardView(same) });
            }
            const decide = [...(options.decide ?? []), ...(options.item ?? [])];
            if (options["new-task"]) noDuplicateTask(options["new-task"], options.topic);
            if (!options["new-task"] && options.topic) throw new PluginCliError("--topic on card new only goes with --new-task.", { code: "invalid" });
            if (!options["new-task"] && !options.task && !(ctx.threadId && store.chatTask(ctx.threadId)))
              throw new PluginCliError("Every card belongs to a task, and this chat isn't linked to one: nothing was written.", { code: "no_task", hint: 'Give --task task_… (bb desk task list), or --new-task "<title>" --priority now|soon|later to make its task in the same step.' });
            const page = options["page-file"] ? (await readDrawn(options["page-file"], "--page-file")).html : null;
            const html = options["html-file"] ? await readServerFile(options["html-file"], MAX_FACE_BYTES, "--html-file") : null;
            const screen = options["screen-file"] ? await readDrawn(options["screen-file"], "--screen-file") : null;
            let responsible = options.responsible === undefined ? (ctx.threadId ?? null) : options.responsible;
            // A responsible chat that is archived or gone can't answer: the card goes to its task's chat or the chief.
            let note: string | undefined;
            if (responsible && responsible !== "none" && /^thr_[A-Za-z0-9]+$/.test(responsible) && !(await desk.usable(responsible))) {
              note = `Chat ${responsible} is archived or doesn't exist, so it can't answer for this card; the user's answers go to the task's responsible chat, or the chief.`;
              responsible = null;
            }
            // The new task and the card are one write: a refused card leaves no empty task behind.
            let left: string[] = [];
            const c = store.db.transaction(() => {
              const t = options["new-task"]
                ? store.createTask({ title: options["new-task"]!, priority: options.priority, topic: options.topic, responsible: responsible && responsible !== "none" ? responsible : null }, by(ctx))
                : taskOf(store, ctx, options.task);
              const made = store.createCard({ task: t.id, title: options.title, context: options.context ?? null, body: options.body ?? null, options: options.option, items: decide, facts: options.fact, page, pageLabel: options["page-label"] ?? null, html, drafts: options.draft, ref: options.ref ?? null, arrived: options.arrived ?? null, responsible, later: !!options.later, screen: screen?.html ?? null, screenDir: screen?.dir, pageDir: options["page-file"] ? dirname(options["page-file"]) : null, priority: options["new-task"] ? null : options.priority }, by(ctx));
              if (screen) left = screenNotes(screen.html, made);
              return made;
            })();
            desk["bb"].changed();
            if (ctx.threadId && ctx.threadId === desk.chief) store.placeTold(c.id, c.place_at); // the chief made this card itself and gets its place in this command's output
            desk.tellPlacesSoon();
            if (options.item?.length) note = [note, "--item draws ✓/✕ on every row: right if the user answers each one (its name is now --decide), wrong for facts the user only reads (--fact, no buttons). If these are facts, close this card and write it again with --fact."].filter(Boolean).join(" ");
            if (!c.context) note = [note, "This card has no --context: it starts straight with the title. Every card should begin its story there: what this is, what happens today and why that is a problem; to add it, close this card (bb desk card close) and write it again with --context."].filter(Boolean).join(" ");
            if (left.length) note = [note, ...left].filter(Boolean).join(" ");
            if (!c.screen && !c.html) note = [note, `This card is plain text. A drawn card is easier to take in: draw it (the skill desk-cards) and add it with bb desk card set ${c.id} --screen-file /abs/card.html.`].filter(Boolean).join(" ");
            const t = store.mustTask(c.task_id);
            if (c.later_at !== null) return out({ ok: true, ...(note ? { note } : {}), order: `In the user's “For later” list: it isn't counted as waiting, doesn't come up with Next, and nothing reminds them of it. In their inbox instead: bb desk card set ${c.id} --inbox.`, card: cardView(c) });
            const place = store.inbox().findIndex((x) => x.id === c.id) + 1;
            const size = store.inbox().length;
            const order = c.priority ? `“${c.priority}”, set on this card` : `“${t.priority}”, from its task “${t.title}”`;
            const next = desk.chief && ctx.threadId !== desk.chief
              ? `The chief is told of it and places it among the others. If the priority is wrong: bb desk card set ${c.id} --priority now|soon|later (this card) or bb desk task set ${t.id} --priority … (all of its cards).`
              : `Is that where the user should come to it, compared with the rest (bb desk card list)? Put it where it belongs and say why: bb desk card place ${c.id} --before card_… | --after card_… | --first | --last --why "…".`;
            return out({ ok: true, ...(note ? { note } : {}), order: `Place ${place} of ${size} in the user's inbox${desk.chief && ctx.threadId !== desk.chief ? " for now" : ""}. That comes from its priority: ${order}. ${next}`, card: cardView(c), inboxPosition: place, inboxSize: size });
          });
        },
      }),
      "card set": cliCommand({
        summary: "Draw an open card anew, change where it stands in the user's inbox, or move it to their \"For later\" list and back. What it says and asks never changes: its title, context, answers and responsible chat stay.",
        positionals: [{ name: "card", description: "card_…", required: true }],
        options: {
          "screen-file": { type: "string", description: 'Absolute path (on the bb server) of the card drawn as a whole screen, HTML (the skill desk-cards); "" shows it plainly again, from the next time the user comes to the card. A user who has the card open gets a new drawing right away, and what they filled in stays; if they are typing in the card, it waits until they leave the field or tap “Show it”' },
          priority: { type: "enum", values: [...PRIORITIES, "task"], description: "This card's own priority: now | soon | later; task: its task's again" },
          later: { type: "boolean", description: "Into the user's \"For later\" list (see card new --later)" },
          inbox: { type: "boolean", description: "Out of that list, back into the user's inbox. A card the user put there themselves the user takes out themselves, unless the user told you to" },
        },
        constraints: [{ kind: "at-most-one", options: ["later", "inbox"] }],
        async run({ options, positionals }, ctx) {
          return guard(async () => {
            if (options["screen-file"] === undefined && !options.priority && !options.later && !options.inbox) throw new PluginCliError("Give --screen-file, --priority, --later or --inbox.", { code: "invalid" });
            const c0 = store.mustCard(positionals.card);
            const screen = options["screen-file"] ? await readDrawn(options["screen-file"], "--screen-file") : null;
            const notes = screen ? screenNotes(screen.html, c0) : [];
            let c = store.setCard(c0.id, { ...(options["screen-file"] !== undefined ? { screen: screen?.html ?? null, screenDir: screen?.dir } : {}), ...(options.priority ? { priority: options.priority === "task" ? null : options.priority } : {}) }, by(ctx));
            if (options.later || options.inbox) c = store.setLater(c0.id, !!options.later, by(ctx));
            if (options.priority && c.place_by === "user") notes.push("The user put this card where it stands, so its place didn't change.");
            desk["bb"].changed();
            desk.tellPlacesSoon();
            return out({ ok: true, ...(notes.length ? { note: notes.join(" ") } : {}), ...(screen ? { parts: screen.used } : {}), card: cardView(c), ...(c.later_at === null ? { inboxPosition: store.inbox().findIndex((x) => x.id === c.id) + 1, inboxSize: store.inbox().length } : {}) });
          });
        },
      }),
      "card place": cliCommand({
        summary: "Put an open card where it belongs among those waiting in the user's inbox, and say why. The chief does this for every new card; without a chief, the chat that made it.",
        description: "The order the cards come in is the order the user works in. What you say with --why stands on the card and in the list of all cards. A card the user has moved stays where they put it. You also can't move a card past it if that card was already open when the user made the move.",
        positionals: [{ name: "card", description: "card_…", required: true }],
        options: {
          before: { type: "string", description: "card_… it should come right before" },
          after: { type: "string", description: "card_… it should come right after" },
          first: { type: "boolean", description: "Before all others" },
          last: { type: "boolean", description: "After all others" },
          why: { type: "string", required: true, description: `Why it stands there, for the user: one short line (at most ${MAX_WHY} characters; a phone shows about 50), e.g. "The seller holds it only until tonight"` },
        },
        constraints: [{ kind: "at-most-one", options: ["before", "after", "first", "last"] }],
        async run({ options, positionals }, ctx) {
          return guard(() => {
            if (desk.chief && ctx.threadId && ctx.threadId !== desk.chief)
              throw new PluginCliError("The chief puts the cards in order, so nothing was changed.", { code: "chief_only", hint: `Say how urgent your card is with bb desk card set ${positionals.card} --priority now|soon|later: the chief is told and places it anew.` });
            const spot: Spot | null = options.before ? { before: options.before } : options.after ? { after: options.after } : options.first ? "first" : options.last ? "last" : null;
            if (!spot) throw new PluginCliError("Say where: --before card_…, --after card_…, --first or --last.", { code: "invalid" });
            const c = store.placeCard(positionals.card, spot, options.why, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, card: c.id, title: c.title, why: c.place_why, inboxPosition: store.inbox().findIndex((x) => x.id === c.id) + 1, inboxSize: store.inbox().length });
          });
        },
      }),
      "card parts": cliCommand({
        summary: "The library of parts for drawing cards: what there is, or one part with its example.",
        positionals: [{ name: "part", description: "A part's name (default: all, one line each)" }],
        async run({ positionals }) {
          return guard(() => {
            const { dir, parts } = library();
            if (!positionals.part) return out({ folder: dir, parts: parts.map((p) => ({ name: p.name, what: p.what })) });
            const p = parts.find((x) => x.name === positionals.part!.replace(/^k-/, ""));
            if (!p) throw new PluginCliError(`No part “${positionals.part}”. There are: ${parts.map((x) => x.name).join(", ")}.`, { code: "not_found" });
            return { exitCode: 0, stdout: `${p.what}\n\n${p.example}\n` };
          });
        },
      }),
      "card preview": cliCommand({
        summary: "A card's screen as the user would see it, as one HTML file for a screenshot (the skill's look.py does both). Changes nothing.",
        options: {
          "screen-file": { type: "string", required: true, description: "The card's HTML" },
          out: { type: "string", required: true, description: "Where to write the file (absolute path)" },
          light: { type: "boolean", description: "Light instead of dark" },
        },
        async run({ options }) {
          return guard(async () => {
            const s = await readDrawn(options["screen-file"]!, "--screen-file");
            if (!isAbsolute(options.out!)) throw new PluginCliError("--out needs an absolute path.", { code: "invalid" });
            await writeFile(options.out!, previewDocument(s.html, s.dir, !!options.light), "utf8");
            return out({ ok: true, file: options.out, parts: s.used, buttons: [...s.html.matchAll(/data-answer="([^"]*)"/g)].map((m) => m[1]) });
          });
        },
      }),
      "card close": cliCommand({
        summary: "Take a card back (it no longer applies). It leaves the user's inbox; its text is never changed.",
        positionals: [{ name: "card", description: "card_…", required: true }],
        options: { note: { type: "string", description: "Why, in a few words" } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const c = store.closeCard(positionals.card, options.note ?? null, by(ctx));
            desk["bb"].changed();
            const wrote = store.asks(c.id).some((a) => a.status !== "failed" && a.status !== "resent");
            return out({ ok: true, ...(wrote ? { note: "The user had written on this card. It is in their list “Answered” as taken back, with your reply to them. When their words settle a card, bb desk card done is the command." } : {}), card: cardView(c) });
          });
        },
      }),
      "card done": cliCommand({
        summary: "The user's own words settled this card: it leaves their inbox and counts as answered with those words.",
        description: "Run it before you carry out what they decided. It is refused when they tapped an answer or wrote again meanwhile: then go by that, so nothing is done twice. For a question or a remark don't run it: your reply to the message is shown under the card, which stays open. The same when their words decide something and also ask something: reply first, and the card stays.",
        positionals: [{ name: "card", description: "card_…", required: true }, { name: "message", description: "ask_…, the message that settled it (its id stands at the end of it); needed when they wrote more than once" }],
        options: { json: jsonFlag },
        async run({ positionals }, ctx) {
          return guard(() => {
            const r = store.settle(positionals.card, positionals.message, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, ...(r.already ? { note: "This card was already done with that message." } : {}), next: `The card is out of their inbox. Their words: “${r.card.answer}”. Carry out what they decided, then reply in a line or two. Do these words also ask something? Then answer that in the same reply, in full: it is shown to them as a new reply. If you only know it later: bb desk card reply ${r.card.id} ${r.card.settled_by} --text "…"`, card: cardView(r.card) });
          });
        },
      }),
      "card reply": cliCommand({
        summary: "Add a reply to what the user wrote on a card, after your turn on it ended (what a helper found out later, say). An open card is in their inbox again with it; of one that is over it is shown to them as a new reply.",
        positionals: [{ name: "card", description: "card_…", required: true }, { name: "message", description: "ask_…, the message it replies to; needed when they wrote more than once" }],
        options: { text: { type: "string", required: true, description: "The reply (Markdown), in full: the user reads it under the card" }, json: jsonFlag },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const c = store.addReply(positionals.card, positionals.message, options.text, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, card: cardView(c) });
          });
        },
      }),
      "card show": cliCommand({
        summary: "Show a card, with what the user wrote on it and the replies.",
        positionals: [{ name: "card", description: "card_…", required: true }],
        async run({ positionals }) {
          return guard(() => {
            const c = store.mustCard(positionals.card);
            return out({ ...cardView(c), ...(c.screen ? { screen: c.screen } : {}), page: c.page ? `${Buffer.byteLength(c.page)} bytes of HTML` : null, questions: store.asks(c.id).map((a) => ({ id: a.id, question: a.text, at: new Date(a.at).toISOString(), status: a.status, ...(a.stuck ? { noReply: a.stuck } : {}), answer: a.answer, error: a.error })) });
          });
        },
      }),
      "card list": cliCommand({
        summary: "Cards: the user's inbox in their order, then those waiting for a reply to what they wrote (position null, waitingForReply), then their \"For later\" list (position null, forLater set) (default); a task's open cards; or recently answered ones.",
        options: {
          task: { type: "string", description: "Only this task's open cards" },
          answered: { type: "boolean", description: "Recently answered or closed cards instead (newest first, 50)" },
          ref: { type: "string", description: "Every card with this ref, open, answered or closed (oldest first)" },
          "ref-prefix": { type: "string", description: "With --since: only cards whose ref starts with this" },
          since: { type: "string", description: "Cards answered or closed at or after this moment (ISO time, e.g. 2026-12-21T07:00:00Z), oldest first" },
        },
        constraints: [{ kind: "requires", option: "ref-prefix", needs: ["since"] }],
        async run({ options }) {
          return guard(() => {
            if (options.ref) return out(store.byRef(options.ref).map(cardView));
            if (options.since) {
              const t = Date.parse(options.since);
              if (Number.isNaN(t)) throw new PluginCliError(`--since must be a time like 2026-12-21T07:00:00Z (got "${options.since}").`, { code: "invalid" });
              return out(store.settledSince(t, options["ref-prefix"]).map(cardView));
            }
            if (options.answered) return out(store.recentCards(50).map(cardView));
            if (options.task) return out(store.cardsOf(store.mustTask(options.task).id).map(cardView));
            return out([...store.inbox().map((c, i) => ({ position: i + 1 as number | null, c })), ...store.asked().map((c) => ({ position: null, c, waitingForReply: true })), ...store.later().map((c) => ({ position: null, c }))].map(({ c, ...x }) => ({ ...x, ...cardView(c), taskTitle: c.task.title, priority: c.priority ?? c.task.priority })));
          });
        },
      }),

      // ---------------------------------------------------------- self-improvement
      "improve setup": cliCommand({
        summary: "Set the improvement chat and the task its finding cards go on (both shown in Improve).",
        options: { task: { type: "string", description: "task_… the finding cards go on" }, chat: { type: "string", description: "thr_… the improvement chat (opened by Talk about improving; answers on finding cards go there)" } },
        async run({ options }) {
          return guard(() => {
            if (options.task) improve.setSetting("task", store.mustTask(options.task).id);
            if (options.chat) {
              if (!/^thr_[A-Za-z0-9]+$/.test(options.chat)) throw new PluginCliError(`--chat must be thr_… (got "${options.chat}").`, { code: "invalid" });
              improve.setSetting("chat", options.chat);
            }
            desk["bb"].changed();
            return out({ ok: true, task: improve.setting("task"), chat: improve.setting("chat") });
          });
        },
      }),
      "improve show": cliCommand({
        summary: "The improvement chat, its task, and how many findings, cases and changes there are.",
        async run() {
          return guard(() => {
            const v = improve.view();
            return out({ chat: v.chat, task: v.task, findings: v.findings.length, cases: v.cases.length, changes: v.changes.length, newestFinding: v.findings[0] ? { id: v.findings[0].id, title: v.findings[0].title, foundAt: new Date(v.findings[0].foundAt).toISOString() } : null });
          });
        },
      }),
      "finding add": cliCommand({
        summary: "Add a finding (something that went well, or went wrong / wasn't smooth) and put it in the user's inbox as a card on the self-improvement task.",
        description: "A finding is kept as it happened. --ref (e.g. the chat and message it came from) makes a retry safe: a known ref returns that finding and writes nothing. The card's answers go to the improvement chat.",
        options: {
          mark: { type: "string", description: "+ (went well) or - (went wrong or wasn't smooth)", required: true },
          title: { type: "string", description: "What happened, one short line in words the user knows", required: true },
          what: { type: "string", description: "What happened, a few plain lines (shown on the card and when opened)" },
          how: { type: "string", description: "How it happened: the traced cause, in plain words" },
          why: { type: "string", description: "Responsible, and why: the level, which agent or part, and the reason" },
          proposed: { type: "string", description: "Proposed classification: the level, whether it is a case candidate, and why" },
          unknown: { type: "string", description: "Not known: what couldn't be found out" },
          level: { type: "string", description: `Who was responsible: ${LEVELS.join(", ")} (required for -)` },
          where: { type: "string", description: 'Where it happened, short: "Call", "Inbox", "Trip plan", "App build"' },
          happened: { type: "string", description: 'When it happened: YYYY-MM-DD, "YYYY-MM-DD HH:MM" (local time) or ISO' },
          link: { type: "string", description: "The moment it came from: thr_…(#msg=N), card_… or a web address" },
          ref: { type: "string", description: "A key of your own (at most 200 characters), so the same moment is never added twice" },
          context: { type: "string", description: "What the card is about and why it is in front of the user now (default: a fixed line about the daily review)" },
          option: { type: "string", repeatable: true, description: 'A choice for this decision (repeatable); replaces "Make it a case"/"Not a case", "Talk about it" stays' },
          "no-card": { type: "boolean", description: "Keep it in Findings only, without a card (for tests and imports)" },
        },
        async run({ options }, ctx) {
          return guard(() => {
            const r = improve.addFinding({ mark: options.mark, title: options.title, what: options.what, how: options.how, why: options.why, proposed: options.proposed, unknown: options.unknown, level: options.level, place: options.where, happened: options.happened, link: options.link, ref: options.ref, card: options["no-card"] !== true, context: options.context, options: options.option }, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, exists: r.exists, ...(r.exists ? { note: "A finding with this --ref already exists; nothing new was written." } : {}), finding: r.finding, card: r.card });
          });
        },
      }),
      "finding set": cliCommand({
        summary: "Fill in or change an existing finding (its id stays; the Improve tab shows it at once). A card already in the user's inbox doesn't change: finding card puts a new one.",
        positionals: [{ name: "finding", description: "find_…", required: true }],
        options: {
          title: { type: "string", description: "What happened, one short line" },
          what: { type: "string", description: "What happened, a few plain lines" },
          how: { type: "string", description: "How it happened" },
          why: { type: "string", description: "Responsible, and why" },
          proposed: { type: "string", description: "Proposed classification" },
          unknown: { type: "string", description: 'Not known ("" empties a line)' },
          level: { type: "string", description: `Who was responsible: ${LEVELS.join(", ")}` },
        },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const f = improve.setFinding(positionals.finding, options, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, finding: f });
          });
        },
      }),
      "finding card": cliCommand({
        summary: "A new card for an existing finding, or one card for several that share a cause. Their open old cards are taken back in the same step; the findings stay.",
        options: {
          finding: { type: "string", repeatable: true, required: true, description: "find_… (repeatable: several findings, one card)" },
          title: { type: "string", description: "The card's title (default: the finding's; required for several)" },
          how: { type: "string", description: "How it happened (default: the finding's; for several: give the shared cause)" },
          why: { type: "string", description: "Responsible, and why (same)" },
          proposed: { type: "string", description: "Proposed classification (same)" },
          unknown: { type: "string", description: "Not known (same)" },
          context: { type: "string", description: "What the card is about and why it is in front of the user now (default: a fixed line about the daily review)" },
          option: { type: "string", repeatable: true, description: 'A choice for this decision (repeatable); replaces "Make it a case"/"Not a case", "Talk about it" stays' },
        },
        async run({ options }, ctx) {
          return guard(() => {
            const { finding, option, ...rest } = options;
            const r = improve.cardFor(finding ?? [], { ...rest, options: option }, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, ...r });
          });
        },
      }),
      "finding list": cliCommand({
        summary: "Findings, newest first.",
        options: { limit: { type: "string", description: "How many (default 100)" } },
        async run({ options }) {
          return guard(() => out(improve.findings(Math.min(Math.max(Number(options.limit ?? 100) || 100, 1), 1000)).map((f) => ({ ...f, found_at: new Date(f.found_at).toISOString(), happened_at: f.happened_at ? new Date(f.happened_at).toISOString() : null }))));
        },
      }),
      "case add": cliCommand({
        summary: "Make a case from findings (with the user, in the improvement chat): the least that still shows the situation, and what should or should not come out.",
        options: {
          mark: { type: "string", description: "+ (should keep going well) or - (must not go wrong again)", required: true },
          title: { type: "string", description: "The situation in one line", required: true },
          situation: { type: "string", description: "The case itself, exactly as a fresh agent would get it (the test input), the smallest version that still shows it" },
          fact: { type: "string", description: "The fact that decides it" },
          happened: { type: "string", description: "What went wrong (-) or right (+) that time" },
          other: { type: "string", description: "What else was possible there (for a - case; on a + case only if there is something to say)" },
          date: { type: "string", description: 'When it happened, as the user reads it' },
          replaces: { type: "string", description: "case_… this draft replaces (one the user answered “Not like this”); the old one stays readable with their words" },
          expected: { type: "string", description: "What should, or should not, come out" },
          level: { type: "string", description: `Who was responsible: ${LEVELS.join(", ")}` },
          finding: { type: "string", repeatable: true, description: "find_… it came from (repeatable)" },
          area: { type: "string", repeatable: true, description: "Where it belongs: one area from each way of sorting (`case areas`), judged by what the case tests" },
          what: { type: "string", description: "Its first title for the user: what happened, concretely, in a few words (at most 60 characters)", required: true },
          cause: { type: "string", description: "Its second title: the general mistake behind it, or the ability it shows, in a few words (at most 60 characters). Cases with the same cause use the same words", required: true },
          tests: { type: "string", description: "What it tests, for the user: one plain line they understand without remembering the moment (at most 200 characters)", required: true },
          short: { type: "string", description: "The moment, told to the user in two or three plain sentences (at most 600 characters)", required: true },
          approved: { type: "boolean", description: "The user approved it as a case" },
          confirmed: { type: "boolean", description: "The older word for --approved" },
        },
        async run({ options }, ctx) {
          return guard(() => {
            const c = improve.addCase({ mark: options.mark, title: options.title, situation: options.situation, fact: options.fact, happened: options.happened, other: options.other, moment: options.date, replaces: options.replaces, areas: options.area ?? [], what: options.what, cause: options.cause, tests: options.tests, short: options.short, expected: options.expected, level: options.level, findings: options.finding, confirmed: options.approved === true || options.confirmed === true }, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, case: { ...c, verdict: verdictForAgents(c.verdict) }, ...(c.verdict ? {} : { buttonsOnACardAskingAboutIt: CASE_BUTTONS }) });
          });
        },
      }),
      "case set": cliCommand({
        summary: "Change how a case is described to the user: its two titles, its area, what it tests, the moment in short. The case itself never changes, so an approval stays.",
        positionals: [{ name: "case", description: "case_…", required: true }],
        options: { area: { type: "string", repeatable: true, description: "An area from `case areas`; it moves there within that way of sorting" }, what: { type: "string", description: "What happened, in a few words" }, cause: { type: "string", description: "The general mistake behind it, or the ability it shows, in a few words" }, tests: { type: "string", description: "What it tests, one plain line" }, short: { type: "string", description: "The moment in two or three plain sentences" }, replaces: { type: "string", description: "case_… it takes the place of, when the user decided so afterwards; an approved one only gives way to one they approved too; none takes that back" } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const c = improve.setCase(positionals.case, { areas: options.area, what: options.what, cause: options.cause, tests: options.tests, short: options.short, replaces: options.replaces }, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, case: { id: c.id, title: c.title, areas: improve.caseList().find((x) => x.id === c.id)?.areas, what: c.what, cause: c.cause, tests: c.tests, short: c.short } });
          });
        },
      }),
      "case areas": cliCommand({
        summary: "The ways the cases are sorted for the user, each with its areas and their cases. An area without cases shows what nothing covers yet.",
        async run() {
          return guard(() => out(improve.ways()));
        },
      }),
      "case sort": cliCommand({
        summary: "Sort the cases in one more way, or replace a way of sorting whole (same \"way\"): --file with { way, areas: [{ name, about, cases }] }, the form `case areas` prints. The answer names the cases it leaves out.",
        options: { file: { type: "string", description: "Absolute path of the JSON file on the bb server" }, remove: { type: "string", description: "Take this way of sorting away (the cases stay)" } },
        async run({ options }, ctx) {
          return guard(async () => {
            if (!options.file === !options.remove) throw new Invalid("Give either --file or --remove.");
            if (options.remove) improve.removeWay(options.remove, by(ctx));
            const r = options.file ? improve.sortCases(await jsonFile(options.file), by(ctx)) : { removed: options.remove };
            desk["bb"].changed();
            return out({ ok: true, ...r });
          });
        },
      }),
      "case approve": approveCase("Mark a case as approved by the user (or, with --no, as a draft again)."),
      "case confirm": approveCase("The older name of `case approve`."),
      "case remove": cliCommand({
        summary: "Take a case out of the user's list, its areas and the counts, approved or not. Nothing is deleted: `case list` still has it (out_at, out_why), its runs stay, and `case restore` brings it back.",
        positionals: [{ name: "case", description: "case_…", required: true }],
        options: { why: { type: "string", description: "Why, in the user's words", required: true } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const c = improve.removeCase(positionals.case, options.why, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, takenOut: { id: c.id, title: c.title, why: c.out_why } });
          });
        },
      }),
      "case restore": cliCommand({
        summary: "Bring a case back that was taken out, with its verdict as it was.",
        positionals: [{ name: "case", description: "case_…", required: true }],
        options: {},
        async run({ positionals }, ctx) {
          return guard(() => {
            const c = improve.restoreCase(positionals.case, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, case: { id: c.id, title: c.title, verdict: verdictForAgents(c.verdict), areas: improve.caseList().find((x) => x.id === c.id)?.areas } });
          });
        },
      }),
      "case list": cliCommand({
        summary: "Cases, newest first, each with the user's verdict: draft (no answer yet), approved, not like this or talk (the user wants to talk about it), their words as the user wrote them, when, and replaces/replacedBy. Only approved ones count as cases.",
        options: { json: { type: "boolean", description: "The output is always JSON; accepted for scripts" } },
        async run() {
          return guard(() => out(improve.caseList()));
        },
      }),
      "run add": cliCommand({
        summary: "Write an eval run into Improve > Runs: which cases were played, by which sides, with a verdict per try. The tool that plays them calls it at the start (status running), and again at the end with the same ref.",
        description: "The file: { ref, title, at, status, error, about, result, how, judge, limits: [], sides: [{ key, name, about }], cases: [{ key, title, case, situation, expected }], results: [{ case, side, verdict, did, why }] }. verdict: right, unclear, wrong, failed (it didn't finish) or open (not judged). A known ref replaces that run whole.",
        options: { file: { type: "string", description: "Absolute path of the JSON file on the bb server", required: true } },
        async run({ options }, ctx) {
          return guard(async () => {
            const r = runs.add(await jsonFile(options.file), by(ctx));
            desk["bb"].changed();
            return out({ ok: true, run: r });
          });
        },
      }),
      "run fail": cliCommand({
        summary: "Say that a run broke off: it shows as failed with the reason, and keeps the results it has.",
        positionals: [{ name: "run", description: "run_… or its ref", required: true }],
        options: { error: { type: "string", description: "What went wrong", required: true } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            const r = runs.fail(positionals.run, options.error, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, run: r });
          });
        },
      }),
      "run list": cliCommand({
        summary: "The eval runs, newest first, with each side's results. Totals of different runs, or of sides that played different cases, can't be compared.",
        async run() {
          return guard(() => out(runs.view().map((r) => ({ id: r.id, title: r.title, at: new Date(r.at).toISOString(), status: r.status, error: r.error, cases: r.moments.length, sides: r.sides.map((s) => ({ name: s.name, ...sideTally(r.marks, s.key) })) }))));
        },
      }),
      "run show": cliCommand({
        summary: "One eval run whole, in the form `run add` takes.",
        positionals: [{ name: "run", description: "run_… or its ref", required: true }],
        async run({ positionals }) {
          return guard(() => out(runs.show(positionals.run)));
        },
      }),
      "run remove": cliCommand({
        summary: "Take an eval run out of Desk (one written by mistake). The cases stay.",
        positionals: [{ name: "run", description: "run_… or its ref", required: true }],
        async run({ positionals }, ctx) {
          return guard(() => {
            const r = runs.remove(positionals.run, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, ...r });
          });
        },
      }),
      "change log": cliCommand({
        summary: "Log a change that was applied (after the user decided it in the improvement chat): it appears in Improve's Changelog.",
        options: {
          title: { type: "string", description: "What changed, one line in words the user knows", required: true },
          where: { type: "string", description: "The part that changed: the chief's rules, a skill's name, card instructions, a job's settings…", required: true },
          before: { type: "string", description: "The exact text before (if something was replaced)" },
          after: { type: "string", description: "The exact text after" },
          why: { type: "string", description: "Why, in a line" },
          chat: { type: "string", description: "The chat where it was decided (default: this chat)" },
          finding: { type: "string", repeatable: true, description: "find_… behind it (repeatable)" },
          case: { type: "string", repeatable: true, description: "case_… behind it (repeatable)" },
        },
        async run({ options }, ctx) {
          return guard(() => {
            const c = improve.logChange({ title: options.title, part: options.where, before: options.before, after: options.after, why: options.why, chat: options.chat ?? ctx.threadId ?? null, findings: options.finding, cases: options.case }, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, change: c });
          });
        },
      }),
      "change list": cliCommand({
        summary: "The changelog, newest first.",
        async run() {
          return guard(() => out(improve.changes()));
        },
      }),

      // ---------------------------------------------------------- chats
      "chat link": cliCommand({
        summary: "Put a chat on a task (a chat has one task). Default: this chat. --responsible also makes it the task's responsible chat.",
        options: { task: { type: "string", description: "task_…", required: true }, thread: { type: "string", description: "The chat (default: yours)" }, responsible: { type: "boolean", description: "Make it the task's responsible chat" } },
        async run({ options }, ctx) {
          return guard(() => {
            const thread = needThread(ctx, options.thread, "--thread");
            store.linkChat(thread, options.task, "link", by(ctx), options.responsible);
            desk["bb"].changed();
            return out({ ok: true, thread, task: taskView(store, store.mustTask(options.task)) });
          });
        },
      }),
      "chat unlink": cliCommand({
        summary: "Take a chat off its task.",
        options: { thread: { type: "string", description: "The chat (default: yours)" } },
        async run({ options }, ctx) {
          return guard(() => {
            const thread = needThread(ctx, options.thread, "--thread");
            store.unlinkChat(thread, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, thread });
          });
        },
      }),
      "chat old": cliCommand({
        summary: "For the thread cleanup: which open chats may be archived (helpers the user never wrote in, some hours after they finished; chats the user wrote in only after a long quiet time) and why the others stay. Changes nothing.",
        options: {},
        async run() {
          return guard(async () => out(await oldChats()));
        },
      }),
      "chat show": cliCommand({
        summary: "Which task a chat works on (default: yours), and whether it is responsible for it.",
        options: { thread: { type: "string", description: "The chat (default: yours)" } },
        async run({ options }, ctx) {
          return guard(() => {
            const thread = needThread(ctx, options.thread, "--thread");
            const t = store.chatTask(thread);
            return out({ thread, task: t ? taskView(store, t) : null, responsible: !!t && t.responsible === thread, responsibleFor: store.tasks().filter((x) => x.responsible === thread).map((x) => ({ id: x.id, title: x.title })) });
          });
        },
      }),

      // ---------------------------------------------------------- the voice app
      "voice ingest": cliCommand({
        summary: "For the voice app itself: takes its technical events as JSON (--events-stdin). Unknown fields are dropped; an event already known is counted, not an error.",
        options: { events: { type: "string", stdin: true, required: true, description: 'The JSON envelope {"v":1,"device":…,"events":[…]}' }, json: jsonFlag },
        async run({ options }) {
          return guard(() => {
            try {
              return out(voice.ingest(options.events));
            } finally {
              desk["bb"].changed();
            }
          });
        },
      }),
      "voice show": cliCommand({
        summary: "How the voice app is doing: devices, problems, how long its steps take, speech models by recording length and network.",
        options: { days: { type: "integer", min: 1, max: 90, default: 7, description: "Over how many days" }, json: jsonFlag },
        async run({ options }) {
          return guard(() => out(voice.view(options.days)));
        },
      }),
      "voice log": cliCommand({
        summary: "The voice app's events one by one, newest first (technical data only, never text).",
        options: {
          kind: { type: "enum", values: [...KINDS, "chief"] as const, description: `${KINDS.join(" | ")} | chief (the user's turns that took a message from the app, with the pause before it)` },
          bad: { type: "boolean", description: "Only what failed" },
          device: { type: "string", description: "Only this device (its id, from voice show)" },
          limit: { type: "integer", min: 1, max: 1000, default: 50, description: "How many (1–1000)" },
          json: jsonFlag,
        },
        async run({ options }) {
          return guard(() => out(voice.events({ kind: options.kind, bad: options.bad, device: options.device }, options.limit).rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }))));
        },
      }),

      // ---------------------------------------------------------- topics, jobs, inbox, log
      "topic list": cliCommand({
        summary: "Topics, with how many open tasks each has.",
        async run() {
          return out(store.topics().map((t) => ({ topic: t.name, open: t.open })));
        },
      }),
      "topic rename": cliCommand({
        summary: "Rename a topic.",
        positionals: [
          { name: "old", description: "Current name", required: true },
          { name: "new", description: "New name", required: true },
        ],
        async run({ positionals }, ctx) {
          return guard(() => {
            store.renameTopic(positionals.old, positionals.new, by(ctx));
            desk["bb"].changed();
            return out({ ok: true });
          });
        },
      }),
      "topic remove": cliCommand({
        summary: "Remove a topic that has no tasks.",
        positionals: [{ name: "name", description: "The topic", required: true }],
        async run({ positionals }, ctx) {
          return guard(() => {
            store.removeTopic(positionals.name, by(ctx));
            desk["bb"].changed();
            return out({ ok: true });
          });
        },
      }),
      "job link": cliCommand({
        summary: "Say which task a regular job (bb automation) belongs to: its failed runs become cards on that task, and the task lists it.",
        positionals: [{ name: "job", description: "auto_…", required: true }],
        options: { task: { type: "string", description: "task_…", required: true } },
        async run({ options, positionals }, ctx) {
          return guard(() => {
            store.linkJob(positionals.job, options.task, by(ctx));
            desk["bb"].changed();
            return out({ ok: true });
          });
        },
      }),
      "job unlink": cliCommand({
        summary: "Take a job off its task.",
        positionals: [{ name: "job", description: "auto_…", required: true }],
        async run({ positionals }, ctx) {
          return guard(() => {
            store.unlinkJob(positionals.job, by(ctx));
            desk["bb"].changed();
            return out({ ok: true });
          });
        },
      }),
      "job list": cliCommand({
        summary: "Every regular job with its schedule, next run, last result, and the task it belongs to.",
        async run() {
          return guard(async () => {
            const { automations } = await desk.jobs();
            return out(automations.map((a) => ({ id: a.id, name: a.name, enabled: a.enabled, schedule: a.trigger.cron ?? a.trigger.triggerType, nextRun: a.nextRunAt ? new Date(a.nextRunAt).toISOString() : null, lastRun: a.lastRunAt ? new Date(a.lastRunAt).toISOString() : null, lastResult: a.lastRunStatus, lastError: a.lastError, task: store.jobTask(a.id) })));
          });
        },
      }),
      log: cliCommand({
        summary: "What happened in Desk, newest first (all, or one task's).",
        options: { task: { type: "string", description: "Only this task" }, limit: { type: "integer", min: 1, max: 1000, default: 50, description: "How many entries (1–1000)" } },
        async run({ options }) {
          return out(store.events({ task: options.task, limit: options.limit }).map((e) => ({ at: new Date(e.at).toISOString(), task: e.task_id, card: e.card_id, by: e.by, text: e.text })));
        },
      }),
      problems: cliCommand({
        summary: "Failures Desk shows the user (not yet dismissed): what failed and why.",
        options: { all: { type: "boolean", description: "Include dismissed or resolved ones" } },
        async run({ options }) {
          return out(store.problems(options.all).map((p) => ({ id: p.id, what: p.what, detail: p.detail, count: p.count, first: new Date(p.first_at).toISOString(), last: new Date(p.last_at).toISOString(), resolved: p.resolved_at ? new Date(p.resolved_at).toISOString() : null })));
        },
      }),
      import: cliCommand({
        summary: "Bring in topics, tasks, chats, jobs, results and cards from a JSON file (the migration). --check validates without writing.",
        description: "Format: see COMMANDS.md in the plugin folder. All or nothing: if anything is wrong, nothing is written.",
        options: { file: { type: "string", description: "Absolute path of the JSON file on the bb server", required: true }, check: { type: "boolean", description: "Only validate and show what would be made" }, force: { type: "boolean", description: "Import even though Desk already holds tasks (makes everything in the file again)" } },
        async run({ options }, ctx) {
          return guard(async () => {
            const raw = await readServerFile(options.file, 20 * 1024 * 1024, "--file");
            let data: unknown;
            try {
              data = JSON.parse(raw);
            } catch (e) {
              throw new PluginCliError(`${options.file} isn't valid JSON: ${e instanceof Error ? e.message : String(e)}`, { code: "invalid" });
            }
            const plan = await importPlan(data, options.file);
            // A second run would make every task and card again: refused on a Desk that already holds tasks.
            const held = (store.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE created_by != 'desk'`).get() as { n: number }).n;
            if (held && !options.check && !options.force)
              throw new PluginCliError(`Desk already holds ${held} task${held === 1 ? "" : "s"}; importing would make everything in the file again. Nothing was written.`, { code: "not_empty", hint: "Import into an empty Desk, or add --force to make everything in the file a second time." });
            if (options.check) {
              const would = runImport(store, plan, by(ctx), true);
              // Unmistakable: nothing was made, so no ids are given (tools must not take these for real ones).
              return out({ ok: true, check: true, checked: true, imported: false, wouldMake: { ...would, tasks: would.tasks.map((t) => ({ ref: t.ref, title: t.title, id: null })) }, ...(held ? { warning: `Desk already holds ${held} task${held === 1 ? "" : "s"}: a real import needs --force.` } : {}), note: "Checked with every write rolled back; nothing was imported." });
            }
            const r = runImport(store, plan, by(ctx));
            desk["bb"].changed();
            return out({ ok: true, made: r });
          });
        },
      }),
    },
  });
}
