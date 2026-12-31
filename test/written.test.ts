// What the user writes on a card: it stays until its agent says it is done; no reply, a lost message or a second answer
// is seen, and nothing is carried out twice (CHECKS.md 14 to 14b).
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { type Bb, Desk, REPLY_LATE_MS, type ThreadInfo, type TimelineRow, Unsure } from "../src/desk";
import { Store } from "../src/store";
import { answeredView, cardView } from "../src/views";

const CHIEF = "thr_chief";
const MIN = 60_000;

function setup() {
  const store = new Store(new Database(":memory:"));
  const f = {
    threads: { [CHIEF]: {}, thr_w: {} } as Record<string, Partial<ThreadInfo>>,
    rows: {} as Record<string, TimelineRow[]>,
    queue: [] as string[],
    error: null as string | null,
    sent: [] as { to: string; text: string }[],
    send: null as null | (() => Promise<string>),
  };
  const bb = {
    thread: async (id: string) => (f.threads[id] ? ({ id, title: id, status: "idle", parentThreadId: null, projectId: "p", environmentId: null, archivedAt: null, ...f.threads[id] } as ThreadInfo) : null),
    send: async (to: string, text: string) => {
      if (f.send) await f.send();
      f.sent.push({ to, text });
      (f.rows[to] ??= []).push({ role: "user", text, createdAt: Date.now() } as TimelineRow);
      return "sent";
    },
    timeline: async (id: string) => ({ rows: f.rows[id] ?? [], older: null }),
    queued: async () => f.queue,
    lastError: async () => f.error,
    changed() {},
  } as unknown as Bb;
  const desk = new Desk(store, bb, () => ({ chief: CHIEF }) as never);
  const t = store.createTask({ title: "Router", priority: "soon", responsible: "thr_w" }, "thr_w");
  const card = store.createCard({ task: t.id, title: "Which router?", options: ["A", "B"] }, "thr_w");
  const says = (text: string, to = "thr_w") => (f.rows[to] ??= []).push({ role: "assistant", text, createdAt: Date.now() } as TimelineRow);
  const view = () => cardView(store, store.mustCard(card.id));
  const where = () => ({ inbox: store.inbox().length, asked: store.asked().length, later: store.later().length, count: store.counts().cards });
  return { store, f, desk, t, card, says, view, where };
}
const inbox = { inbox: 1, asked: 0, later: 0, count: 1 };
const withAgent = { inbox: 0, asked: 1, later: 0, count: 0 };

describe("written on a card", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => void (s = setup()));

  it("the message says what to do; the card waits for the agent, then for the user again with the reply", async () => {
    const a = await s.desk.askOnCard(s.card.id, "Is A enough?");
    const m = s.f.sent[0]!.text;
    expect(m.startsWith("Is A enough?\n\n---\n[Desk] Written on your card “Which router?”")).toBe(true);
    expect(m).toContain(`bb desk card done ${s.card.id} ${a.id}`);
    expect(s.where()).toEqual(withAgent);
    expect(s.view()).toMatchObject({ state: "open", withAgent: true, answerReady: false, trouble: null });
    s.f.threads.thr_w = { status: "active" };
    s.says("Looking…");
    await s.desk.collectAnswers();
    expect(s.where()).toEqual(withAgent); // its turn isn't over
    s.f.threads.thr_w = {};
    s.says("Yes.");
    await s.desk.collectAnswers();
    expect(s.store.ask(a.id)!.answer).toBe("Looking…\n\nYes.");
    expect(s.where()).toEqual(inbox);
    expect(s.view().answerReady).toBe(true);
    s.store.markSeen(s.card.id);
    expect(s.where()).toEqual(inbox);
  });

  it("done: the card leaves with the user's words, once, and the reply that follows is kept", async () => {
    const q = await s.desk.askOnCard(s.card.id, "Is A enough?");
    s.says("Yes.");
    await s.desk.collectAnswers();
    const a = await s.desk.askOnCard(s.card.id, "Then A.");
    const c = s.store.settle(s.card.id, a.id, "thr_w");
    expect(c.card).toMatchObject({ state: "answered", answer: "Then A.", answer_kind: "text", answer_to: "thr_w" });
    expect(s.store.settle(s.card.id, a.id, "thr_w").already).toBe(true);
    expect(() => s.store.settle(s.card.id, q.id, "thr_w")).toThrow(/answered this card meanwhile/);
    expect(s.where()).toEqual({ inbox: 0, asked: 0, later: 0, count: 0 });
    s.says("Ordered A.");
    await s.desk.collectAnswers();
    const [row] = s.store.answeredCards(undefined, 10).map((x) => answeredView(x, s.store.asks(x.id)));
    expect(row).toMatchObject({ answer: "Then A.", reply: "Ordered A.", takenBack: false, chat: "thr_w" });
  });

  it("done is refused after a tapped answer, after a newer message, and when the user wrote nothing", async () => {
    expect(() => s.store.settle(s.card.id, undefined, "thr_w")).toThrow(/hasn't written anything.*card close/);
    const a = await s.desk.askOnCard(s.card.id, "Take A.");
    const b = await s.desk.askOnCard(s.card.id, "No, wait.");
    expect(() => s.store.settle(s.card.id, a.id, "thr_w")).toThrow(/written again.*No, wait\./s);
    expect(() => s.store.settle(s.card.id, undefined, "thr_w")).toThrow(/more than once/);
    await s.desk.answer(s.card.id, { kind: "option", option: "B" });
    expect(s.f.sent.at(-1)!.text).toContain("don't do again");
    expect(() => s.store.settle(s.card.id, b.id, "thr_w")).toThrow(/“B”/);
    expect(s.store.card(s.card.id)!.answer).toBe("B");
  });

  it("words sent in two messages before any reply settle it together, and one reply covers both", async () => {
    const a = await s.desk.askOnCard(s.card.id, "Take A.");
    const b = await s.desk.askOnCard(s.card.id, "In white.");
    s.says("Will do.");
    expect(s.store.settle(s.card.id, b.id, "thr_w").card.answer).toBe("Take A.\n\nIn white.");
    await s.desk.collectAnswers();
    expect(s.store.ask(a.id)).toMatchObject({ status: "answered", answer: "" });
    expect(s.store.ask(b.id)!.answer).toBe("Will do.");
  });

  it.each([
    ["error", (s: ReturnType<typeof setup>) => ((s.f.threads.thr_w = { status: "error" }), (s.f.error = "limit, resets 12:40")), 0],
    ["gone", (s: ReturnType<typeof setup>) => (s.f.threads.thr_w = { archivedAt: 1 }), 0],
    ["gone", (s: ReturnType<typeof setup>) => delete s.f.threads.thr_w, 0],
    ["silent", () => {}, 2 * MIN],
    ["lost", (s: ReturnType<typeof setup>) => (s.f.rows = {}), 2 * MIN],
    ["late", (s: ReturnType<typeof setup>) => (s.f.threads.thr_w = { status: "active" }), REPLY_LATE_MS + MIN],
  ] as const)("no reply (%s): the card is the user's again and says why; a reply that comes after all clears it", async (kind, happen, after) => {
    const a = await s.desk.askOnCard(s.card.id, "Is A enough?");
    const kept = s.f.rows.thr_w!;
    happen(s);
    await s.desk.collectAnswers(undefined, Date.now() + after);
    expect(s.store.ask(a.id)!.stuck).toBe(kind);
    expect(s.where()).toEqual(inbox);
    expect(s.view().trouble).toBe(`${a.id}:${kind}`);
    if (kind === "error") expect(s.view().asks[0]!.error).toBe("limit, resets 12:40");
    s.f.threads.thr_w = {};
    s.f.rows.thr_w = kept;
    s.says("Yes.");
    await s.desk.collectAnswers();
    expect(s.store.ask(a.id)).toMatchObject({ status: "answered", answer: "Yes.", stuck: null });
    expect(s.view().trouble).toBeNull();
  });

  it("a chat that works on it, or has it queued, isn't stuck", async () => {
    const a = await s.desk.askOnCard(s.card.id, "Is A enough?");
    s.f.threads.thr_w = { status: "active" };
    await s.desk.collectAnswers(undefined, Date.now() + 5 * MIN);
    s.f.threads.thr_w = {};
    s.f.queue = [s.f.rows.thr_w![0]!.text!];
    s.f.rows = {};
    await s.desk.collectAnswers(undefined, Date.now() + 5 * MIN);
    expect(s.store.ask(a.id)!.stuck).toBeNull();
    expect(s.where()).toEqual(withAgent);
  });

  it("not sent: the card is back; sent again goes out once, under a new message", async () => {
    s.f.send = async () => Promise.reject(new Error("bb refused"));
    await expect(s.desk.askOnCard(s.card.id, "Is A enough?")).rejects.toThrow(/bb refused/);
    const [a] = s.store.asks(s.card.id);
    expect(a!.status).toBe("failed");
    expect(s.where()).toEqual(inbox);
    s.f.send = null;
    await s.desk.askOnCard(s.card.id, a!.text, { again: a!.id });
    await expect(s.desk.askOnCard(s.card.id, a!.text, { again: a!.id })).rejects.toThrow(/isn't sent again/);
    expect(s.f.sent).toHaveLength(1);
    expect(s.view().asks.map((x) => x.text)).toEqual(["Is A enough?"]);
    expect(s.where()).toEqual(withAgent);
  });

  it("not confirmed: looked up in the chat, so it is neither lost nor sent twice", async () => {
    for (const arrived of [true, false]) {
      s = setup();
      s.f.send = async () => Promise.reject(new Unsure("timed out"));
      await expect(s.desk.askOnCard(s.card.id, "Is A enough?")).rejects.toThrow(/didn't confirm/);
      const a = s.store.asks(s.card.id)[0]!;
      expect(a.status).toBe("unsure");
      if (arrived) s.f.rows.thr_w = [{ role: "user", text: `x ${a.id}`, createdAt: Date.now() } as TimelineRow, { role: "assistant", text: "Yes.", createdAt: Date.now() } as TimelineRow];
      await s.desk.collectAnswers(undefined, Date.now() + 2 * MIN);
      expect(s.store.ask(a.id)!.status).toBe(arrived ? "answered" : "failed");
      expect(s.where()).toEqual(inbox);
    }
  });

  it("taken back meanwhile: the words and the reply stand under Answered", async () => {
    const a = await s.desk.askOnCard(s.card.id, "Is A enough?");
    s.store.closeCard(s.card.id, null, "thr_w");
    expect(() => s.store.settle(s.card.id, a.id, "thr_w")).toThrow(/taken back/);
    s.says("Sold out, so I took the card back.");
    await s.desk.collectAnswers();
    const [row] = s.store.answeredCards(undefined, 10).map((x) => answeredView(x, s.store.asks(x.id)));
    expect(row).toMatchObject({ answer: "Is A enough?", reply: "Sold out, so I took the card back.", takenBack: true, chat: "thr_w" });
  });

  it("a later reply is added and brings the card back; not needed while the turn runs", async () => {
    const a = await s.desk.askOnCard(s.card.id, "Is A enough?");
    expect(() => s.store.addReply(s.card.id, a.id, "Yes", "thr_w")).toThrow(/by itself/);
    s.says("A helper is looking.");
    await s.desk.collectAnswers();
    s.store.markSeen(s.card.id);
    s.store.addReply(s.card.id, a.id, "It is.", "thr_w");
    expect(s.store.ask(a.id)!.added).toBe("It is.");
    expect(s.view()).toMatchObject({ answerReady: true });
    expect(s.store.ask(a.id)!.answer).toBe("A helper is looking.\n\nIt is.");
  });

  it("a card in For later stays there with it", async () => {
    s.store.setLater(s.card.id, true, "user");
    await s.desk.askOnCard(s.card.id, "Is A enough?");
    expect(s.where()).toEqual({ inbox: 0, asked: 0, later: 1, count: 0 });
  });

  it("a reply after the card has left is news until seen, whole, and the card stays out of the inbox", async () => {
    const a = await s.desk.askOnCard(s.card.id, "The 14th. Is somebody needed at home?");
    s.store.settle(s.card.id, a.id, "thr_w");
    expect(s.store.newReplies()).toHaveLength(0);
    const long = `Booked. ${"Yes, somebody has to open the door. ".repeat(20)}`.trim();
    s.says(long);
    await s.desk.collectAnswers();
    const [n] = s.store.newReplies().map((x) => answeredView(x, s.store.asks(x.id)));
    expect(n!.said).toEqual([{ you: "The 14th. Is somebody needed at home?", reply: long }]);
    expect(s.where()).toEqual({ inbox: 0, asked: 0, later: 0, count: 0 });
    s.store.markSeen(s.card.id);
    expect(s.store.newReplies()).toHaveLength(0);
    s.store.addReply(s.card.id, a.id, "Between 8 and 12.", "thr_w");
    expect(s.store.newReplies()).toHaveLength(1);
    expect(s.where().inbox).toBe(0);
  });

  it("the agent stops after saying done: that is news too", async () => {
    const a = await s.desk.askOnCard(s.card.id, "Take A.");
    s.store.settle(s.card.id, a.id, "thr_w");
    s.f.threads.thr_w = { status: "error" };
    await s.desk.collectAnswers();
    expect(s.store.newReplies()).toHaveLength(1);
    s.store.markSeen(s.card.id);
    expect(s.store.newReplies()).toHaveLength(0);
    s.f.threads.thr_w = {};
    s.says("Ordered after all.");
    await s.desk.collectAnswers();
    expect(s.store.newReplies()).toHaveLength(1);
  });
});
