import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { HIDDEN, Instructions, addonParts, forgetHeads, mask, readInstructions, type InstructionSources } from "../src/instructions.js";
import { knowledgeFile, knowledgeSearch, knowledgeTree, type KnowledgeRoots } from "../src/knowledge.js";

const d = mkdtempSync(join(tmpdir(), "told-"));
for (const x of ["s/p", "s/x-test-copy-y", "proj/docs", "scripts/auto_2", "mem", "skills", "hooks"]) mkdirSync(join(d, x), { recursive: true });
const prompt = (guide: string) => `You are working across these folders:\n- one\n\nThe following instructions come from the BB plugin "bb-guide":\n\n${guide}\n\nThe following instructions come from the BB plugin "gone":\n\nold\n\nThe following dynamic instructions come from the BB plugin "desk":\n\nDesk text\nlast line`;
const snap = (at: string, guide: string) => JSON.stringify({ timestamp: at, attachment: { type: "prompt_snapshot", systemPrompt: ["base", "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__", "more", prompt(guide)], cliPrefix: "You are CC.", tools: [{ name: "Bash", description: "Runs it" }] } });
const hook = JSON.stringify({ attachment: { type: "hook_success", command: `python3 ${d}/hooks/now-it-is.py`, stdout: "Now: Mon\n" } });
writeFileSync(join(d, "s/p/a.jsonl"), `${hook}\n${snap("2026-12-22T10:00:00Z", "older")}\n`);
writeFileSync(join(d, "s/p/b.jsonl"), `${snap("2026-12-23T10:00:00Z", "Bare `bb`")}\n{"cut`);
writeFileSync(join(d, "s/p/c.jsonl"), `{"type":"user"}\n`);
writeFileSync(join(d, "s/x-test-copy-y/t.jsonl"), snap("2026-12-24T10:00:00Z", "test copy"));
writeFileSync(join(d, "hooks/now-it-is.py"), "print('Now')\nURL='https://ntfy.sh/my-Private_topic1'\n");
writeFileSync(join(d, "settings.json"), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: `python3 ${d}/hooks/now-it-is.py` }] }] } }));
writeFileSync(join(d, "proj/CLAUDE.md"), "# R\n[p](docs/P.md) [w](https://x.y/z.md)");
writeFileSync(join(d, "proj/docs/P.md"), "# P\n");
writeFileSync(join(d, "scripts/auto_2/script.sh"), "echo hi\n");
for (const f of ["mem/profile.md", "CLAUDE.md"]) writeFileSync(join(d, f), "# T\n");
const jobs = [
  { id: "auto_1", name: "Watch (hourly)", enabled: true, trigger: { triggerType: "schedule" }, nextRunAt: 1, execution: { mode: "agent", prompt: "Look. password: hunter2x9" } },
  { id: "auto_2", name: "Script job", enabled: false, trigger: { triggerType: "schedule" }, nextRunAt: null, execution: { mode: "script", scriptFile: "script.sh" } },
  { id: "auto_3", name: "Over", enabled: false, trigger: { triggerType: "once" }, nextRunAt: null, execution: { mode: "agent", prompt: "x" } },
];
const src = (o: Partial<InstructionSources> = {}): InstructionSources => ({ sessionsDir: join(d, "s"), skipSessions: ["test-copy"], addons: async () => [{ id: "bb-guide", name: "BB Guide" }, { id: "desk", name: "Desk" }, { id: "quiet", name: "Quiet" }], hookSettings: [join(d, "settings.json"), join(d, "none.json")], jobs: async () => jobs, scriptsDir: join(d, "scripts"), projects: [{ name: "App", dir: join(d, "proj"), files: [] }], shownElsewhere: () => false, ...o });
beforeEach(() => forgetHeads());

it("shows the newest text of each running add-on, hooks with an example, jobs, and project rules with the files they point to", async () => {
  const r = await readInstructions(src());
  expect(r.errors).toEqual([]);
  const [b, a, h, j, p] = r.folders.map((f) => f.docs);
  expect(a!.map((x) => [x.title, x.text])).toEqual([["BB Guide", "Bare `bb`"], ["Desk", "Desk text\nlast line"]]);
  expect(b!.map((x) => x.text)).toEqual(["You are CC.\n\nbase\n\nmore\n\nYou are working across these folders:\n- one", "Bash\n\nRuns it"]);
  expect(h!).toHaveLength(1);
  expect(h![0]!.text).toContain("Now: Mon");
  expect(h![0]!.text).toContain(`ntfy.sh/${HIDDEN}`);
  expect(j!.map((x) => [x.title, x.text])).toEqual([["Script job (off)", "echo hi\n"], ["Watch", `Look. password: ${HIDDEN}`]]);
  expect(p!.map((x) => x.title)).toEqual(["App: CLAUDE.md", "App: P.md"]);
});
it("says what couldn't be read, and still shows the rest", async () => {
  const r = await readInstructions(src({ jobs: async () => Promise.reject(new Error("bb down")), projects: [{ name: "Gone", dir: join(d, "nope"), files: [] }], sessionsDir: join(d, "nope") }));
  expect(r.errors.join("\n")).toMatch(/regular jobs.*bb down/);
  expect(r.errors.join("\n")).toMatch(/project Gone/);
  expect(r.errors.join("\n")).toMatch(/add-ons tell agents/);
  expect(r.errors.join("\n")).toMatch(/base instructions/);
  expect(r.folders[2]!.docs).toHaveLength(1);
});
it("hides keys, passwords and private addresses, and leaves ordinary text alone", () => {
  for (const [t, secret] of [
    ["curl -H 'Authorization: Bearer abc123def456ghi' x", "abc123def456ghi"], ["OPENROUTER=sk-or-v1-0a1b2c3d4e5f6a7b", "0a1b2c3d4e5f"], ["push ghp_abcdefghijklmnop1234", "abcdefghijklmnop"], ["https://me:pw99@host/x", "pw99"],
    ["token = 'zx81-spectrum'", "spectrum"], ["https://ntfy.sh/my-topic-Ab_cdefghij12", "cdefghij"], ["key Zk3aQ9mB7xT1vN5cR8yL2pD6sF4gH0jW", "Zk3aQ9"], ["-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----", "abc"], ["das Passwort ist geheim-77", "geheim"],
  ] as const) expect(mask(t), t).not.toContain(secret);
  for (const t of ["No passwords, keys or tokens, only where they are kept.", "read the token from $TOKEN", "/root/.claude/projects/-root--bb-machines-Ab1/memory/x.md", "bb thread tell thr_abc123", "https://claude.ai/artifact/6AbCdEfGh1", "8f14e45fceea167a5a36dedd4bea2543", "secret: kept in the browser"]) expect(mask(t)).toBe(t);
});
it("splits a prompt at bb's own lines, tool parts included", () => {
  const m = addonParts('The following instructions come from the BB plugin "m" for its tool "t":\n\nA\n\nThe following instructions come from the BB plugin "m":\n\nB\n\nThe following user instructions come from <dataDir>/AGENTS.md:\n\nC');
  expect([...m]).toEqual([["m", "For its tool t:\n\nA\n\nB"]]);
});
it("is listed, opened (masked) and found through Knowledge; a file outside stays closed", async () => {
  const instructions = new Instructions(() => src());
  const r: KnowledgeRoots = { memoryDir: join(d, "mem"), rulesFile: join(d, "CLAUDE.md"), skillsDir: join(d, "skills"), instructions };
  const t = await knowledgeTree(r);
  expect(t.instructions.map((f) => f.files.length)).toEqual([2, 2, 1, 2, 2]);
  expect(await knowledgeFile(r, "/instructions/jobs/auto_1.md")).toMatchObject({ text: `Look. password: ${HIDDEN}`, plain: true, made: true });
  expect((await knowledgeFile(r, join(d, "proj/docs/P.md"))).text).toBe("# P\n");
  await expect(knowledgeFile(r, join(d, "settings.json"))).rejects.toThrow("outside the knowledge folders");
  await expect(knowledgeFile(r, "/instructions/jobs/auto_9.md")).rejects.toThrow("isn't there any more");
  expect((await knowledgeSearch(t, "hunter2x9", instructions)).hits).toEqual([]);
  expect((await knowledgeSearch(t, "bare `bb`", instructions)).hits.map((h) => h.title)).toEqual(["BB Guide"]);
});
it("opens the notes without waiting for these texts, and a text that didn't change keeps its date", async () => {
  const jobsAsk = vi.fn(() => new Promise<never>(() => {}));
  const r: KnowledgeRoots = { memoryDir: join(d, "mem"), rulesFile: join(d, "CLAUDE.md"), skillsDir: join(d, "skills"), instructions: new Instructions(() => src({ jobs: jobsAsk })) };
  expect((await knowledgeFile(r, join(d, "mem/profile.md"))).text).toBe("# T\n");
  expect(jobsAsk).not.toHaveBeenCalled();
  const i = new Instructions(() => src());
  const one = await i.doc("/instructions/add-ons/desk.md");
  writeFileSync(join(d, "s/p/z.jsonl"), snap("2026-12-25T10:00:00Z", "newest"));
  await i.get(true);
  expect(await i.doc("/instructions/add-ons/desk.md")).toBe(one);
  expect((await i.doc("/instructions/add-ons/bb-guide.md"))!.text).toBe("newest");
});
