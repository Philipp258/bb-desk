// The user's answers on cases (Improve > Cases) and the two kinds of lines on a card.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { caseParts, Improve } from "../src/improve";
import { Store } from "../src/store";

const OLD = "The user says: \"x\"\n\nSecond paragraph. What do you do?\n\nThe fact that decides it: The user said so.\nWhere it went wrong: It guessed.\nThe other choice there: Ask them.\nFrom 30 Oct 2026.";
let store: Store, im: Improve, sent: [string, string][];
const send = async (to: string, t: string) => (sent.push([to, t]), to);
beforeEach(() => {
  store = new Store(new Database(":memory:"));
  im = new Improve(store);
  im.setSetting("chat", "thr_improve");
  sent = [];
});
const add = (o = {}) => im.addCase({ mark: "-", title: "T", situation: OLD, expected: "E", ...o }, "thr_a");

describe("a case's parts", () => {
  it("splits the labelled lines and leaves the stored text alone", () => {
    const c = add();
    expect(caseParts(c)).toEqual({ situation: 'The user says: "x"\n\nSecond paragraph. What do you do?', fact: "The user said so.", happened: "It guessed.", other: "Ask them.", moment: "30 Oct 2026" });
    expect(im.mustCase(c.id).situation).toBe(OLD);
  });
  it("a + case has no other choice: it stays empty", () => {
    expect(caseParts(add({ mark: "+", situation: "S\n\nThe fact that decides it: F\nWhat went right: R\nFrom 1 Dec 2026." })).other).toBeNull();
  });
  it("shows everything unsplit when a line can't be placed", () => {
    const s = `${OLD}\nSomething else.`;
    expect(caseParts(add({ situation: s })).situation).toBe(s);
  });
});

describe("the user's verdict", () => {
  it("right is stored without a message; undo opens it again", async () => {
    const c = add();
    expect((await im.judge(c.id, "right", null, null, send)).confirmed).toBe(1);
    expect((await im.judge(c.id, null, null, "right", send)).verdict).toBeNull();
    expect(im.caseList()[0]).toMatchObject({ verdict: "none", confirmed: 0 });
    expect(sent).toEqual([]);
  });
  it("not right goes to the improvement chat with the user's words, and so does its undo", async () => {
    const c = add();
    await im.judge(c.id, "not right", "should ask", null, send);
    expect(im.caseList()[0]).toMatchObject({ verdict: "not right", verdict_words: "should ask", confirmed: 0 });
    await im.judge(c.id, null, null, "not right", send);
    expect(sent.map((s) => s[0])).toEqual(["thr_improve", "thr_improve"]);
    expect(sent[0]![1]).toContain("Not right: should ask\n\n---\n[Desk]");
    expect(sent[1]![1]).toContain("took back");
  });
  it("talk, then right: the waiting chat is told", async () => {
    const c = add();
    await im.judge(c.id, "talk", "hm", null, send);
    expect((await im.judge(c.id, "right", null, "talk", send)).verdict).toBe("right");
    expect(sent).toHaveLength(2);
  });
  it("nothing is stored when the chat can't be told or the page is old", async () => {
    const c = add();
    await expect(im.judge(c.id, "talk", "hm", null, async () => { throw new Error("gone"); })).rejects.toThrow("gone");
    expect(im.mustCase(c.id).verdict).toBeNull();
    await im.judge(c.id, "right", null, null, send);
    await expect(im.judge(c.id, "not right", null, null, send)).rejects.toThrow("changed in the meantime");
  });
  it("a new draft replaces a case that isn't right, once, and never an approved one", async () => {
    const c = add();
    await im.judge(c.id, "not right", null, null, send);
    const n = add({ replaces: c.id });
    expect(im.view().cases.find((x) => x.id === c.id)!.replacedBy).toBe(n.id);
    expect(() => add({ replaces: c.id })).toThrow("already replaced");
    await im.judge(n.id, "right", null, null, send);
    expect(() => add({ replaces: n.id })).toThrow("approved");
  });
  it("an agent can't take back the user's not right", async () => {
    const c = add();
    await im.judge(c.id, "not right", null, null, send);
    expect(() => im.confirmCase(c.id, false, "thr_a")).toThrow("that stays");
  });
});

it("facts and rows to decide are kept apart on a card", () => {
  const t = store.createTask({ title: "t", priority: "soon" }, "user");
  const c = store.createCard({ task: t.id, title: "c", facts: ["With yes|it runs"], items: ["Find 1|20 €"] }, "thr_a");
  expect(c.facts).toEqual([{ label: "With yes", detail: "it runs" }]);
  expect(c.items).toEqual([{ label: "Find 1", detail: "20 €" }]);
  expect(store.createCard({ task: t.id, title: "d" }, "thr_a").facts).toEqual([]);
});
