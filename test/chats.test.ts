import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { Chats, CHAT_RULES, EVENT_PAGE, sender, type BbEvent, type BbThread } from "../src/chats.js";
import { Store } from "../src/store.js";
/** The fields bb records with a message; the texts are made up. */
const m = (text: string, o: Record<string, unknown> = {}) => sender({ direction: "outbound", senderThreadId: null, senderUserId: "usr_1", target: { kind: "thread-start" }, source: "tell", initiator: "user", input: [{ type: "text", text }], ...o });
describe("the user's own words", () => {
  it("takes what the user typed in a chat, without the voice app's tag", () => expect(m("Can you check the printer again?\n\n[request: ab12cd]")).toEqual({ who: "user", text: "Can you check the printer again?" }));
  it.each([
    ["a call, new form", "[voice app: call] [request: ab12cd] Can you check the printer again?"],
    ["dictated, new form", "[voice app: dictated] [request: ab12cd]\nCan you check the printer again?"],
    ["a call, old form", "Can you check the printer again?\n\n[hands-free] [via link] [request: ab12cd]"],
    ["dictated, old form", "Can you check the printer again?\n\n[via link] [request: ab12cd]"],
    ["a call, oldest form", "[hands-free] Can you check the printer again? [request: ab12cd]"],
  ])("takes what the user said to the voice app, without its marks: %s", (_n, t) => expect(m(t)).toEqual({ who: "user", text: "Can you check the printer again?" }));
  it("other brackets the user wrote stay", () => expect(m("[voice app: call] [request: a1] Put [milk] and [call: later] on it").text).toBe("Put [milk] and [call: later] on it"));
  it("a short reply counts as writing but not as what the chat is about", () => expect(m("Yes")).toEqual({ who: "user", text: null }));
  it("takes the user's answer typed on a card, without Desk's context", () => expect(m("Use the original for both\n\n---\n[Desk] Answer to your card “X” in task “Y”.", { originPluginId: "desk" }).text).toBe("Use the original for both"));
  it.each([
    ["a tap", "Build it\n\n---\n[Desk] Tapped on your card “X”.", { originPluginId: "desk" }],
    ["rows", "A: no\n\n---\n[Desk] Rows marked on your card “X”.", { originPluginId: "desk" }],
    ["a dismissal", "Dismissed\n\n---\n[Desk] Dismissed (Dismiss: the user wants it gone, nothing more asked) on your card “X”.", { originPluginId: "desk" }],
    ["Desk's notice", "[Desk] The due card was answered", { originPluginId: "desk" }],
    ["another agent", "[bb message from thread:thr_a]\n\nplease do this now", { initiator: "agent", senderThreadId: "thr_a" }],
    ["bb", "[bb system]\n\nthread completed", { initiator: "system" }],
    ["a job", "[bb automation due:auto_x]\n\ngo", { originPluginId: "automations" }],
    ["a brief", "You build three changes to Desk", { source: "spawn" }],
  ])("not %s", (_n, t, o) => expect(m(t, o).who).toBe("other"));
  it.each([
    // An agent's `bb thread tell <itself> --send-at …` reaches bb as "user" without a sending chat, like a typed one.
    ["a reminder an agent scheduled for itself", "Reminder (self): look whether the build is through", {}],
    ["a scheduled check", "Scheduled check by yourself: how does the build stand", {}],
    ["a script outside a chat", "[backup job 2026-05-02] done", {}],
    ["another plugin", "[choice] Which day? → Friday", { originPluginId: "assistant-next" }],
    ["no sender recorded", "Something was sent here", { initiator: undefined }],
    ["nothing in it", "", {}],
  ])("can't tell: %s", (_n, t, o) => expect(m(t, o)).toEqual({ who: "unclear", text: null }));
  it("a picture without text is the user's", () => expect(sender({ source: "tell", initiator: "user", input: [{ type: "localImage" }] })).toEqual({ who: "user", text: null }));
});

describe("a chat the user started in Desk", () => {
  it("counts its first message as the user's, also when it was read before Desk knew", async () => {
    const store = new Store(new Database(":memory:"));
    const at = Date.UTC(2026, 11, 24);
    const t = (id: string): BbThread => ({ id, title: id, titleFallback: null, parentThreadId: "chief", originPluginId: "desk", visibility: "visible", status: "idle", createdAt: at, updatedAt: at, archivedAt: null, deletedAt: null, hasPendingInteraction: false, queuedWork: null, background: 0 });
    const first: BbEvent = { seq: 1, type: "client/turn/requested", createdAt: at, data: { source: "spawn", initiator: "user", originPluginId: "desk", senderThreadId: null, input: [{ type: "text", text: "Find me a quiet place to read" }] } };
    const chats = new Chats(store, { list: async (a) => (a ? [] : [t("mine"), t("helper")]), byIds: async () => [], events: async (_id, after) => (after ? [] : [first]) }, () => {}, () => CHAT_RULES, () => at + 20 * 3600_000);
    expect((await chats.old("chief", [])).archive.map((x) => x.id).sort()).toEqual(["helper", "mine"]);
    store.markOwnChat("mine");
    expect((await chats.old("chief", [])).archive.map((x) => x.id)).toEqual(["helper"]);
    expect(chats.list("chief").recent).toMatchObject([{ id: "mine", about: { kind: "you", text: "Find me a quiet place to read" } }]);
  });
});

describe("what the cleanup may archive", () => {
  const NOW = Date.UTC(2026, 11, 22), H = 3600_000;
  const thread = (id: string, o: Partial<BbThread> = {}): BbThread => ({ id, title: id, titleFallback: null, parentThreadId: "chief", originPluginId: null, visibility: "visible", status: "idle", createdAt: NOW - 40 * H, updatedAt: NOW - 30 * H, archivedAt: null, deletedAt: null, hasPendingInteraction: false, queuedWork: "none", background: 0, ...o });
  const msg = (seq: number, text: string, o: Record<string, unknown> = {}): BbEvent => ({ seq, type: "client/turn/requested", createdAt: NOW - 35 * H + seq, data: { source: "tell", initiator: "user", senderThreadId: null, input: [{ type: "text", text }], ...o } });
  const brief = msg(1, "Please build the thing", { source: "spawn" });
  const setup = (events: Record<string, BbEvent[] | Error>) => {
    const store = new Store(new Database(":memory:"));
    const asked: string[] = [];
    const chats = new Chats(store, {
      list: async (archived) => (archived ? [] : Object.keys(events).map((id) => thread(id))),
      byIds: async () => [],
      events: async (id, after) => {
        asked.push(`${id}>${after}`);
        const e = events[id]!;
        if (e instanceof Error) throw e;
        return e.filter((x) => x.seq > after).slice(0, EVENT_PAGE);
      },
    }, () => {}, () => CHAT_RULES, () => NOW);
    return { store, chats, asked };
  };
  const why = async (c: Chats) => {
    const r = await c.old("chief", []);
    return { archive: r.archive.map((x) => x.id), keep: Object.fromEntries(r.keep.map((x) => [x.id, x.why])) };
  };
  it("only a helper whose every message has another sender", async () => {
    const { chats } = setup({ helper: [brief, msg(2, "go on", { initiator: "agent", senderThreadId: "chief" })], own: [brief, msg(2, "Yes")], reminded: [brief, msg(2, "Reminder (self): look again")], broken: new Error("bb is busy") });
    const r = await why(chats);
    expect(r.archive).toEqual(["helper"]);
    expect(r.keep.own).toMatch(/^the user wrote in it/);
    expect(r.keep.reminded).toMatch(/^can't tell who sent 1 of its messages/);
    expect(r.keep.broken).toBe("couldn't be read: bb is busy");
  });
  it("finds the user's one message behind the first page, and keeps a chat bb doesn't give to its end", async () => {
    const many = Array.from({ length: EVENT_PAGE + 20 }, (_, i) => msg(i + 1, "go on", { initiator: "agent", senderThreadId: "chief" }));
    const { store, chats } = setup({ long: [...many, msg(999, "And the colour?")] });
    expect((await why(chats)).keep.long).toMatch(/^the user wrote in it/);
    const stuck = new Chats(store, { list: async (a) => (a ? [] : [thread("stuck")]), byIds: async () => [], events: async () => many.slice(0, EVENT_PAGE) }, () => {}, () => CHAT_RULES, () => NOW);
    expect((await why(stuck)).keep.stuck).toMatch(/^couldn't be read/);
  });
  it("chats bb no longer has don't hold up the reading of the others", async () => {
    const gone = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`gone${i}`, new Error("HTTP 404: Thread not found")]));
    const { chats } = setup({ ...gone, a: [brief, msg(2, "Yes")] });
    await chats.syncList(false);
    await chats.pump();
    expect(chats.row("a")!.wrote_n).toBe(1);
    expect(chats.state()).toMatchObject({ known: 1, failed: 0, unread: 0 });
  });
  it("a message that waited with a send time is unclear once it arrives, the same words typed later are the user's", async () => {
    const tell = (seq: number, texts: string[]) => ({ ...msg(seq, ""), data: { ...msg(seq, "").data, requestId: `r${seq}`, input: texts.map((text) => ({ type: "text", text })) } });
    const all = [brief, tell(2, ["Look at the night chats again please"]), tell(3, ["Look at the night chats again please"]), tell(4, ["Second reminder for the morning", "And I wrote this one myself"])];
    const { store, chats } = setup({ a: all });
    store.db.prepare(`INSERT INTO scheduled_messages (id, chat, hash, seen_at) SELECT 'x', 'b', 'h', 0`).run();
    const at = (all[1] as { createdAt: number }).createdAt;
    chats.noteScheduled([
      { id: "q1", threadId: "a", sendAt: at, texts: ["Look at the night chats again please"] },
      { id: "q2", threadId: "a", sendAt: at, texts: ["Second reminder for the morning"] },
      { id: "q3", threadId: "a", sendAt: null, texts: ["And I wrote this one myself"] },
    ]);
    store.db.prepare(`UPDATE scheduled_messages SET seen_at = 0`).run();
    await chats.syncList(false);
    await chats.pump();
    const want = { wrote_n: 2, unclear_n: 1, wrote_text: "And I wrote this one myself" };
    expect(chats.row("a")).toMatchObject(want);
    // Read again from the start: the same answer. A correction by hand names one message.
    store.db.prepare(`INSERT INTO scheduled_messages (id, chat, hash, seen_at, request) VALUES ('r3', 'a', NULL, 0, 'r3')`).run();
    store.db.prepare("UPDATE chat_index SET reader = 0, dirty = 1").run();
    await chats.pump();
    expect(chats.row("a")).toMatchObject({ ...want, wrote_n: 1, unclear_n: 2 });
  });
  it("reads a chat an older reader read again from its first message", async () => {
    const { store, chats, asked } = setup({ a: [brief, msg(2, "Reminder (self): look again")] });
    await chats.old("chief", []);
    store.db.prepare("UPDATE chat_index SET reader = 1, unclear_n = 0, wrote_n = 5").run();
    asked.length = 0;
    await chats.pump();
    expect(asked).toEqual(["a>0"]);
    expect(chats.row("a")).toMatchObject({ reader: 2, unclear_n: 1, wrote_n: 0 });
  });
  it("the search puts the chat a subject belongs to before finished helpers of its task and job runs", async () => {
    const store = new Store(new Database(":memory:"));
    const chats = new Chats(store, { list: async () => [], byIds: async () => [], events: async () => [] }, () => {}, () => CHAT_RULES, () => NOW);
    const task = store.createTask({ title: "Garden shed: new roof", priority: "soon", responsible: "thr_main" } as never, "cli");
    chats.upsert(thread("thr_main", { title: "Gartenhaus Dach", updatedAt: NOW - 90 * H, createdAt: NOW - 100 * H }));
    chats.upsert(thread("thr_helper", { title: "Reads prices, part 1", archivedAt: NOW, createdAt: NOW - 2 * H }));
    chats.upsert(thread("thr_other", { title: "Looks at every task", createdAt: NOW - H }));
    chats.upsert(thread("thr_run", { title: "Garden shed watch", originPluginId: "automations", createdAt: NOW - H }));
    for (const c of ["thr_main", "thr_helper", "thr_other"]) store.linkChat(c, task.id, "link", "cli");
    expect(chats.search("garden shed", "chief").map((x) => x.id)).toEqual(["thr_main", "thr_other", "thr_helper", "thr_run"]);
  });
  it("lists the jobs' runs of the last week, archived and failed ones too", async () => {
    const { chats } = setup({});
    chats.upsert(thread("thr_ok", { originPluginId: "automations", archivedAt: NOW, createdAt: NOW - H }));
    chats.upsert(thread("thr_bad", { originPluginId: "automations", archivedAt: NOW, status: "error", createdAt: NOW - 2 * H }));
    chats.upsert(thread("thr_old", { originPluginId: "automations", createdAt: NOW - 9 * 24 * H }));
    expect(chats.runs().map((r) => [r.id, r.failed])).toEqual([["thr_ok", 0], ["thr_bad", 1]]);
  });
});
