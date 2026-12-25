// What the user typed and hasn't sent (ui/drafts.ts, ui/page/fields.ts): kept on the device, gone once sent, works without storage.
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@get-bb/plugin-sdk/app", () => ({ useRpc: () => ({}), useRealtime: () => {}, useRealtimeConnectionState: () => "connected" }));
import { afterSend } from "../ui/page/fields";

const disk = new Map<string, string>();
let full = false;
const localStorage = {
  get length() { return disk.size; },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (k: string) => disk.get(k) ?? null,
  setItem: (k: string, v: string) => { if (full) throw new Error("QuotaExceededError"); disk.set(k, v); },
  removeItem: (k: string) => void disk.delete(k),
};
/** The app loaded anew, as after a release or a reload. */
const load = async () => { vi.resetModules(); return { ...(await import("../ui/drafts")), ...(await import("../ui/data")) }; };
beforeEach(() => { disk.clear(); full = false; vi.stubGlobal("window", { localStorage, addEventListener() {}, removeEventListener() {} }); });

it("keeps a field's text over a reload, only under its own key, until it is cleared", async () => {
  let d = await load();
  d.writeDraft("tell:task_1", "half a sen");
  d = await load();
  expect(d.readDraft("tell:task_1")).toBe("half a sen");
  expect(d.readDraft("tell:task_2")).toBeUndefined();
  expect(d.draftIds("tell")).toEqual(["task_1"]);
  d.dropDraft("tell:task_1");
  d = await load();
  expect(d.readDraft("tell:task_1")).toBeUndefined();
  expect(d.draftIds("tell")).toEqual([]);
});
it("a text being sent is no longer a draft, also after a reload", async () => {
  let d = await load();
  d.writeDraft("tell:t", "hello");
  const id = d.markSent("tell:t", "hello");
  d = await load();
  expect(d.readDraft("tell:t")).toBeUndefined();
  expect(d.readSent("tell:t")).toMatchObject({ v: "hello", requestId: id });
  d.dropSent("tell:t");
  expect((await load()).readSent("tell:t")).toBeUndefined();
});
it("works from memory when the browser keeps nothing, and no older text comes back", async () => {
  let d = await load();
  d.writeDraft("tell:t", "old");
  full = true;
  d.writeDraft("tell:t", "old and new");
  expect(d.readDraft("tell:t")).toBe("old and new");
  d.keepAsk("card_1", "an answer", true);
  expect(d.keptAsks()).toMatchObject([{ cardId: "card_1", text: "an answer", answer: true }]);
  d.dropAsk("card_1");
  expect(d.keptAsks()).toEqual([]);
  d = await load();
  expect(d.readDraft("tell:t")).toBeUndefined();
});
it("puts a text back before what was typed since, without doubling it", async () => {
  const { joined } = await load();
  expect(joined("a", undefined)).toBe("a");
  expect(joined("a", "a ")).toBe("a");
  expect(joined("a", "b")).toBe("a\n\nb");
});
it("a page's send takes only the fields it sent", () => {
  const f = { a: { v: "first  part", text: true }, b: { v: "second", text: true }, c: { v: true } };
  expect(afterSend(f, "A: first part")).toEqual({ b: f.b, c: f.c });
  expect(afterSend(f, "first part, second")).toEqual({});
  expect(afterSend(f, "rewritten")).toEqual({});
});
