// "For later": a list beside the inbox. Not an answer; the card stays open and keeps what the user typed.
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { Store } from "../src/store";
import { cardView, taskSummary } from "../src/views";
import { Desk } from "../src/desk";

const make = () => {
  const s = new Store(new Database(":memory:"));
  const t = s.createTask({ title: "T", priority: "now", responsible: "thr_a" }, "thr_a");
  return { s, t };
};

it("a card in For later isn't waiting or counted, stays open, and comes back where it stood", () => {
  const { s, t } = make();
  const a = s.createCard({ task: t.id, title: "a", arrived: "2026-01-01" }, "thr_a");
  const b = s.createCard({ task: t.id, title: "b", arrived: "2026-01-02" }, "thr_a");
  s.setLater(a.id, true, "user", { text: "half a", rows: { x: "yes" } });
  expect(s.inbox().map((c) => c.id)).toEqual([b.id]);
  expect(s.later().map((c) => c.id)).toEqual([a.id]);
  expect(s.counts()).toMatchObject({ cards: 1, later: 1 });
  expect(taskSummary(s, s.mustTask(t.id)).openCards).toBe(1);
  expect(s.cardsOf(t.id)).toHaveLength(2); // open for everyone who asks what is open (bb desk chat old, closing the task)
  const v = cardView(s, s.mustCard(a.id));
  expect(v).toMatchObject({ state: "open", forLater: { byUser: true }, kept: { text: "half a", rows: { x: "yes" } } });
  s.setLater(a.id, true, "user"); // twice: nothing changes, what the user typed stays
  expect(s.mustCard(a.id).kept).toContain("half a");
  s.setLater(a.id, false, "user");
  expect(s.inbox().map((c) => c.id)).toEqual([a.id, b.id]);
  expect(cardView(s, s.mustCard(a.id))).toMatchObject({ forLater: null, kept: { text: "half a" } });
});

it("an agent can put a card there from the start; closing it, its task and answering it work as in the inbox", () => {
  const { s, t } = make();
  const a = s.createCard({ task: t.id, title: "a", later: true }, "thr_a");
  expect(cardView(s, a).forLater).toMatchObject({ byUser: false });
  s.closeCard(a.id, "done", "thr_a");
  expect(s.later()).toEqual([]);
  expect(cardView(s, s.mustCard(a.id)).forLater).toBeNull();
  expect(() => s.setLater(a.id, true, "user")).toThrow(/taken back: done/);
  const b = s.createCard({ task: t.id, title: "b", later: true, options: ["Yes"] }, "thr_a");
  const { attempt } = s.beginAnswer(b.id, "Yes", "option");
  expect(s.later()).toEqual([]);
  expect(() => s.setLater(b.id, false, "user")).toThrow(/being answered/);
  s.failAnswer(b.id, attempt, "no"); // still where it was, with the reason
  expect(s.later()[0]).toMatchObject({ id: b.id, send_error: "no" });
  const again = s.beginAnswer(b.id, "Yes", "option").attempt;
  s.markUnsure(b.id, again, "?");
  expect(s.later()).toHaveLength(1);
  expect(s.counts()).toMatchObject({ cards: 0, later: 1 });
  s.resolveUnsure(b.id, false, "user");
  s.closeTask(t.id, null, "user");
  expect(s.counts()).toMatchObject({ cards: 0, later: 0 });
});

it("a due card put in For later doesn't come a second time; a new date makes a new one in the inbox", () => {
  const { s } = make();
  const sent: string[] = [];
  const desk = new Desk(s, { changed() {}, async send(_t: string, x: string) { sent.push(x); return "sent"; } } as never, "thr_chief");
  const t = s.createTask({ title: "Tyres", priority: "now", owner: "you", due: "2026-12-20" }, "user");
  const now = Date.parse("2026-12-20T12:00:00");
  const [id] = desk.dates(now);
  s.setLater(id!, true, "user");
  expect(desk.dates(now + 86_400_000)).toEqual([]);
  expect(s.later().map((c) => c.id)).toEqual([id]);
  s.updateTask(t.id, { due: "2026-12-22" }, "user");
  expect(s.later()).toEqual([]);
  expect(desk.dates(now + 3 * 86_400_000)).toHaveLength(1);
  expect(s.inbox()).toHaveLength(1);
  expect(sent).toEqual([]);
});
