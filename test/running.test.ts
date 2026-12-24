// The sign that a chat works on a task: never from the chief's own chat.
import { expect, it, vi } from "vitest";
vi.mock("@get-bb/plugin-sdk/app", () => ({ experimental_useSidebarThreads: () => ({ threads: [] }) }));
import { staleness } from "../ui/tasks/util";

const HOUR = 3_600_000;
const chat = (status: string) => ({ status, experimental_statusChangedAt: 10 * HOUR }) as never;
const chats = new Map([["thr_chief", chat("active")], ["thr_a", chat("idle")], ["thr_b", chat("active")]]);
const look = (responsible: string | null, chatIds: string[]) => staleness({ responsible, chatIds, standsAt: HOUR, confirmedAt: null }, chats, "thr_chief");

it("the chief working isn't work on a task, nor newer activity than its line", () => {
  expect(look("thr_chief", ["thr_chief"])).toMatchObject({ running: false, old: false });
  expect(look("thr_a", ["thr_a", "thr_chief"])).toMatchObject({ running: false, old: true });
});
it("a chat below the chief that works on it counts, responsible or only linked", () => {
  expect(look("thr_b", ["thr_b"]).running).toBe(true);
  expect(look("thr_chief", ["thr_chief", "thr_b"]).running).toBe(true);
  expect(look(null, []).running).toBe(false);
});
