// `bb desk import`: the migration brings what is open into Desk from one JSON file. All or nothing: everything is
// written in one transaction; any wrong value rolls it all back and names where it was. --check runs the same
// writes and rolls them back, so it finds every problem a real import would.
import { readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { Invalid, MAX_RAW_BYTES, type Store, type TaskInput } from "./store.js";

type CardIn = { title: string; body?: string; options?: string[]; items?: (string | { label: string; detail?: string })[]; pageFile?: string; page?: string; drafts?: string[]; ref?: string; arrived?: string; responsible?: string | null };
type TaskIn = TaskInput & { ref?: string; title: string; state?: "open" | "done"; closeNote?: string; chats?: string[]; jobs?: string[]; results?: { text: string; url?: string }[]; cards?: CardIn[] };
export type ImportPlan = { topics: string[]; tasks: TaskIn[]; summary: { topics: number; tasks: number; cards: number; chats: number; jobs: number; results: number } };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function importPlan(data: unknown, file: string): Promise<ImportPlan> {
  if (!isObj(data)) throw new Invalid(`${file}: the top level must be an object with "tasks" (and optionally "topics").`);
  const known = new Set(["topics", "tasks"]);
  for (const k of Object.keys(data)) if (!known.has(k)) throw new Invalid(`${file}: unknown key "${k}" at the top level (allowed: topics, tasks).`);
  const topics = data.topics === undefined ? [] : data.topics;
  if (!Array.isArray(topics) || topics.some((t) => typeof t !== "string")) throw new Invalid(`${file}: "topics" must be a list of names.`);
  if (!Array.isArray(data.tasks)) throw new Invalid(`${file}: "tasks" must be a list.`);
  const tasks = data.tasks as TaskIn[];
  const taskKeys = new Set(["ref", "title", "topic", "parent", "owner", "priority", "due", "backOn", "stands", "next", "nextBy", "waiting", "description", "responsible", "state", "closeNote", "chats", "jobs", "results", "cards"]);
  const cardKeys = new Set(["title", "body", "options", "items", "pageFile", "page", "drafts", "ref", "arrived", "responsible"]);
  let cards = 0, chats = 0, jobs = 0, results = 0;
  for (const [i, t] of tasks.entries()) {
    const where = `tasks[${i}]${isObj(t) && typeof t.title === "string" ? ` (“${t.title}”)` : ""}`;
    if (!isObj(t)) throw new Invalid(`${where} must be an object.`);
    for (const k of Object.keys(t)) if (!taskKeys.has(k)) throw new Invalid(`${where}: unknown key "${k}".`);
    for (const [k, v] of Object.entries(t)) if (!["chats", "jobs", "results", "cards"].includes(k) && v !== null && typeof v !== "string") throw new Invalid(`${where}: "${k}" must be text.`);
    for (const k of ["chats", "jobs", "results", "cards"] as const) if (t[k] !== undefined && !Array.isArray(t[k])) throw new Invalid(`${where}: "${k}" must be a list.`);
    for (const [j, c] of (t.cards ?? []).entries()) {
      if (!isObj(c)) throw new Invalid(`${where}.cards[${j}] must be an object.`);
      for (const k of Object.keys(c)) if (!cardKeys.has(k)) throw new Invalid(`${where}.cards[${j}]: unknown key "${k}".`);
      if (c.pageFile !== undefined) {
        const p = String(c.pageFile);
        if (!isAbsolute(p)) throw new Invalid(`${where}.cards[${j}].pageFile needs an absolute path.`);
        try {
          const st = await stat(p);
          if (st.size > MAX_RAW_BYTES) throw new Error(`${Math.ceil(st.size / 1048576)} MB; at most ${MAX_RAW_BYTES / 1048576} MB`);
          (c as CardIn).page = await readFile(p, "utf8");
        } catch (e) {
          throw new Invalid(`${where}.cards[${j}].pageFile: couldn't read ${p}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    cards += t.cards?.length ?? 0;
    chats += t.chats?.length ?? 0;
    jobs += t.jobs?.length ?? 0;
    results += t.results?.length ?? 0;
  }
  return { topics: topics as string[], tasks, summary: { topics: topics.length, tasks: tasks.length, cards, chats, jobs, results } };
}

class Rollback extends Error {}

/** Writes the plan in one transaction. `check` rolls everything back at the end (a dry run with every check). */
export function runImport(store: Store, plan: ImportPlan, by: string, check = false) {
  const made = { topics: 0, tasks: [] as { ref?: string; id: string; title: string }[], cards: 0, chats: 0, jobs: 0, results: 0 };
  try {
    store.db.transaction(() => {
      for (const name of plan.topics) {
        if (!store.topicByName(name)) made.topics++;
        store.ensureTopic(name, by);
      }
      const byRef = new Map<string, string>();
      // Parents first: a task may name a parent that comes later in the file.
      const pending = [...plan.tasks.entries()];
      // A full pass over what is left without making one task means the parents form a loop.
      let stalled = 0;
      while (pending.length) {
        if (stalled > pending.length) {
          const [i, t] = pending[0]!;
          throw new Invalid(`tasks[${i}] (“${t.title}”): its parent "${t.parent}" is neither a ref in this file nor an existing task (or the parents form a loop).`);
        }
        const [i, t] = pending.shift()!;
        const where = `tasks[${i}] (“${t.title}”)`;
        let parent = t.parent ?? null;
        if (parent && !parent.startsWith("task_")) {
          if (!byRef.has(parent)) {
            if (!plan.tasks.some((x) => x.ref === parent)) throw new Invalid(`${where}: parent "${parent}" is not a ref in this file.`);
            pending.push([i, t]);
            stalled++;
            continue;
          }
          parent = byRef.get(parent)!;
        }
        try {
          if (t.ref && byRef.has(t.ref)) throw new Invalid(`ref "${t.ref}" is used twice.`);
          const { ref, state, closeNote, chats, jobs, results, cards, ...fields } = t;
          const row = store.createTask({ ...fields, parent }, by);
          stalled = 0;
          if (ref) byRef.set(ref, row.id);
          made.tasks.push({ ref, id: row.id, title: row.title });
          for (const c of chats ?? []) {
            store.linkChat(c, row.id, "import", by);
            made.chats++;
          }
          for (const j of jobs ?? []) {
            store.linkJob(j, row.id, by);
            made.jobs++;
          }
          for (const r of results ?? []) {
            store.addResult(row.id, r.text, r.url ?? null, by);
            made.results++;
          }
          for (const c of cards ?? []) {
            store.createCard({ task: row.id, title: c.title, body: c.body ?? null, options: c.options, items: c.items, page: c.page ?? null, drafts: c.drafts, ref: c.ref ?? null, arrived: c.arrived ?? null, responsible: c.responsible ?? null }, by);
            made.cards++;
          }
          if (state === "done") store.closeTask(row.id, closeNote ?? null, by);
        } catch (e) {
          throw new Invalid(`${where}: ${e instanceof Error ? e.message : String(e)} (nothing was imported)`);
        }
      }
      if (check) throw new Rollback();
    })();
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return made;
}
