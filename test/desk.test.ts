// The invariants in CHECKS.md that code can check without bb: routing, hand-over, answering once, dates, jobs, import.
import { readApart } from "../src/apart";
import { readdirSync, readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Automation, type AutomationRun, type Bb, Desk, linkForNewChat, type ThreadInfo, Unsure } from "../src/desk";
import { requestState } from "../src/once";
import { importPlan, runImport } from "../src/import";
import { MAX_FACE_BYTES, Store } from "../src/store";
import { cardView } from "../src/views";
import { stampOf } from "../src/screen";
import { KIT_CSS, KIT_SCRIPT } from "../ui/card/kit";
import { NO_FOCUS_SCRIPT, SCREEN_SCRIPT } from "../ui/card/screen";

const CHIEF = "thr_chief";
type Fake = Bb & { threads: Map<string, Partial<ThreadInfo>>; sent: { to: string; text: string }[]; failLookup: boolean; autos: Automation[]; runList: Record<string, AutomationRun[]> };

function setup() {
  const store = new Store(new Database(":memory:"));
  const fake: Fake = {
    threads: new Map([[CHIEF, {}]]),
    sent: [],
    failLookup: false,
    autos: [],
    runList: {},
    async thread(id) {
      if (fake.failLookup) throw new Error("bb is starting");
      const t = fake.threads.get(id);
      return t ? ({ id, title: id, status: "idle", parentThreadId: null, projectId: "p", environmentId: null, archivedAt: null, ...t } as ThreadInfo) : null;
    },
    async send(to, text) {
      fake.sent.push({ to, text });
      return "sent";
    },
    async spawn() {
      return "thr_child";
    },
    async timeline() {
      return { rows: [], older: null };
    },
    async queued() {
      return [];
    },
    async lastError() {
      return null;
    },
    async automations() {
      return fake.autos;
    },
    async runs(_p, id) {
      return fake.runList[id] ?? [];
    },
    changed() {},
  };
  const desk = new Desk(store, fake, () => ({ chief: CHIEF, childModel: "m", childReasoning: "medium", childPermission: "full", childTier: "default", childProvider: "claude-code", apart: [] }) as never);
  return { store, fake, desk };
}

describe("cards and tasks", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => (s = setup()));

  it("orders the inbox by priority, then due, then arrived", () => {
    const later = s.store.createTask({ title: "L", priority: "later" }, "t");
    const now = s.store.createTask({ title: "N", priority: "now" }, "t");
    s.store.createCard({ task: later.id, title: "later, old", arrived: "2026-12-01" }, "t");
    s.store.createCard({ task: now.id, title: "now, new" }, "t");
    s.store.createCard({ task: now.id, title: "now, old", arrived: "2026-12-10 08:00" }, "t");
    expect(s.store.inbox().map((c) => c.title)).toEqual(["now, old", "now, new", "later, old"]);
  });

  it("refuses an arrived time in the future and too many buttons", () => {
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    expect(() => s.store.createCard({ task: t.id, title: "x", arrived: "2099-01-01" }, "t")).toThrow(/future/);
    expect(() => s.store.createCard({ task: t.id, title: "x", options: Array.from({ length: 9 }, (_, i) => `o${i}`) }, "t")).toThrow();
  });

  it("keeps a card's context, and none for an older-style card", () => {
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    expect(s.store.createCard({ task: t.id, title: "x", context: "  Your bike search: why this is here.  " }, "t").context).toBe("Your bike search: why this is here.");
    expect(s.store.createCard({ task: t.id, title: "y" }, "t").context).toBeNull();
    expect(() => s.store.createCard({ task: t.id, title: "z", context: "a".repeat(401) }, "t")).toThrow();
  });

  it("keeps the exact text per button", () => {
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "x", options: ["Send: yes", "No"], drafts: ["Send: yes|Hallo, ja."] }, "t");
    expect(c.drafts).toEqual([{ option: "Send: yes", text: "Hallo, ja." }]);
  });

  it("keeps a card's own face, and refuses one too large or with a NUL", () => {
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    const face = '<div class="k-product"><div class="k-photo"><img src="https://example.org/a.jpg" alt=""></div></div>';
    const c = s.store.createCard({ task: t.id, title: "x", html: face }, "t");
    expect(cardView(s.store, s.store.card(c.id)!).html).toBe(face);
    const plain = s.store.createCard({ task: t.id, title: "y" }, "t");
    expect(cardView(s.store, s.store.card(plain.id)!).html).toBeNull();
    expect(() => s.store.createCard({ task: t.id, title: "z", html: "x".repeat(MAX_FACE_BYTES + 1) }, "t")).toThrow(/address/);
    expect(() => s.store.createCard({ task: t.id, title: "z", html: "a\u0000b" }, "t")).toThrow();
  });

  it("ships scripts that parse", () => {
    for (const script of [KIT_SCRIPT, SCREEN_SCRIPT, NO_FOCUS_SCRIPT]) expect(() => new Function(script)).not.toThrow();
    expect(KIT_CSS).toContain(".k-photo{");
  });
});

describe("where answers go", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => (s = setup()));

  it("goes to the chief when the card's chat is archived", async () => {
    s.fake.threads.set("thr_watch", { archivedAt: 1 });
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "find", options: ["Yes"], responsible: "thr_watch" }, "t");
    await s.desk.answer(c.id, { kind: "option", option: "Yes" });
    expect(s.fake.sent.map((m) => m.to)).toEqual([CHIEF]);
    expect(s.store.card(c.id)!.state).toBe("answered");
  });

  it("says when the answer is to the drawing before the last change", async () => {
    const t = s.store.createTask({ title: "T", priority: "soon", responsible: CHIEF }, "t");
    const card = () => s.store.createCard({ task: t.id, title: "x", options: ["Yes"], screen: "<p>old</p>" }, "t");
    const [same, changed, plain] = [card(), card(), card()];
    for (const c of [changed, plain]) s.store.setCard(c.id, { screen: "<p>new</p>" }, "t");
    await s.desk.answer(same.id, { kind: "option", option: "Yes" }, { drawing: stampOf("<p>old</p>") });
    await s.desk.answer(changed.id, { kind: "option", option: "Yes" }, { drawing: stampOf("<p>old</p>") });
    await s.desk.answer(plain.id, { kind: "option", option: "Yes" });
    expect(s.fake.sent.map((m) => m.text.includes("before your last change"))).toEqual([false, true, false]);
  });

  it("hands a task to the chief when its chat is archived later", async () => {
    s.fake.threads.set("thr_b", {});
    const t = s.store.createTask({ title: "T", priority: "soon", responsible: "thr_b" }, "t");
    s.fake.threads.set("thr_b", { archivedAt: 1 });
    await s.desk.chatGone("thr_b", "archived");
    expect(s.store.task(t.id)!.responsible).toBe(CHIEF);
  });

  it("a failed lookup is not 'gone': the answer fails visibly and the card stays open", async () => {
    s.fake.threads.set("thr_b", {});
    const t = s.store.createTask({ title: "T", priority: "soon", responsible: "thr_b" }, "t");
    const c = s.store.createCard({ task: t.id, title: "x", options: ["Yes"] }, "t");
    s.fake.failLookup = true;
    await expect(s.desk.answer(c.id, { kind: "option", option: "Yes" })).rejects.toThrow();
    expect(s.fake.sent).toEqual([]);
    expect(s.store.card(c.id)!.state).toBe("open");
    expect(s.store.problems().length).toBeGreaterThan(0);
  });

  it("bb doesn't confirm: the card is unsure (not reopened); a late return never overwrites; the user settles it", async () => {
    const { Unsure } = await import("../src/desk");
    const s = setup();
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "x", options: ["Yes", "No"] }, "t");
    s.fake.send = async () => {
      throw new Unsure("no answer from bb within 30 s");
    };
    await expect(s.desk.answer(c.id, { kind: "option", option: "Yes" })).rejects.toThrow(/may have arrived/);
    const u = s.store.card(c.id)!;
    expect(u.state).toBe("sending");
    expect(u.unsure_at).not.toBeNull();
    await expect(s.desk.answer(c.id, { kind: "option", option: "No" })).rejects.toThrow(/may have arrived/);
    expect(s.store.finishAnswer(c.id, "try_other", "No", "option", null, "sent", "user")).toBeNull();
    expect(s.store.resolveUnsure(c.id, true, "user").answer).toBe("Yes");
  });

  it("a failed message to the chat after Done never reopens the card; it is retried", async () => {
    const s = setup();
    s.fake.threads.set("thr_r", {});
    const t = s.store.createTask({ title: "Pay", priority: "soon", owner: "you", due: "2026-12-20", responsible: "thr_r" }, "t");
    s.desk.dates(new Date("2026-12-20T12:00:00").getTime());
    const [card] = s.store.inbox();
    s.fake.failLookup = true;
    await s.desk.answer(card!.id, { kind: "option", option: "Done" });
    expect(s.store.card(card!.id)!.state).toBe("answered");
    expect(s.store.task(t.id)!.state).toBe("done");
    expect(s.store.problems().some((p) => p.key === `notify:${card!.id}`)).toBe(true);
    s.fake.failLookup = false;
    await s.desk.deliverNotifies();
    expect(s.fake.sent.some((m) => m.to === "thr_r")).toBe(true);
    expect(s.store.problems().some((p) => p.key === `notify:${card!.id}`)).toBe(false);
  });

  it("a question whose send never finished is recovered after 2 minutes, with a problem", () => {
    let now = 1_000_000;
    const store = new Store(new Database(":memory:"), undefined, () => now);
    const t = store.createTask({ title: "T", priority: "soon" }, "t");
    const c = store.createCard({ task: t.id, title: "x" }, "t");
    const a = store.beginAsk(c.id, "where?");
    expect(store.recoverAsks(120_000)).toEqual([]);
    now += 121_000;
    expect(store.recoverAsks(120_000)).toEqual([a.id]);
    expect(store.ask(a.id)!.status).toBe("failed");
    expect(store.problems().some((p) => p.key === `ask:${c.id}`)).toBe(true);
    expect(() => store.beginAsk(c.id, "again?")).not.toThrow();
  });

  it("answers a card once", async () => {
    const t = s.store.createTask({ title: "T", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "x", options: ["Yes", "No"] }, "t");
    const both = await Promise.allSettled([s.desk.answer(c.id, { kind: "option", option: "Yes" }), s.desk.answer(c.id, { kind: "option", option: "No" })]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(s.fake.sent).toHaveLength(1);
  });
});

describe("plain facts by code", () => {
  it("a due task of the user's and a comes-back date become one card each, once", () => {
    const s = setup();
    s.store.createTask({ title: "Pay", priority: "soon", owner: "you", due: "2026-12-20" }, "t");
    s.store.createTask({ title: "Tyres", priority: "later", backOn: "2026-12-20" }, "t");
    const at = new Date("2026-12-20T12:00:00").getTime();
    s.desk.dates(at);
    s.desk.dates(at + 60_000);
    expect(s.store.inbox().map((c) => c.title).sort()).toEqual(["Back on your list: Tyres", "Pay: due today"]);
  });

  it("the same due date set again makes no new card; a new date closes the old card", () => {
    const s = setup();
    const t = s.store.createTask({ title: "Pay", priority: "soon", owner: "you", due: "2026-12-20" }, "t");
    const at = new Date("2026-12-20T12:00:00").getTime();
    s.desk.dates(at);
    s.store.updateTask(t.id, { due: "2026-12-20" }, "t");
    s.desk.dates(at + 60_000);
    expect(s.store.inbox()).toHaveLength(1);
    s.store.updateTask(t.id, { due: "2026-12-22" }, "t");
    expect(s.store.inbox()).toHaveLength(0);
  });

  it("a due date or comes-back day moved away and back to the carded day makes a card again", () => {
    const s = setup();
    const d = s.store.createTask({ title: "Pay", priority: "soon", owner: "you", due: "2026-12-20" }, "t");
    const b = s.store.createTask({ title: "Tyres", priority: "later", backOn: "2026-12-20" }, "t");
    const at = new Date("2026-12-20T12:00:00").getTime();
    s.desk.dates(at);
    expect(s.store.inbox()).toHaveLength(2);
    s.store.updateTask(d.id, { due: "2026-12-27" }, "t");
    s.store.updateTask(b.id, { backOn: "2026-12-27" }, "t");
    s.desk.dates(at + 60_000);
    expect(s.store.inbox()).toHaveLength(0);
    s.store.updateTask(d.id, { due: "2026-12-20" }, "t");
    s.store.updateTask(b.id, { backOn: "2026-12-20" }, "t");
    s.desk.dates(at + 120_000);
    expect(s.store.inbox().map((c) => c.title).sort()).toEqual(["Back on your list: Tyres", "Pay: due today"]);
    s.desk.dates(at + 180_000);
    expect(s.store.inbox()).toHaveLength(2);
  });

  it("a task with a very long title still gets its card (title cut), and a bad one doesn't stop the rest", () => {
    const s = setup();
    s.store.createTask({ title: "x".repeat(200), priority: "soon", owner: "you", due: "2026-12-20" }, "t");
    s.store.createTask({ title: "Short", priority: "soon", owner: "you", due: "2026-12-20" }, "t");
    s.desk.dates(new Date("2026-12-20T12:00:00").getTime());
    const titles = s.store.inbox().map((c) => c.title);
    expect(titles).toHaveLength(2);
    expect(titles.every((t) => t.length <= 200)).toBe(true);
  });

  it("job runs before the first look are not carded; a later failure is, once", async () => {
    const s = setup();
    const a = { id: "auto_1", projectId: "p", name: "Bike watch (3x a day)", enabled: true, trigger: { triggerType: "schedule" }, nextRunAt: null, lastRunAt: null, lastRunStatus: "failed", lastRunThreadId: null, lastError: "x" } as Automation;
    s.fake.autos = [a];
    s.fake.runList.auto_1 = [{ id: "r1", automationId: "auto_1", threadId: null, status: "failed", error: "old", startedAt: 1, finishedAt: 2 }];
    await s.desk.jobs();
    expect(s.store.inbox()).toHaveLength(0);
    s.fake.runList.auto_1.push({ id: "r2", automationId: "auto_1", threadId: null, status: "failed", error: "exit 3", startedAt: 3, finishedAt: 4 });
    a.lastRunAt = 4;
    await s.desk.jobs();
    await s.desk.jobs();
    expect(s.store.inbox().map((c) => c.title)).toEqual(["Job failed: Bike watch"]);
  });
});

describe("jobs", () => {
  it("a job on a closed task: its failure goes to the open parent, and other jobs go on", async () => {
    const s = setup();
    const parent = s.store.createTask({ title: "Bike", priority: "soon" }, "t");
    const child = s.store.createTask({ title: "Watch", priority: "soon", parent: parent.id }, "t");
    s.store.linkJob("auto_1", child.id, "t");
    s.store.closeTask(child.id, null, "t");
    const mk = (id: string, name: string) => ({ id, projectId: "p", name, enabled: true, trigger: { triggerType: "schedule" }, nextRunAt: null, lastRunAt: 1, lastRunStatus: "failed", lastRunThreadId: null, lastError: "x" }) as Automation;
    s.fake.autos = [mk("auto_1", "Watch A"), mk("auto_2", "Watch B")];
    s.fake.runList = { auto_1: [{ id: "r0", automationId: "auto_1", threadId: null, status: "succeeded", error: null, startedAt: 0, finishedAt: 0 }], auto_2: [] };
    await s.desk.jobs(); // first look
    s.fake.runList.auto_1.push({ id: "r1", automationId: "auto_1", threadId: null, status: "failed", error: "e", startedAt: 1, finishedAt: 2 });
    s.fake.runList.auto_2.push({ id: "r2", automationId: "auto_2", threadId: null, status: "failed", error: "e", startedAt: 1, finishedAt: 2 });
    for (const x of s.fake.autos) x.lastRunAt = 2;
    await s.desk.jobs();
    const cards = s.store.inbox();
    expect(cards.map((c) => c.title).sort()).toEqual(["Job failed: Watch A", "Job failed: Watch B"]);
    expect(cards.find((c) => c.title.endsWith("A"))!.task_id).toBe(parent.id);
  });
});

describe("task start", () => {
  it("too deep for bb: starts the chat at top level, linked, with a note", async () => {
    const s = setup();
    s.fake.threads.set("thr_deep", {});
    const parents: (string | null)[] = [];
    s.fake.spawn = async (a) => {
      parents.push(a.parentThreadId);
      if (a.parentThreadId) throw new Error("HTTP 400: Parent thread is invalid");
      return "thr_top";
    };
    const r = await s.desk.startTask({ by: "thr_deep", task: { title: "T", priority: "soon" }, prompt: "go" });
    expect(parents).toEqual(["thr_deep", null]);
    expect(r.note).toMatch(/top level/);
    expect(s.store.task(r.task.id)!.responsible).toBe("thr_top");
  });

  it("any other failure makes nothing", async () => {
    const s = setup();
    s.fake.threads.set("thr_a", {});
    s.fake.spawn = async () => {
      throw new Error("HTTP 400: Unknown provider");
    };
    await expect(s.desk.startTask({ by: "thr_a", task: { title: "T", priority: "soon" }, prompt: "go" })).rejects.toThrow(/Nothing was made/);
    expect(s.store.tasks()).toHaveLength(0);
  });
});

describe("a chat the user starts", () => {
  it("is a child of the chief, with the user's words as the first message, and no task", async () => {
    const s = setup();
    s.fake.threads.set(CHIEF, { projectId: "proj_personal", environmentId: "env_home" });
    let got: Parameters<Bb["spawn"]>[0] | undefined;
    s.fake.spawn = async (a) => {
      got = a;
      return "thr_new";
    };
    const r = await s.desk.startChat({ title: "Garden", prompt: "  Water the beds.  " });
    expect(r).toEqual({ thread: "thr_new", title: "Garden" });
    expect(got).toMatchObject({ projectId: "proj_personal", environmentId: "env_home", parentThreadId: CHIEF, title: "Garden", prompt: "Water the beds.", model: "m", reasoningLevel: "medium", permissionMode: "full", serviceTier: "default", providerId: "claude-code", skipInherit: true });
    expect(got!.taskId).toBeUndefined();
  });

  it("runs on what the user picked; a mode that provider doesn't know is left to bb", async () => {
    const s = setup();
    s.fake.threads.set(CHIEF, { projectId: "proj_personal", environmentId: "env_home" });
    let got: Parameters<Bb["spawn"]>[0] | undefined;
    s.fake.spawn = async (a) => ((got = a), "thr_new");
    Object.assign(s.fake, { modes: async (p: string) => (p === "small" ? ["accept-edits"] : ["accept-edits", "full"]) });
    await s.desk.startChat({ prompt: "hi", pick: { providerId: "other", model: "x-1", reasoningLevel: "high" } });
    expect(got).toMatchObject({ providerId: "other", model: "x-1", reasoningLevel: "high", serviceTier: "", permissionMode: "full", environmentId: "env_home", parentThreadId: CHIEF, apart: false });
    await s.desk.startChat({ prompt: "hi", pick: { providerId: "small", model: "s", reasoningLevel: "low" } });
    expect(got!.permissionMode).toBe("");
  });

  it("a provider set apart never gets the chief's folder, also for a task's chat; without a folder of its own nothing starts", async () => {
    const s = setup();
    s.fake.threads.set(CHIEF, { projectId: "proj_x", environmentId: "env_home" });
    const got: Parameters<Bb["spawn"]>[0][] = [];
    const dropped: string[] = [];
    s.fake.spawn = async (a) => (got.push(a), "thr_new");
    Object.assign(s.fake, { modes: async () => ["accept-edits", "full"], ownFolder: async () => "env_own", dropFolder: async (id: string) => void dropped.push(id) });
    const desk = new Desk(s.store, s.fake as unknown as Bb, () => ({ chief: CHIEF, childModel: "m", childReasoning: "medium", childPermission: "full", childTier: "default", childProvider: "claude-code", apart: readApart("free | accept-edits | good/model") }));
    const pick = { providerId: "free", model: "f", reasoningLevel: "low" };
    await desk.startChat({ prompt: "hi", pick });
    await desk.startTask({ by: CHIEF, task: { title: "T", priority: "soon" }, prompt: "go", provider: "free", model: "f" });
    for (const g of got) expect(g).toMatchObject({ environmentId: "env_own", projectId: "proj_personal", permissionMode: "accept-edits", parentThreadId: CHIEF, apart: true });
    expect(got).toHaveLength(2);
    // A model named as trusted starts like all others; one that only looks like it doesn't.
    await desk.startChat({ prompt: "hi", pick: { ...pick, model: "good/model" } });
    expect(got.pop()).toMatchObject({ environmentId: "env_home", permissionMode: "full", apart: false });
    await desk.startChat({ prompt: "hi", pick: { ...pick, model: "good/model-2" } });
    expect(got.pop()).toMatchObject({ environmentId: "env_own", apart: true });
    s.fake.spawn = async () => Promise.reject(new Error("No such model"));
    await expect(desk.startChat({ prompt: "hi", pick })).rejects.toThrow(/No such model/);
    expect(dropped).toEqual(["env_own"]);
    s.fake.spawn = async (a) => (got.push(a), "thr_new");
    Object.assign(s.fake, { ownFolder: async () => Promise.reject(new Error("disk full")) });
    await expect(desk.startChat({ prompt: "hi", pick })).rejects.toThrow(/disk full/);
    expect(got).toHaveLength(2);
  });

  it("uses the first line as the name when the user gives none, and cuts a long one", async () => {
    const s = setup();
    let title = "";
    s.fake.spawn = async (a) => {
      title = a.title;
      return "thr_new";
    };
    await s.desk.startChat({ prompt: "Line one\nmore" });
    expect(title).toBe("Line one");
    await s.desk.startChat({ title: "x".repeat(250), prompt: "hi" });
    expect(title).toHaveLength(200);
  });

  it("starts nothing when the chief's chat is gone or archived, or the message is empty", async () => {
    const s = setup();
    let n = 0;
    s.fake.spawn = async () => {
      n++;
      return "thr_new";
    };
    await expect(s.desk.startChat({ prompt: "   " })).rejects.toThrow(/first message/);
    s.fake.threads.delete(CHIEF);
    await expect(s.desk.startChat({ prompt: "hi" })).rejects.toThrow(/chief/);
    s.fake.threads.set(CHIEF, { archivedAt: 1 });
    await expect(s.desk.startChat({ prompt: "hi" })).rejects.toThrow(/chief/);
    expect(n).toBe(0);
  });

  it("stands on its own in bb's personal project while no chief is set", async () => {
    const s = setup();
    const desk = new Desk(s.store, s.fake as unknown as Bb, () => ({ chief: "", childModel: "", childReasoning: "", childPermission: "", childTier: "", childProvider: "", apart: [] }));
    let got: Parameters<Bb["spawn"]>[0] | undefined;
    s.fake.spawn = async (a) => {
      got = a;
      return "thr_new";
    };
    await desk.startChat({ prompt: "hi" });
    expect(got).toMatchObject({ projectId: "proj_personal", environmentId: null, parentThreadId: null, prompt: "hi", skipInherit: true });
    expect(s.store.chatTask("thr_new")).toBeUndefined();
  });

  it("takes no task from the chief, nor do chats started from it, whatever comes first", async () => {
    const s = setup();
    const t = s.store.createTask({ title: "the chief's", priority: "now" }, "a");
    s.store.linkChat(CHIEF, t.id, "link", "a");
    s.fake.threads.set("thr_new", { parentThreadId: CHIEF });
    s.fake.threads.set("thr_kid", { parentThreadId: "thr_new" });
    s.fake.spawn = async () => {
      await s.desk.inherit("thr_new", CHIEF); // bb's event came first, and its note on the chat couldn't be read
      return "thr_new";
    };
    await s.desk.startChat({ prompt: "hi" });
    expect(s.store.chatTask("thr_new")).toBeUndefined();
    await s.desk.inherit("thr_new", CHIEF);
    await s.desk.inherit("thr_kid", "thr_new");
    expect(s.store.chatTask("thr_new")).toBeUndefined();
    expect(s.store.chatTask("thr_kid")).toBeUndefined();
  });

  it("says not sure when bb gave no clear answer, and the reason when it refused", async () => {
    const s = setup();
    s.fake.spawn = async () => Promise.reject(new Error("socket hang up"));
    await expect(s.desk.startChat({ prompt: "hi" })).rejects.toThrow(/^Not sure whether the chat was started \(socket hang up\)/);
    s.fake.spawn = async () => Promise.reject(new Error("No such model"));
    await expect(s.desk.startChat({ prompt: "hi" })).rejects.toThrow(/^No such model$/);
  });

  it("a chat the user started is not given the parent's task; a task's chat still is", () => {
    expect(linkForNewChat({ skipInherit: true, task: "task_x" })).toBe("skip");
    expect(linkForNewChat({ task: "task_x" })).toEqual({ task: "task_x" });
    expect(linkForNewChat({})).toBe("inherit");
    expect(linkForNewChat(null)).toBe("inherit");
  });
});

describe("duplicates", () => {
  it("finds an open task by title and topic, any case", () => {
    const s = setup();
    const t = s.store.createTask({ title: "Renew passport", priority: "soon", topic: "Admin" }, "t");
    expect(s.store.openTaskNamed("renew passport ", "Admin")?.id).toBe(t.id);
    expect(s.store.openTaskNamed("Renew passport", null)).toBeUndefined();
    s.store.closeTask(t.id, null, "t");
    expect(s.store.openTaskNamed("Renew passport", "Admin")).toBeUndefined();
  });
});

describe("import", () => {
  it("is all-or-nothing", async () => {
    const s = setup();
    const bad = { tasks: [{ title: "ok", priority: "soon" }, { title: "bad", priority: "whenever" }] };
    await expect(importPlan(bad, "x.json").then((p) => runImport(s.store, p, "import"))).rejects.toThrow();
    expect(s.store.tasks()).toHaveLength(0);
  });

  it("takes children before their parents at any depth, and still finds a real loop", async () => {
    const s = setup();
    const deep = await importPlan({ tasks: [{ ref: "d", title: "D", priority: "soon", parent: "c" }, { ref: "c", title: "C", priority: "soon", parent: "b" }, { ref: "b", title: "B", priority: "soon", parent: "a" }, { ref: "a", title: "A", priority: "soon" }] }, "x.json");
    runImport(s.store, deep, "import");
    expect(s.store.tasks()).toHaveLength(4);
    const loop = await importPlan({ tasks: [{ ref: "x", title: "X", priority: "soon", parent: "y" }, { ref: "y", title: "Y", priority: "soon", parent: "x" }] }, "y.json");
    expect(() => runImport(setup().store, loop, "import")).toThrow(/loop/);
  });

  it("keeps ref and arrived on cards; --check writes nothing", async () => {
    const s = setup();
    const plan = await importPlan({ tasks: [{ title: "T", priority: "soon", cards: [{ title: "c", ref: "finds:1", arrived: "2026-12-18 09:31" }] }] }, "x.json");
    runImport(s.store, plan, "import", true);
    expect(s.store.tasks()).toHaveLength(0);
    runImport(s.store, plan, "import");
    const [c] = s.store.byRef("finds:1");
    expect(c!.arrived_at).toBe(new Date("2026-12-18T09:31:00").getTime());
  });
});

describe("the user's taps, once each", () => {
  it("a retry with the same request id never sends twice; nothing-sent failures free the id; unsure ones are kept", async () => {
    const { once, requestState } = await import("../src/once.js");
    const { Invalid } = await import("../src/store.js");
    const s = setup();
    let sent = 0;
    const send = async () => ++sent;
    const keep = (e: unknown) => !(e instanceof Invalid);
    expect(requestState(s.store, "req_aaaaaaaa")).toEqual({ state: "unknown" });
    expect(await once(s.store, "req_aaaaaaaa", "cardAsk", "card_x", send, keep)).toBe(1);
    expect(await once(s.store, "req_aaaaaaaa", "cardAsk", "card_x", send, keep)).toBe(1);
    expect(sent).toBe(1);
    expect(requestState(s.store, "req_aaaaaaaa")).toMatchObject({ state: "done", result: 1 });
    await expect(once(s.store, "req_aaaaaaaa", "cardAnswer", "card_x", send, keep)).rejects.toThrow(/already used/);
    // Refused before anything went out: the same id may run again.
    await expect(once(s.store, "req_bbbbbbbb", "cardAsk", "card_x", async () => { throw new Invalid("too long"); }, keep)).rejects.toThrow("too long");
    expect(requestState(s.store, "req_bbbbbbbb")).toEqual({ state: "unknown" });
    // bb didn't confirm: kept, and a retry gets the same failure without sending.
    await expect(once(s.store, "req_cccccccc", "cardAsk", "card_x", async () => { throw new Error("bb didn't confirm"); }, keep)).rejects.toThrow("bb didn't confirm");
    await expect(once(s.store, "req_cccccccc", "cardAsk", "card_x", send, keep)).rejects.toThrow("bb didn't confirm");
    expect(sent).toBe(1);
    // Still running: refused, not sent again.
    let release!: () => void;
    const slow = once(s.store, "req_dddddddd", "cardAsk", "card_x", () => new Promise<number>((r) => (release = () => r(9))), keep);
    await expect(once(s.store, "req_dddddddd", "cardAsk", "card_x", send, keep)).rejects.toThrow(/still being sent/);
    expect(requestState(s.store, "req_dddddddd").state).toBe("running");
    expect(requestState(s.store, "req_dddddddd", Date.now() + 3 * 60_000).state).toBe("cut-off");
    release();
    expect(await slow).toBe(9);
    expect(sent).toBe(1);
  });
});

describe("answers to questions on cards", () => {
  it("finds the reply when the question is 15 pages back in a busy chat", async () => {
    const s = setup();
    s.fake.threads.set("thr_w", {});
    const t = s.store.createTask({ title: "Router", priority: "soon", responsible: "thr_w" }, "t");
    const c = s.store.createCard({ task: t.id, title: "Which router?" }, "t");
    const ask = await s.desk.askOnCard(c.id, "Is the cheaper one enough?");
    const sentText = s.fake.sent.at(-1)!.text;
    // 20 pages of 10 rows; the question and its reply sit on page 15 (counted from the newest).
    const pages: { role: string; text: string; createdAt: number }[][] = [];
    for (let p = 0; p < 20; p++) pages.push(Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `chatter ${p}.${i}`, createdAt: ask.at + 1000 + (20 - p) * 100 + i })));
    pages[14] = [{ role: "user", text: sentText, createdAt: ask.at + 10 }, { role: "assistant", text: "Yes, the cheaper one is enough.", createdAt: ask.at + 20 }, ...pages[14]!.slice(2)];
    let reads = 0;
    s.fake.timeline = async (_id: string, older?: unknown) => {
      reads++;
      const p = typeof older === "number" ? older : 0;
      return { rows: pages[p] as never, older: (p + 1 < pages.length ? p + 1 : null) as never };
    };
    await s.desk.collectAnswers();
    expect(reads).toBe(15);
    expect(s.store.ask(ask.id)?.status).toBe("answered");
    expect(s.store.problems().filter((p) => p.key.startsWith("collect"))).toHaveLength(0);
  });
});

describe("task lines as the user reads them", () => {
  it("ids agents left in a line show as names, or go when only in brackets", async () => {
    const { humanIds } = await import("../ui/tasks/util");
    const n = { chats: new Map([["thr_w", { displayTitle: "Watch search" }]]) as never, chief: "thr_c", cards: new Map(), tasks: new Map([["task_a", "Buy a watch"]]), jobs: new Map() };
    expect(humanIds("Find from watch B (card_abcd1234) answered: No.", n)).toBe("Find from watch B answered: No.");
    expect(humanIds("Waiting for thr_w, see task_a", n)).toBe("Waiting for “Watch search”, see “Buy a watch”");
    expect(humanIds("Asked thr_c about card_zz", n)).toBe("Asked the chief about a card");
  });
});

describe("the user's taps, content checked", () => {
  it("the same request id with different text is refused, nothing sent; the same text returns the first result", async () => {
    const { once, requestRef } = await import("../src/once.js");
    const s = setup();
    let sent = 0;
    const send = async () => ++sent;
    const keep = () => true;
    expect(await once(s.store, "req_eeeeeeee", "cardAsk", requestRef("card_x", "first"), send, keep)).toBe(1);
    expect(await once(s.store, "req_eeeeeeee", "cardAsk", requestRef("card_x", "first"), send, keep)).toBe(1);
    await expect(once(s.store, "req_eeeeeeee", "cardAsk", requestRef("card_x", "second"), send, keep)).rejects.toThrow(/different content/);
    expect(sent).toBe(1);
  });
  it("a reply found after a 'can't be shown here' clears that problem", async () => {
    const s = setup();
    s.fake.threads.set("thr_w", {});
    const t = s.store.createTask({ title: "Router", priority: "soon", responsible: "thr_w" }, "t");
    const c = s.store.createCard({ task: t.id, title: "Which router?" }, "t");
    const ask = await s.desk.askOnCard(c.id, "Enough?");
    const sentText = s.fake.sent.at(-1)!.text;
    await s.desk.collectAnswers(undefined, Date.now() + 61_000); // empty chat: complete, not found
    expect(s.store.problems().some((p) => p.key === `collect-miss:${ask.id}`)).toBe(true);
    s.fake.timeline = async () => ({ rows: [{ role: "user", text: sentText, createdAt: ask.at + 1 }, { role: "assistant", text: "Yes.", createdAt: ask.at + 2 }] as never, older: null });
    await s.desk.collectAnswers();
    expect(s.store.ask(ask.id)?.status).toBe("answered");
    expect(s.store.problems().some((p) => p.key === `collect-miss:${ask.id}`)).toBe(false);
  });
});

describe("the card leaves at once", () => {
  it("an answer is recorded and returned at once; the send goes on; the card is out of the inbox meanwhile", async () => {
    const s = setup();
    const t = s.store.createTask({ title: "Lamp", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "Which lamp?", options: ["A", "B"] }, "t");
    let release!: () => void;
    s.fake.send = (to, text) => new Promise((r) => (release = () => (s.fake.sent.push({ to, text }), r("sent"))));
    const r = await s.desk.answer(c.id, { kind: "option", option: "A" }, { wait: false });
    expect(r.state).toBe("sending");
    expect(s.store.inbox()).toHaveLength(0);
    expect(s.store.counts().cards).toBe(0);
    await expect(s.desk.answer(c.id, { kind: "option", option: "B" }, { wait: false })).rejects.toThrow(/being answered/);
    release();
    await s.desk.idle();
    expect(s.store.mustCard(c.id).state).toBe("answered");
    expect(s.fake.sent).toHaveLength(1);
  });
  it("a send that fails after the return puts the card back, open, with the reason and a problem", async () => {
    const s = setup();
    const t = s.store.createTask({ title: "Lamp", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "Which lamp?", options: ["A"] }, "t");
    s.fake.send = async () => {
      throw new Error("HTTP 409: thread is archived");
    };
    await s.desk.answer(c.id, { kind: "option", option: "A" }, { wait: false });
    await s.desk.idle();
    const back = s.store.inbox();
    expect(back.map((x) => x.id)).toEqual([c.id]);
    expect(back[0]!.send_error).toMatch(/archived/);
    expect(s.store.problems().some((p) => p.key === `answer:${c.id}`)).toBe(true);
  });
  it("bb doesn't confirm after the return: the card comes back as unsure", async () => {
    const { Unsure } = await import("../src/desk");
    const s = setup();
    const t = s.store.createTask({ title: "Lamp", priority: "soon" }, "t");
    const c = s.store.createCard({ task: t.id, title: "Which lamp?", options: ["A"] }, "t");
    s.fake.send = async () => {
      throw new Unsure("no reply in 30 s");
    };
    await s.desk.answer(c.id, { kind: "option", option: "A" }, { wait: false });
    await s.desk.idle();
    const back = s.store.inbox();
    expect(back.map((x) => x.id)).toEqual([c.id]);
    expect(back[0]!.unsure_at).toBeTruthy();
  });
});

describe("handing a task over (You / Agent)", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => (s = setup()));
  const make = (responsible: string | null, owner: "you" | "agent" = "agent") => {
    if (responsible) s.fake.threads.set(responsible, {});
    return s.store.createTask({ title: "Fix the pump", priority: "soon", owner, responsible }, "t");
  };
  const open = () => s.store.problems().filter((p) => p.key.startsWith("handover:"));

  it("tells the responsible chat, then changes hands, and says both in the log", async () => {
    const t = make("thr_a", "you");
    const r = await s.desk.handOver(t.id, "agent");
    expect(r).toEqual({ owner: "agent", to: "thr_a", delivery: "sent", noChat: false });
    expect(s.store.task(t.id)!.owner).toBe("agent");
    expect(s.fake.sent).toHaveLength(1);
    expect(s.fake.sent[0]!.to).toBe("thr_a");
    expect(s.fake.sent[0]!.text).toMatch(/^\[Desk\] The user handed the task “Fix the pump” to you: .*from You to Agent/);
    const log = s.store.events({ task: t.id, limit: 10 }).map((e) => e.text).join("\n");
    expect(log).toMatch(/who has it: agent/i);
    expect(log).toMatch(/was told/);
  });
  it("goes to the chief when no chat is responsible, or its chat is archived, and says so", async () => {
    const a = make(null);
    expect(await s.desk.handOver(a.id, "you")).toMatchObject({ to: CHIEF, noChat: true });
    expect(s.fake.sent[0]!.text).toMatch(/took over the task .* no responsible chat, so this comes to you as the chief/);
    const b = make("thr_b");
    s.fake.threads.set("thr_b", { archivedAt: 1 });
    expect(await s.desk.handOver(b.id, "you")).toMatchObject({ to: CHIEF, noChat: true });
  });
  it("changes nothing when the message is refused or bb can't be asked, and shows it until one works", async () => {
    const t = make("thr_a");
    const send = s.fake.send;
    s.fake.send = async () => { throw new Error("bb refused"); };
    await expect(s.desk.handOver(t.id, "you")).rejects.toThrow(/couldn't be told \(bb refused\), so the task stays with the agent/);
    expect(s.store.task(t.id)!.owner).toBe("agent");
    expect(open()).toHaveLength(1);
    s.fake.send = send;
    s.fake.failLookup = true;
    await expect(s.desk.handOver(t.id, "you")).rejects.toThrow(/stays with the agent/);
    expect(s.fake.sent).toHaveLength(0);
    s.fake.failLookup = false;
    await s.desk.handOver(t.id, "you");
    expect(s.store.task(t.id)!.owner).toBe("you");
    expect(open()).toHaveLength(0);
  });
  it("an unconfirmed message leaves the task where it was and says it may have arrived", async () => {
    const t = make("thr_a");
    s.fake.send = async () => { throw new Unsure("no answer from bb within 30 s"); };
    await expect(s.desk.handOver(t.id, "you")).rejects.toThrow(/may have got it; tap again/);
    expect(s.store.task(t.id)!.owner).toBe("agent");
    expect(open()[0]!.what).toMatch(/may or may not have been told/);
  });
  it("a double tap sends once; tapping back is a hand-over of its own", async () => {
    const t = make("thr_a");
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    const send = s.fake.send;
    s.fake.send = async (a, b) => { await gate; return send(a, b); };
    const first = s.desk.handOver(t.id, "you");
    await expect(s.desk.handOver(t.id, "you")).rejects.toThrow(/right now/);
    go();
    await first;
    expect(await s.desk.handOver(t.id, "you")).toMatchObject({ delivery: "none", to: null });
    expect(s.fake.sent).toHaveLength(1);
    await s.desk.handOver(t.id, "agent");
    expect(s.fake.sent).toHaveLength(2);
    expect(s.store.task(t.id)!.owner).toBe("agent");
  });
  it("refuses a closed task, and reports one cut off by a restart once", async () => {
    const t = make("thr_a");
    s.store.beginRequest("r1", "taskHandOver", `${t.id}#x`);
    s.store.db.prepare(`UPDATE requests SET at = at - 200000`).run();
    s.desk.cutOffHandOvers();
    expect(open()[0]!.what).toMatch(/was interrupted/);
    expect(requestState(s.store, "r1").state).toBe("failed");
    s.store.closeTask(t.id, null, "user");
    await expect(s.desk.handOver(t.id, "you")).rejects.toThrow(/closed/);
  });
});

describe("what the page behind a card holds", () => {
  it("says the agent's label, else the page's own name, else nothing", () => {
    const { store } = setup();
    const t = store.createTask({ title: "T", priority: "soon" }, "t");
    const label = (o: { page?: string; pageLabel?: string }) => cardView(store, store.createCard({ task: t.id, title: "Four designs", ...o }, "t")).pageLabel;
    expect(label({ page: "<title>x</title>", pageLabel: "The four pictures" })).toBe("The four pictures");
    expect(label({ page: "<title>Before &amp; after</title><h1>y</h1>" })).toBe("Before & after");
    expect(label({ page: "<title>Four designs</title><h1>All <b>four</b>, large</h1>" })).toBe("All four , large".replace(" ,", ","));
    expect(label({ page: "<p>text</p>" })).toBeNull();
    expect(label({})).toBeNull();
    expect(() => label({ pageLabel: "x" })).toThrow(/no page/);
  });
});

describe("the user's long texts", () => {
  const LONG = "x".repeat(150_000);
  const OVER = "x".repeat(200_001);
  it("fit whole everywhere the user writes, or are refused with the reason", async () => {
    const s = setup();
    s.fake.threads.set("thr_a", {});
    const t = s.store.createTask({ title: "T", priority: "soon", responsible: "thr_a", description: LONG } as never, "user");
    expect(s.store.mustTask(t.id).description).toBe(LONG);
    s.store.updateTask(t.id, { notes: `${LONG}y\n\nNow: fine` } as never, "user");
    expect(s.store.mustTask(t.id).description).toBe(`${LONG}y`);
    await s.desk.tellTask(t.id, LONG);
    expect(s.fake.sent.at(-1)!.text).toContain(LONG);
    for (const kind of ["text", "page"] as const) {
      const c = s.store.createCard({ task: t.id, title: `Q ${kind}` }, "thr_a");
      await expect(s.desk.answer(c.id, { kind, text: OVER })).rejects.toThrow(/too long.*200000/);
      expect(s.store.mustCard(c.id).state).toBe("open");
      await s.desk.answer(c.id, { kind, text: LONG });
      expect(s.fake.sent.at(-1)!.text).toContain(LONG);
    }
    const d = s.store.createCard({ task: t.id, title: "D" }, "thr_a");
    await s.desk.answer(d.id, { kind: "dismiss", reason: LONG });
    expect(s.fake.sent.at(-1)!.text).toContain(LONG);
    const n = s.fake.sent.length;
    await expect(s.desk.tellTask(t.id, OVER)).rejects.toThrow(/too long/);
    await expect(s.desk.startChat({ prompt: OVER })).rejects.toThrow(/too long/);
    expect(() => s.store.updateTask(t.id, { description: OVER } as never, "user")).toThrow(/too long/);
    expect(() => s.store.closeTask(t.id, "x".repeat(1001), "user")).toThrow(/too long/);
    expect(s.fake.sent.length).toBe(n);
  });
  it("no field the user writes in cuts what the user types", () => {
    const files = readdirSync("ui", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => /maxLength=/.test(readFileSync(`ui/${f}`, "utf8")))).toEqual([]);
  });
});

describe("Desk replaced while something still runs in the background", () => {
  it("only logs what it can't note any more", () => {
    const db = new Database(":memory:");
    const store = new Store(db);
    store.problem("usage", "before");
    db.close();
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    store.problem("usage", "after");
    store.resolve("usage");
    expect(said).toHaveBeenCalledTimes(2);
    said.mockRestore();
  });
});
