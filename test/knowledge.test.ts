import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { KnowledgeList, forgetSkills, knowledgeFile, knowledgeSearch, knowledgeTree, type KnowledgeRoots } from "../src/knowledge.js";

const d = mkdtempSync(join(tmpdir(), "know-"));
for (const x of ["mem/areas", "skills/own", "chief", "bbskills/one", "out"]) mkdirSync(join(d, x), { recursive: true });
for (const f of ["mem/profile.md", "mem/areas/a.md", "skills/own/SKILL.md", "chief/CLAUDE.md", "chief/PRINCIPLES.md", "bbskills/one/SKILL.md", "out/x.md"]) writeFileSync(join(d, f), "# T\n");
const roots = (listSkills?: KnowledgeRoots["listSkills"]): KnowledgeRoots => ({ memoryDir: join(d, "mem"), rulesFile: join(d, "chief/CLAUDE.md"), skillsDir: join(d, "skills"), listSkills });
const bb = [{ name: "one", filePath: join(d, "bbskills/one/SKILL.md"), scope: "builtin" }];
beforeEach(() => { forgetSkills(); vi.useRealTimers(); });

it("opens the profile, rules, principles, notes and own skills without asking bb for its skills", async () => {
  const ask = vi.fn(() => new Promise<never>(() => {}));
  for (const f of ["mem/profile.md", "chief/CLAUDE.md", "chief/PRINCIPLES.md", "mem/areas/a.md", "skills/own/SKILL.md"]) expect((await knowledgeFile(roots(ask), join(d, f))).text).toBe("# T\n");
  expect(ask).not.toHaveBeenCalled();
});
it("opens a bb skill's file, refuses a file outside, and says when bb's list failed", async () => {
  expect((await knowledgeFile(roots(async () => bb), bb[0]!.filePath)).text).toBe("# T\n");
  await expect(knowledgeFile(roots(async () => bb), join(d, "out/x.md"))).rejects.toThrow("outside the knowledge folders");
  forgetSkills();
  await expect(knowledgeFile(roots(async () => Promise.reject(new Error("bb down"))), bb[0]!.filePath)).rejects.toThrow("bb down");
});
it("asks bb once for reads at the same time, uses the old list while a new one is asked for, and reports a failed refresh", async () => {
  const ok = vi.fn(async () => bb);
  await Promise.all([knowledgeTree(roots(ok)), knowledgeTree(roots(ok))]);
  expect(ok).toHaveBeenCalledTimes(1);
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
  const bad = vi.fn(async () => Promise.reject(new Error("bb down")));
  const t = await knowledgeTree(roots(bad));
  expect(t.skillGroups[1]!.skills).toHaveLength(1);
  await new Promise((r) => setTimeout(r, 5));
  expect((await knowledgeTree(roots(bad))).errors.join()).toContain("bb down");
  vi.restoreAllMocks();
});
it("answers the kept list at once, checks it behind the answer, and tells the pages only when something changed", async () => {
  const told = vi.fn();
  const list = new KnowledgeList(() => roots(), told);
  const first = await list.get();
  const now = Date.now();
  const later = vi.spyOn(Date, "now").mockReturnValue(now + 6_000);
  expect(await list.get()).toBe(first);
  await list.get(true);
  expect(told).not.toHaveBeenCalled();
  writeFileSync(join(d, "mem/areas/new.md"), "# New one\n");
  later.mockReturnValue(now + 12_000);
  expect((await list.get()).folders[0]!.files).toHaveLength(1);
  await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1));
  expect((await list.get()).folders[0]!.files.map((f) => f.title)).toEqual(["New one", "T"]);
  writeFileSync(join(d, "mem/areas/new.md"), "# Renamed\n");
  expect((await list.get(true)).folders[0]!.files.map((f) => f.title)).toEqual(["Renamed", "T"]);
  expect((await knowledgeSearch(await list.get(), "renamed")).hits.map((h) => h.title)).toEqual(["Renamed"]);
  rmSync(join(d, "mem/areas/new.md"));
  vi.restoreAllMocks();
});
it("a folder that can't be read any more reaches the pages as an error", async () => {
  const told = vi.fn();
  const r = roots();
  const list = new KnowledgeList(() => r, told);
  await list.get();
  rmSync(join(d, "chief/CLAUDE.md"));
  expect((await list.get(true)).errors.join()).toContain("rules");
  expect(told).toHaveBeenCalledTimes(1);
  writeFileSync(join(d, "chief/CLAUDE.md"), "# T\n");
});
it("a list with an error is read again at the next opening, not answered from memory", async () => {
  let up = false;
  const list = new KnowledgeList(() => roots(async () => { if (!up) throw new Error("Host is not connected"); return bb; }), () => {});
  expect((await list.get()).errors.join()).toContain("not connected");
  up = true;
  expect((await list.get()).errors).toEqual([]);
});
it("lists the notes once when the chief's memory folder is a link to them", async () => {
  symlinkSync(join(d, "mem"), join(d, "linked"));
  expect((await knowledgeTree({ ...roots(), chiefMemoryDir: join(d, "linked") })).folders.map((f) => f.name)).toEqual(["areas"]);
});
