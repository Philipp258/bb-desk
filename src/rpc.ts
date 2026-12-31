// The app's calls (frontend ↔ server). Inputs are checked here; the store checks the rest. Output shapes are the
// types in views.ts (kept as z.any() on the wire; views.ts is the one definition both sides import).
import { DOOR } from "./limits.js";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { RANGES } from "./usage.js";
import { KINDS, LENGTHS } from "./voice.js";

const taskId = z.string().regex(/^task_[A-Za-z0-9]+$/, "a task id (task_…)");
const cardId = z.string().regex(/^card_[A-Za-z0-9]+$/, "a card id (card_…)");
const threadId = z.string().regex(/^thr_[A-Za-z0-9]+$/, "a chat id (thr_…)");
const ok = z.object({ ok: z.literal(true) });

/** Made by the page once per tap; a retry of the same tap sends the same id. */
const requestId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

export const rpcContract = defineRpcContract({
  /** Counts for the footer, open problems, the chief's id. */
  overview: { input: z.null(), output: z.any() },
  /** Every open card in the user's order, with its task and the questions asked on it (no page HTML). */
  inbox: { input: z.null(), output: z.any() },
  /** The same with the cards waiting for a reply and the "For later" list beside it, read in one go so a card is in exactly one. */
  inboxAll: { input: z.null(), output: z.any() },
  /** Cards the user answered, newest first (a page; `before` reads on), each with its chat. */
  cardsAnswered: { input: z.object({ before: z.object({ at: z.number(), id: cardId }).strict().optional() }).strict(), output: z.any() },
  /** Later on a card, and back into the inbox; `kept`: what the user had typed or marked on it. Not an answer. */
  cardLater: {
    input: z.object({ id: cardId, later: z.boolean(), kept: z.object({ text: z.string().max(DOOR), rows: z.record(z.string().max(200), z.enum(["yes", "no"])) }).strict().optional() }).strict(),
    output: z.any(),
  },
  /** The user puts a card somewhere else in their inbox: before another one, or last (null). `why`: their reason, if they give one. */
  cardPlace: { input: z.object({ id: cardId, before: cardId.nullable(), why: z.string().max(DOOR).optional() }).strict(), output: z.any() },
  /** One card in full: with its page HTML and what its page sent or saved. */
  card: { input: z.object({ id: cardId, light: z.boolean().optional() }).strict(), output: z.any() },
  /** One picture of a card's screen or page, as a data: address (the frame it shows in can't load anything from bb itself). */
  cardImage: { input: z.object({ id: cardId, key: z.string().regex(/^[0-9a-f]{24}$/) }).strict(), output: z.any() },
  /** What the user filled in on a card's own screen. */
  screenSaved: { input: z.object({ id: cardId }).strict(), output: z.any() },
  screenSave: { input: z.object({ id: cardId, value: z.any() }).strict(), output: ok },
  /** A file on this server a link in a chat points to (src/files.ts). */
  hostFile: { input: z.object({ path: z.string().min(1).max(2000) }).strict(), output: z.any() },
  /** After bb didn't confirm an answer: the user says whether it arrived (yes → answered; no → open for a new answer). */
  cardUnsure: { input: z.object({ id: cardId, arrived: z.boolean(), requestId: requestId.optional() }).strict(), output: z.any() },
  /** The user's answer, in one step: a button, a form drawn on the card, the rows of a group card. What they type in the field: cardAsk. */
  cardAnswer: {
    input: z
      .object({
        id: cardId,
        requestId: requestId.optional(),
        /** Which drawing of the card was on screen (stampOf), if it was drawn. */
        drawing: z.string().max(40).optional(),
        answer: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("option"), option: z.string().min(1).max(200) }),
          z.object({ kind: z.literal("text"), text: z.string().min(1).max(DOOR) }),
          // "Dismiss" on every card, the reason optional.
          z.object({ kind: z.literal("dismiss"), reason: z.string().max(DOOR).optional() }),
          z.object({ kind: z.literal("items"), items: z.array(z.object({ label: z.string().max(200), answer: z.enum(["yes", "no"]) })).min(1).max(60) }),
        ]),
      })
      .strict(),
    output: z.any(),
  },
  /** The user's words on a card: to its responsible chat, which judges whether the card is done; the reply shows under it. `again`: the message this repeats. */
  cardAsk: { input: z.object({ id: cardId, text: z.string().min(1).max(DOOR), again: z.string().regex(/^ask_[A-Za-z0-9]+$/).optional(), requestId: requestId.optional() }).strict(), output: z.any() },
  /** The user has seen the answers on this card (the "answer ready" marker goes). */
  /**
   * What became of a tap that carried this request id, after the page lost the reply:
   * unknown = Desk never got it (nothing was sent; the same id may be sent again);
   * running = still being sent; done = it went through (result as the call returns it);
   * failed = it failed after Desk started sending (error says what is known).
   */
  requestState: { input: z.object({ requestId }).strict(), output: z.any() },
  cardSeen: { input: z.object({ id: cardId }).strict(), output: ok },
  /** From the card's page (Open): bb.send answers the card; bb.save keeps a value for the page. */
  pageSend: { input: z.object({ id: cardId, text: z.string().min(1).max(DOOR), requestId: requestId.optional() }).strict(), output: z.any() },
  pageSave: { input: z.object({ id: cardId, value: z.any() }).strict(), output: ok },
  /** Topics and every task (open and done, without logs). */
  tasks: { input: z.null(), output: z.any() },
  /** One task in full: path, tasks inside, open cards, results, chats, jobs, log. */
  task: { input: z.object({ id: taskId }).strict(), output: z.any() },
  /** A task of the user's own, made in the app (+ New). */
  taskCreate: {
    input: z
      .object({
        title: z.string().min(1).max(200),
        topic: z.string().max(80).nullable().optional(),
        parent: taskId.nullable().optional(),
        priority: z.enum(["now", "soon", "later"]).optional(),
        due: z.string().max(20).nullable().optional(),
        backOn: z.string().max(20).nullable().optional(),
        description: z.string().max(DOOR).nullable().optional(),
        owner: z.enum(["you", "agent"]).optional(),
        requestId: requestId.optional(),
      })
      .strict(),
    output: z.any(),
  },
  /**
   * The You / Agent switch: hands the task over and tells its responsible chat (or the chief). The task changes hands
   * only once bb took the message, so what the switch shows is who really has it.
   */
  taskHandOver: { input: z.object({ id: taskId, owner: z.enum(["you", "agent"]), requestId }).strict(), output: z.any() },
  /** The user's change to a task's own fields from the task screen (who has it: taskHandOver). */
  taskUpdate: {
    input: z
      .object({
        id: taskId,
        title: z.string().min(1).max(200).optional(),
        topic: z.string().max(80).nullable().optional(),
        priority: z.enum(["now", "soon", "later"]).optional(),
        due: z.string().max(20).nullable().optional(),
        backOn: z.string().max(20).nullable().optional(),
        responsible: threadId.nullable().optional(),
        notes: z.string().max(DOOR).nullable().optional(),
      })
      .strict(),
    output: z.any(),
  },
  /** "Still right": the user confirms where it stands (the task stops looking old). */
  taskConfirm: { input: z.object({ id: taskId }).strict(), output: z.any() },
  taskClose: { input: z.object({ id: taskId, note: z.string().max(DOOR).optional() }).strict(), output: z.any() },
  taskReopen: { input: z.object({ id: taskId }).strict(), output: z.any() },
  /** "Tell it what changed": goes to the task's responsible chat (or the chief) and into its log. */
  taskTell: { input: z.object({ id: taskId, text: z.string().min(1).max(DOOR), requestId: requestId.optional() }).strict(), output: z.any() },
  /** Regular jobs (bb automations) with schedule, next run, last result, their task. */
  jobs: { input: z.null(), output: z.any() },
  /** A chat the user starts: a child of the chief if there is one, with the message the user wrote. */
  chatCreate: {
    input: z.object({ title: z.string().max(200).optional(), prompt: z.string().min(1).max(DOOR), pick: z.object({ providerId: z.string().min(1).max(100), model: z.string().min(1).max(200), reasoningLevel: z.string().min(1).max(40), serviceTier: z.string().min(1).max(40).optional() }).strict().optional(), requestId }).strict(),
    output: z.any(),
  },
  /** What such a chat runs on when the user chooses nothing, to start the picker with. */
  chatDefaults: { input: z.null(), output: z.any() },
  /** The model a chat runs on, by name. */
  chatModel: { input: z.object({ threadId }).strict(), output: z.any() },
  /** Which task each chat works on, and which tasks each chat is responsible for. */
  chatLinks: { input: z.null(), output: z.any() },
  /** The chat the user last had open (kept on the server, so it survives a reload or another device). */
  lastChat: { input: z.null(), output: z.any() },
  /** The Chat tab: the chief, recent chats, older ones (a page; `before` reads on). */
  chatList: { input: z.object({ before: z.object({ at: z.number(), id: threadId }).strict().optional() }).strict(), output: z.any() },
  /** Search in titles, the user's words, tasks, results; `deep` also asks bb for the messages (slower). Archived ones too. */
  chatSearch: { input: z.object({ q: z.string().min(1).max(200), deep: z.boolean().optional() }).strict(), output: z.any() },
  /** The regular jobs' runs of the last 7 days, archived ones too. */
  jobRuns: { input: z.null(), output: z.any() },
  /** The usage page: limits, tokens per task, chat and job, over a range or a part of it the user tapped. */
  usage: { input: z.object({ source: z.enum(["claude", "grok"]).optional(), range: z.enum(RANGES), part: z.object({ from: z.number(), to: z.number() }).strict().nullable().optional() }).strict(), output: z.any() },
  /** How full Claude's limits are, for the top of every chat; null where Claude was never used. */
  claudeLimits: { input: z.null(), output: z.any() },
  /** The voice app: devices, problems, how long the steps take, over 1, 7 or 30 days. */
  voice: { input: z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(30)]) }).strict(), output: z.any() },
  /** Takes a device off the list, with everything it sent; it is back when it sends again. */
  voiceDeviceRemove: { input: z.object({ device: z.string().min(1).max(64) }).strict(), output: z.any() },
  /** Its events one by one, newest (or slowest) first; `before` reads on. */
  voiceEvents: {
    input: z
      .object({
        kind: z.enum([...KINDS, "chief"]).optional(),
        device: z.string().max(64).optional(),
        model: z.string().max(80).optional(),
        length: z.number().int().min(0).max(LENGTHS.length - 1).optional(),
        net: z.enum(["mobile", "wifi", "other"]).optional(),
        bad: z.boolean().optional(),
        since: z.number().optional(),
        until: z.number().optional(),
        before: z.object({ at: z.number(), n: z.number().int() }).strict().optional(),
        slowest: z.boolean().optional(),
      })
      .strict(),
    output: z.any(),
  },
  /** `late`: what went wrong on the tries before this one, for the log. */
  setLastChat: { input: z.object({ threadId, late: z.string().max(500).optional() }).strict(), output: ok },
  /** Knowledge: what exists (profile, rules, notes by folder, skills), one file, a search. */
  improve: { input: z.null(), output: z.any() },
  /** The eval runs with a mark per try; what a try did and why it was judged so comes per case. */
  evalRuns: { input: z.null(), output: z.any() },
  evalMoment: { input: z.object({ run: z.string().regex(/^run_[A-Za-z0-9]+$/), key: z.string().min(1).max(80) }).strict(), output: z.any() },
  /** The user's verdict on a case (null: undo); `seen` is the one their page showed. The values are the stored ones (src/verdict.ts). */
  caseJudge: { input: z.object({ id: z.string().regex(/^case_[A-Za-z0-9]+$/), verdict: z.enum(["right", "not right", "talk"]).nullable(), seen: z.enum(["right", "not right", "talk"]).nullable(), words: z.string().max(DOOR).optional(), requestId: requestId.optional() }).strict(), output: z.any() },
  /** `fresh`: read the files again before answering (else the kept list, checked behind the answer). */
  knowledge: { input: z.object({ fresh: z.boolean().optional() }).strict().nullable(), output: z.any() },
  knowledgeFile: { input: z.object({ path: z.string().min(1).max(1000) }).strict(), output: z.any() },
  /** A page of the notes (HTML), for its frame. */
  knowledgePage: { input: z.object({ path: z.string().min(1).max(1000) }).strict(), output: z.any() },
  knowledgeSearch: { input: z.object({ q: z.string().min(1).max(200) }).strict(), output: z.any() },
  /** What happened (newest first), all or one task's; paging with `before`. */
  log: { input: z.object({ task: taskId.optional(), before: z.number().int().optional(), limit: z.number().int().min(1).max(500).optional() }).strict(), output: z.any() },
  problems: { input: z.object({ all: z.boolean().optional() }).strict(), output: z.any() },
  problemDismiss: { input: z.object({ id: z.number().int() }).strict(), output: ok },
});
