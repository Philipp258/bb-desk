// Desk: an app for working with your agents. Topics, tasks and cards live in this plugin's own database;
// chats stay in bb (linked by id). Agents write through `bb desk …`; the app (app.tsx) reads and acts through rpc.
// Plain facts are handled here by code: a responsible chat archived (the chief takes over), a job run failed (a
// card), dates reached (cards), replies to what the user wrote on cards (read back from the chat).
import { PluginCliError, experimental_BbHttpError as BbHttpError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { Conflict, Invalid, NotFound, Store } from "./src/store.js";
import { readApart } from "./src/apart.js";
import { chatDefault, chatModelName, type ChatDefaults } from "./src/chat-model.js";
import { Desk, PERSONAL_PROJECT, Unsure, linkForNewChat, shortName, type Automation, type AutomationRun, type Bb, type Settings, type ThreadInfo, type TimelineRow } from "./src/desk.js";
import { deskCli } from "./src/cli.js";
import { rpcContract } from "./src/rpc.js";
import { once, requestRef, requestState } from "./src/once.js";
import { agentText } from "./src/agent-text.js";
import { OwnWords } from "./src/own-words.js";
import { hostFile, linkPath, setBbDir } from "./src/files.js";
import { readParts } from "./src/parts.js";
import { KnowledgeList, knowledgeFile, knowledgePage, knowledgeSearch } from "./src/knowledge.js";
import { Instructions, type JobText } from "./src/instructions.js";
import { Improve } from "./src/improve.js";
import { Runs } from "./src/runs.js";
import { CHAT_RULES, Chats, EVENT_PAGE, PAGE, type BbEvent, type BbThread } from "./src/chats.js";
import { Usage } from "./src/usage.js";
import { readClaudeLimits, readGrokCalls, readGrokLimits, readServices, type LimitRead } from "./src/usage-sources.js";
import { CHIEF_EVENTS, Voice } from "./src/voice.js";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ANSWERED_PAGE } from "./src/limits.js";
import { answeredView, cardFull, cardView, chatLinks, eventView, problemView, taskDetail, taskSummary, tasksView, type InboxView, type JobsView, type Overview } from "./src/views.js";

export default async function plugin(bb: BbPluginApi) {
  // bb's data folder: this plugin's database lies in <data folder>/plugins/desk/.
  const db = bb.storage.database();
  const bbDir = dirname(dirname(dirname(db.name)));
  setBbDir(bbDir);
  const home = homedir();
  // The plugin's own folder, whether this runs from server.ts or from dist/server.js.
  const own = (path: string) => [".", ".."].map((up) => fileURLToPath(new URL(`${up}/${path}`, import.meta.url))).find((p) => existsSync(p)) ?? fileURLToPath(new URL(`./${path}`, import.meta.url));
  const ownParts = own("skills/desk-cards/parts");
  const settings = bb.settings.define({
    tellAgents: { type: "boolean", label: "Tell every agent about Desk (what it is for and its commands). `bb desk setup` turns it on.", default: false },
    agentNotes: { type: "string", label: "Your own words for your agents: a Markdown file whose text they get after Desk's own, for example how you use Desk and how you like your cards (absolute path; empty: none)", default: "" },
    chief: { type: "string", label: "The chief's chat, thr_… (answers go here when no other chat is responsible). `bb desk setup` sets it.", default: "" },
    memoryDir: { type: "string", label: "Notes folder (Knowledge): Markdown files, in folders", default: join(home, "memory") },
    rulesFile: { type: "string", label: "The chief's rules file, usually the CLAUDE.md or AGENTS.md of its folder (Knowledge; empty: not shown)", default: "" },
    skillsDir: { type: "string", label: "Your skills folder (Knowledge)", default: join(bbDir, "skills") },
    chiefMemoryDir: { type: "string", label: "A memory folder of the chief's own (Knowledge; empty: not shown)", default: "" },
    skillsProject: { type: "string", label: "Project whose skills Knowledge lists (bb skill list)", default: "proj_personal" },
    hookSettings: { type: "string", label: "Claude Code settings whose hooks add text to messages (Knowledge; one file per line)", default: join(home, ".claude", "settings.json") },
    projectRules: { type: "string", label: "Projects whose rule files Knowledge shows (one per line: name|folder|more files, separated by commas)", default: "" },
    jobScripts: { type: "string", label: "Folder with the scripts of the regular jobs (Knowledge)", default: join(bbDir, "plugins", "automations", "scripts") },
    partsDir: { type: "string", label: "Your own parts for drawn cards, one .md file each (besides those Desk brings; the skill desk-cards)", default: join(bbDir, "desk-parts") },
    leaveOut: { type: "string", label: "Chats whose folder has one of these words in its path are left out of Knowledge, such as those of a test copy (one per line)", default: "" },
    hideNames: { type: "string", label: "Private names Knowledge hides besides keys and passwords: how they begin (one per line)", default: "" },
    voiceTask: { type: "string", label: "Title of the task whose chat is told about problems of the voice app Dictate & Delegate (none with that title: the chief)", default: "Voice app" },
    recentDays: { type: "number", label: "Chat tab: days a chat stays in Recent after you wrote in it or it had something for you", default: CHAT_RULES.recentDays },
    helperHours: { type: "number", label: "Cleanup: hours after which a finished helper chat you never wrote in may be archived", default: CHAT_RULES.helperHours },
    quietDays: { type: "number", label: "Cleanup: days of quiet after which a chat you wrote in may be archived", default: CHAT_RULES.quietDays },
    claudeSessions: { type: "string", label: "Claude Code's session files (Usage)", default: join(home, ".claude", "projects") },
    grokHome: { type: "string", label: "Grok Build's folder (Usage)", default: join(home, ".grok") },
    usageCall: { type: "boolean", label: "Usage: when bb can't read how full Claude's limits are, let Claude Code make one tiny call to find out (about 1,000 tokens of the smallest model, at most every 5 minutes, only while chats use Claude)", default: false },
    usageCallModel: { type: "string", label: "Usage: the model for that call", default: "claude-haiku-5-5" },
    usageKeyFiles: { type: "string", label: "Usage: files with the keys of pay-per-use services (one per line, NAME=key inside; OPENROUTER_API_KEY and ELEVENLABS_API_KEY can be asked what was spent)", default: "" },
    childModel: { type: "string", label: "Model for a new chat, one you start or one started with a task (empty: bb's default)", default: "" },
    childReasoning: { type: "string", label: "Reasoning level for those chats (empty: bb's default)", default: "" },
    childPermission: { type: "string", label: "Permission mode for those chats (empty: bb's default)", default: "" },
    childTier: { type: "string", label: "Service tier for those chats (empty: bb's default)", default: "" },
    childProvider: { type: "string", label: "Provider for those chats (empty: bb's default)", default: "" },
    apartProviders: { type: "string", label: "Providers whose chats get an empty folder of their own, without the chief's rules and your own words for agents, when started from Desk (one per line: provider id|permission mode|models that start like all others, separated by commas; the last two may be left out)", default: "" },
    reconcile: { type: "boolean", label: "Every 10 minutes, hand tasks and cards of archived or missing chats to the chief (off only on a test copy whose chats don't exist)", default: true },
  });
  let cfg = await settings.get();
  settings.onChange((next) => {
    cfg = { ...cfg, ...(next as typeof cfg) };
  });
  const deskSettings = (): Settings => ({ chief: cfg.chief.trim(), childModel: cfg.childModel, childReasoning: cfg.childReasoning, childPermission: cfg.childPermission, childTier: cfg.childTier, childProvider: cfg.childProvider, apart: readApart(cfg.apartProviders) });
  const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);
  const instructions = new Instructions(() => ({
    sessionsDir: cfg.claudeSessions,
    skipSessions: lines(cfg.leaveOut),
    hideNames: lines(cfg.hideNames),
    addons: async () => {
      const r = (await bb.sdk.plugins.list()) as unknown as { plugins?: Record<string, unknown>[] } | Record<string, unknown>[];
      return (Array.isArray(r) ? r : (r.plugins ?? [])).filter((p) => p.status === "running").map((p) => ({ id: String(p.id), name: String(p.name ?? p.id) }));
    },
    hookSettings: lines(cfg.hookSettings),
    jobs: async () => {
      const r = (await bb.sdk.plugins.callRpc({ pluginId: "automations", method: "automations_overview", input: null, outputSchema: z.any() })) as { automations?: { automation: JobText }[] };
      return (r.automations ?? []).map((x) => x.automation);
    },
    scriptsDir: cfg.jobScripts,
    projects: lines(cfg.projectRules).map((l) => {
      const [name = "", dir = "", files = ""] = l.split("|").map((x) => x.trim());
      return { name, dir, files: files.split(",").map((x) => x.trim()).filter(Boolean) };
    }),
    // Hidden folders inside the notes aren't in the list of notes.
    shownElsewhere: (p) => p.startsWith(`${cfg.memoryDir}/`) && !p.slice(cfg.memoryDir.length).includes("/."),
  }));
  const roots = () => ({
    instructions,
    memoryDir: cfg.memoryDir,
    rulesFile: cfg.rulesFile,
    skillsDir: cfg.skillsDir,
    chiefMemoryDir: cfg.chiefMemoryDir || undefined,
    // Every skill agents get (the user's own, bb's, its plugins'), as bb lists them for the Personal project.
    listSkills: async () => {
      const r = (await bb.sdk.skills.list({ projectId: cfg.skillsProject || "proj_personal", environmentId: null })) as unknown as { skills?: { name?: string; filePath?: string; scope?: string }[] } | { name?: string; filePath?: string; scope?: string }[];
      const list = Array.isArray(r) ? r : (r.skills ?? []);
      return list.filter((x) => x.filePath).map((x) => ({ name: String(x.name ?? basenameOf(x.filePath!)), filePath: x.filePath!, scope: String(x.scope ?? "") }));
    },
  });
  const knowledge = new KnowledgeList(roots, () => {
    try {
      bb.realtime.publish("knowledge-changed", { at: Date.now() });
    } catch {
      /* the app also reads again on its own */
    }
  });
  // Ready before the user opens the tab. If this fails, opening the tab reads again and shows the reason.
  void knowledge.get().catch((e) => bb.log.warn(`Knowledge couldn't be read ahead: ${(e as Error).message}`));
  const basenameOf = (p: string) => p.split("/").slice(-2, -1)[0] ?? p;

  const store = new Store(db, (d, statements) => bb.storage.migrate(d, statements));

  const changed = () => {
    try {
      bb.realtime.publish("desk-changed", { at: Date.now() });
    } catch {
      /* the app also refreshes on its own */
    }
  };

  const toInfo = (t: Record<string, unknown>): ThreadInfo => ({
    id: String(t.id),
    title: (t.title as string | null) ?? null,
    status: String(t.status ?? ""),
    parentThreadId: (t.parentThreadId as string | null) ?? null,
    projectId: String(t.projectId ?? ""),
    environmentId: (t.environmentId as string | null) ?? null,
    archivedAt: (t.archivedAt as number | null) ?? null,
    deletedAt: (t.deletedAt as number | null) ?? null,
    originPluginId: (t.originPluginId as string | null) ?? null,
    updatedAt: t.updatedAt as number | undefined,
    statusChangedAt: t.experimental_statusChangedAt as number | undefined,
  });
  const api: Bb = {
    async thread(id) {
      try {
        const r = (await bb.sdk.threads.get({ threadId: id })) as unknown as Record<string, unknown>;
        const t = (r && typeof r === "object" && "thread" in r && r.thread ? r.thread : r) as Record<string, unknown>;
        return t?.id ? toInfo(t) : null;
      } catch (e) {
        // "Gone" only on bb's own answer for exactly that: HTTP 404 with code thread_not_found. Anything else
        // (a restart, a wrong route, a timeout) throws, and callers fail visibly or retry instead of handing over.
        if (e instanceof BbHttpError && e.status === 404 && e.code === "thread_not_found") return null;
        throw e;
      }
    },
    async send(threadId, text) {
      // bb gets 30 s. No answer in time, or a broken connection mid-request, means "may have arrived" (Unsure),
      // never "failed": a second answer must not follow one that may have reached the chat.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Unsure("no answer from bb within 30 s")), 30_000);
      });
      try {
        const r = (await Promise.race([bb.sdk.threads.send({ threadId, input: [{ type: "text", text, mentions: [] }], mode: "queue-if-active" } as never), timeout])) as { delivery?: string };
        return r?.delivery === "queued" ? "queued" : "sent";
      } catch (e) {
        if (e instanceof Unsure) throw e;
        const m = e instanceof Error ? e.message : String(e);
        if (/ECONNRESET|socket hang up|EPIPE|aborted|timed? ?out/i.test(m)) throw new Unsure(m);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    },
    async spawn(a) {
      const r = (await bb.sdk.threads.spawn({
        projectId: a.projectId,
        prompt: a.prompt,
        title: a.title,
        ...(a.parentThreadId ? { parentThreadId: a.parentThreadId } : {}),
        environment: a.environmentId ? { type: "reuse", environmentId: a.environmentId } : { type: "project-default" },
        ...(a.providerId ? { providerId: a.providerId } : {}),
        ...(a.model ? { model: a.model } : {}),
        ...(a.reasoningLevel ? { reasoningLevel: a.reasoningLevel } : {}),
        ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
        ...(a.serviceTier ? { serviceTier: a.serviceTier } : {}),
        ...(a.taskId || a.skipInherit || a.apart ? { pluginMetadata: { ...(a.apart ? { apart: true } : {}), ...(a.taskId ? { task: a.taskId } : {}), ...(a.skipInherit ? { skipInherit: true } : {}) } } : {}),
      } as never)) as unknown as Record<string, unknown>;
      const t = (r && "thread" in r && r.thread ? r.thread : r) as Record<string, unknown>;
      if (!t?.id) throw new Error(`bb didn't return the new chat's id (${JSON.stringify(r).slice(0, 200)})`);
      return String(t.id);
    },
    async ownFolder(name) {
      return (await bb.sdk.environments.experimental_create({ projectId: PERSONAL_PROJECT, name: name.slice(0, 80), hold: "user", wait: true })).id;
    },
    async dropFolder(environmentId) {
      await bb.sdk.environments.delete({ environmentId });
    },
    async modes(providerId) {
      return (await bb.sdk.providers.list()).find((p) => p.id === providerId)?.capabilities.permissionModes ?? [];
    },
    async timeline(threadId, older) {
      const r = (await bb.sdk.threads.timeline({ threadId, segmentLimit: 12, deferContent: true, ...(older ? { beforeAnchorId: older.anchorId, beforeAnchorSeq: older.anchorSeq } : {}) } as never)) as unknown as { rows?: TimelineRow[]; timelinePage?: { olderCursor?: { anchorId: string; anchorSeq: number } | null } };
      return { rows: r.rows ?? [], older: r.timelinePage?.olderCursor ?? null };
    },
    async queued(threadId) {
      const r = (await bb.sdk.threads.queue.list()) as unknown;
      if (!Array.isArray(r)) throw new Error("bb's queue list has another form than Desk knows");
      return (r as Record<string, unknown>[]).filter((x) => x.threadId === threadId).map((x) => ((x.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("\n"));
    },
    async lastError(threadId) {
      const r = (await bb.sdk.threads.events.list({ threadId, order: "desc", limit: 1, types: ["provider/error", "system/error"] } as never)) as unknown;
      const e = (Array.isArray(r) ? r : ((r as { events?: unknown[] }).events ?? []))[0] as { data?: { detail?: unknown; message?: unknown } } | undefined;
      const m = e?.data?.detail ?? e?.data?.message;
      return typeof m === "string" && m.trim() ? m.trim().split("\n")[0]!.replace(/^(.{160}).+$/, "$1…") : null;
    },
    async automations() {
      const r = (await bb.sdk.plugins.callRpc({ pluginId: "automations", method: "automations_overview", input: null, outputSchema: z.any() })) as { automations?: { automation: Automation }[] };
      return (r.automations ?? []).map((x) => x.automation);
    },
    async runs(projectId, automationId) {
      const r = (await bb.sdk.plugins.callRpc({ pluginId: "automations", method: "automations_runs", input: { projectId, automationId }, outputSchema: z.any() })) as { runs?: AutomationRun[] };
      return r.runs ?? [];
    },
    changed,
  };
  const desk = new Desk(store, api, deskSettings);

  // ---------------------------------------------------------------- the index of chats, and usage
  const rowsOf = (r: unknown) => (Array.isArray(r) ? r : ((r as { threads?: unknown[] }).threads ?? [])) as Record<string, unknown>[];
  const bbThread = (t: Record<string, unknown>): BbThread => ({
    id: String(t.id), title: (t.title as string | null) ?? null, titleFallback: (t.titleFallback as string | null) ?? null, parentThreadId: (t.parentThreadId as string | null) ?? null, originPluginId: (t.originPluginId as string | null) ?? null,
    visibility: String(t.visibility ?? "visible"), status: String(t.status ?? ""), createdAt: Number(t.createdAt), updatedAt: Number(t.updatedAt ?? t.createdAt), archivedAt: (t.archivedAt as number | null) ?? null, deletedAt: (t.deletedAt as number | null) ?? null,
    hasPendingInteraction: !!t.hasPendingInteraction, queuedWork: (t.queuedWork as string | null) ?? null, background: Object.values((t.activity ?? {}) as Record<string, unknown>).reduce<number>((s, v) => s + (Number(v) || 0), 0),
  });
  const soon = <T>(p: Promise<T>, what: string, ms = 30_000): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([p, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`bb didn't answer within ${ms / 1000} s (${what})`)), ms)))]).finally(() => clearTimeout(timer));
  };
  const chatRules = () => {
    const n = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
    return { recentDays: n(cfg.recentDays, CHAT_RULES.recentDays), helperHours: n(cfg.helperHours, CHAT_RULES.helperHours), quietDays: n(cfg.quietDays, CHAT_RULES.quietDays) };
  };
  const chats = new Chats(
    store,
    {
      list: async (archived, offset) => rowsOf(await soon(bb.sdk.threads.list({ archived, limit: PAGE, offset }), "its chats")).map(bbThread),
      byIds: async (ids) => rowsOf(await soon(bb.sdk.threads.list({ limit: PAGE, threadIds: ids, archived: "all" } as never), "its chats")).map(bbThread),
      events: async (threadId, afterSeq) => {
        const r = (await soon(bb.sdk.threads.events.list({ threadId, afterSeq, order: "asc", limit: EVENT_PAGE, types: ["client/turn/requested", "turn/completed", "thread/identity"] }), "a chat's messages")) as unknown;
        const list = (Array.isArray(r) ? r : ((r as { events?: unknown[] }).events ?? [])) as Record<string, unknown>[];
        return list.map((e): BbEvent => ({ seq: Number(e.seq), type: String(e.type), createdAt: Number(e.createdAt), data: (e.data ?? {}) as Record<string, unknown> }));
      },
    },
    () => changed(),
    chatRules,
  );
  /** Before the chats are read: which waiting messages have a send time. On its own, so a failure stays here. */
  async function noteScheduled() {
    try {
      const r = (await soon(bb.sdk.threads.queue.list(), "its queue")) as unknown;
      if (!Array.isArray(r)) throw new Error("bb's queue list has another form than Desk knows");
      chats.noteScheduled((r as Record<string, unknown>[]).map((q) => ({ id: String(q.id), threadId: String(q.threadId), sendAt: typeof q.sendAt === "number" ? q.sendAt : null, texts: ((q.content ?? []) as { text?: string }[]).map((c) => c.text ?? "") })));
      store.resolve("queue-read");
    } catch (e) {
      store.problem("queue-read", "Desk can't see which messages are scheduled", `${e instanceof Error ? e.message : String(e)}\nUntil it can, a scheduled message that arrives in a chat may be shown as written by you. Desk tries again every minute.`);
      changed();
    }
  }
  const voice = new Voice(store, Date.now, () => cfg.voiceTask);
  const chiefEvents = async (threadId: string, afterSeq: number) => {
    const r = (await soon(bb.sdk.threads.events.list({ threadId, afterSeq, order: "asc", limit: EVENT_PAGE, types: [...CHIEF_EVENTS] }), "the chief's turns")) as unknown;
    const list = (Array.isArray(r) ? r : ((r as { events?: unknown[] }).events ?? [])) as Record<string, unknown>[];
    return list.map((e) => ({ seq: Number(e.seq), type: String(e.type), createdAt: Number(e.createdAt), turnId: ((e.scope as { turnId?: string } | undefined)?.turnId ?? null) as string | null, data: (e.data ?? {}) as Record<string, unknown> }));
  };
  /** What bb itself knows of Claude's limits (its provider-usage contract); null when this sign-in can't be asked. */
  const claudeLimitsViaBb = async (): Promise<LimitRead | null> => {
    const call = (method: string, input: unknown) => soon(bb.sdk.plugins.callRpc({ pluginId: "provider-claude-code", method: `provider-usage.v1.${method}`, input, outputSchema: z.any() } as never), "Claude's limits") as Promise<any>;
    const { resources } = (await call("listResources", {})) as { resources?: { id: string }[] };
    for (const x of resources ?? []) {
      const got = (await call("getResource", { resourceId: x.id, refresh: true })) as { usage?: any };
      const u = got.usage ?? got;
      if (u?.status !== "ok") continue;
      const w = (u.windows as { kind: string; usedPercent: number; resetsAt: string | null; model: string | null }[]).filter((v) => !v.model && (v.kind === "five-hour" || v.kind === "weekly"));
      if (w.length) return w.map((v) => ({ kind: v.kind === "weekly" ? "seven_day" : "five_hour", used: v.usedPercent / 100, resets: v.resetsAt ? Date.parse(v.resetsAt) : null, at: Date.now() }));
    }
    return null;
  };
  const usage = new Usage(store, () => ({
    root: cfg.claudeSessions,
    optional: cfg.claudeSessions === join(home, ".claude", "projects"),
    script: own("scripts/usage-scan.mjs"),
    grokCalls: (since) => readGrokCalls(cfg.grokHome, since),
    readers: (seenAt) => ({
      claude: () => readClaudeLimits(claudeLimitsViaBb, { on: cfg.usageCall, model: cfg.usageCallModel }),
      grok: () => readGrokLimits(cfg.grokHome, seenAt("grok") ?? 0),
    }),
    services: () => readServices(lines(cfg.usageKeyFiles)),
  }));
  usage.chief = () => deskSettings().chief;
  /** The voice app's part of the minute, on its own: whatever fails or hangs here is its own problem, never the minute
   *  check's (due dates, answers on cards). */
  async function voiceMinute() {
    try {
      voice.prune();
      if (await voice.tell((t) => (t ? desk.taskTarget(t) : Promise.resolve(desk.mustChief())), (to, text) => api.send(to, text))) changed();
      if (desk.chief && (await voice.readChief(desk.chief, chiefEvents))) changed();
      store.resolve("voice:minute");
    } catch (e) {
      bb.log.warn(`the voice app's part: ${String(e)}`);
      store.problem("voice:minute", "Desk's part for the voice app failed", `${e instanceof Error ? e.message : String(e)}\nThe rest of Desk isn't affected. Desk tries again every minute.`);
      changed();
    }
  }
  /** Every minute: which chats exist, then what is new in them. A failure shows in the Chat tab and under Problems. */
  let chatsBusy = false;
  async function syncChats() {
    if (chatsBusy) return;
    chatsBusy = true;
    try {
      await chats.syncList(cfg.reconcile);
      await chats.pump(40_000);
      const st = chats.state();
      if (st.failed) store.problem("chats:read", `${st.failed} chat${st.failed === 1 ? "" : "s"} couldn't be read for the Chat tab`, `${st.error}\nDesk tries again every minute.`);
      else store.resolve("chats:read");
      store.resolve("chats:list");
    } catch (e) {
      store.problem("chats:list", "The list of chats couldn't be brought up to date", `${e instanceof Error ? e.message : String(e)}\nDesk tries again every minute.`);
      changed();
    } finally {
      chatsBusy = false;
    }
  }
  const USAGE_PROBLEMS: Record<string, string> = {
    claude: "What the chats used of Claude couldn't be read", grok: "What the chats used of Grok couldn't be read",
    "limit:claude": "How full Claude's limits are couldn't be read", "limit:grok": "How full Grok's limit is couldn't be read", services: "What the pay-per-use services cost couldn't be read",
  };
  const readUsage = async () => {
    try {
      await usage.read();
      const failed = usage.failed();
      for (const [k, what] of Object.entries(USAGE_PROBLEMS)) {
        const why = failed.get(k);
        if (why) store.problem(`usage:${k}`, what, `${why}\nThe usage page shows it too. Desk tries again by itself.`);
        else store.resolve(`usage:${k}`);
      }
      store.resolve("usage");
      if (failed.size) changed();
    } catch (e) {
      store.problem("usage", "How much the chats used couldn't be read", e instanceof Error ? e.message : String(e));
      changed();
    }
  };

  /** `bb desk setup`: which chat is the chief, and that agents are told about Desk. */
  const setup = async (v: { chief?: string; tellAgents?: boolean; memoryDir?: string; rulesFile?: string }) => {
    if (v.chief !== undefined && !(await desk.usable(v.chief))) throw new Conflict(`Chat ${v.chief} doesn't exist or is archived, so it can't be the chief.`);
    cfg = { ...cfg, ...(await settings.experimental_set(v)) };
    if (desk.chief) store.resolve("chief-gone");
    changed();
    return { chief: cfg.chief || null, tellAgents: cfg.tellAgents, notes: cfg.memoryDir, rules: cfg.rulesFile || null, parts: cfg.partsDir };
  };
  bb.cli.register(deskCli(desk, async () => chats.old(deskSettings().chief, [new Improve(store).setting("chat"), (await bb.storage.kv.get<string>("lastChat")) ?? null].filter((x): x is string => !!x)), () => ({ dir: cfg.partsDir, parts: readParts(ownParts, cfg.partsDir) }), setup));

  // ---------------------------------------------------------------- the app's calls
  /** Store errors reach the app as plain messages (the app shows them in red). */
  const plain = async <T>(f: () => Promise<T> | T): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof Invalid || e instanceof NotFound || e instanceof Conflict || e instanceof PluginCliError) throw new Error(e.message);
      throw e;
    }
  };
  // A failure that says nothing went out frees the request id; any other failure is kept, so a retry never sends twice.
  const nothingWentOut = (e: unknown) => e instanceof Invalid || e instanceof NotFound || e instanceof Conflict || e instanceof PluginCliError;
  const tap = <T>(requestId: string | undefined, method: string, ref: string, fn: () => Promise<T> | T) =>
    plain(() => once(store, requestId, method, ref, async () => fn(), (e) => !nothingWentOut(e)));
  let jobsCache: JobsView | null = null;
  const readJobs = async (): Promise<JobsView> => {
    try {
      const { automations } = await desk.jobs();
      store.resolve("jobs-read");
      const failures = db.prepare(`SELECT run_id, automation_id, at, card_id FROM job_runs WHERE status = 'failed' ORDER BY at DESC`).all() as { run_id: string; automation_id: string; at: number; card_id: string | null }[];
      jobsCache = {
        jobs: automations.map((a) => {
          const taskId = store.jobTask(a.id);
          return {
            id: a.id,
            projectId: a.projectId,
            name: a.name,
            shortName: shortName(a.name),
            enabled: a.enabled,
            cron: a.trigger.cron ?? null,
            timezone: a.trigger.timezone ?? null,
            trigger: a.trigger.triggerType,
            nextRunAt: a.nextRunAt,
            lastRunAt: a.lastRunAt ?? desk.latestRunAt.get(a.id) ?? null,
            lastStatus: a.lastRunStatus,
            lastError: a.lastError,
            lastRunThreadId: a.lastRunThreadId,
            taskId,
            taskTitle: taskId ? (store.task(taskId)?.title ?? null) : null,
            failures: failures.filter((f) => f.automation_id === a.id).slice(0, 10).map((f) => ({ runId: f.run_id, at: f.at, cardId: f.card_id })),
          };
        }),
        error: null,
        readAt: Date.now(),
      };
      return jobsCache;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      store.problem("jobs-read", "Couldn't read the regular jobs from bb", m);
      changed();
      return { jobs: jobsCache?.jobs ?? [], error: `Couldn't read the regular jobs from bb: ${m}${jobsCache ? ` (showing what was read ${new Date(jobsCache.readAt).toLocaleTimeString()})` : ""}`, readAt: jobsCache?.readAt ?? 0 };
    }
  };

  bb.rpc.register(rpcContract, {
    overview: (): Overview => ({ counts: store.counts(), problems: store.problems().map(problemView), chief: deskSettings().chief, tellAgents: cfg.tellAgents, now: Date.now() }),
    inbox: () => store.inbox().map((c) => cardView(store, c, c.task)),
    inboxAll: () => store.db.transaction((): InboxView => ({ waiting: store.inbox().map((c) => cardView(store, c, c.task)), asked: store.asked().map((c) => cardView(store, c, c.task)), replies: store.newReplies().map((c) => answeredView(c, store.asks(c.id))), later: store.later().map((c) => cardView(store, c, c.task)) }))(),
    cardLater: ({ id, later, kept }) => plain(() => {
      const c = store.setLater(id, later, "user", kept);
      changed();
      return cardView(store, c);
    }),
    cardPlace: ({ id, before, why }) => plain(() => cardView(store, desk.userPlaces(id, before, why ?? null))),
    cardsAnswered: ({ before }) => store.answeredCards(before, ANSWERED_PAGE).map((c) => answeredView(c, store.asks(c.id))),
    card: ({ id, light }) => plain(() => cardFull(store, store.mustCard(id), light)),
    cardImage: ({ id, key }) => plain(() => {
      const i = store.cardImage(id, key);
      if (!i) throw new Error("This picture isn't stored with the card.");
      return { url: `data:${i.mime};base64,${Buffer.from(i.data).toString("base64")}` };
    }),
    screenSaved: ({ id }) => plain(() => ({ value: store.screenSaved(id) ?? null })),
    screenSave: ({ id, value }) => plain(() => {
      store.saveScreen(id, value);
      return { ok: true as const };
    }),
    hostFile: ({ path }) => plain(async () => {
      // A note or a page of the notes opens in Knowledge, where the user finds it again.
      const p = linkPath(path);
      const entry = p.startsWith(`${roots().memoryDir}/`) && /\.(md|html?)$/i.test(p) ? await knowledge.entry(p) : null;
      if (entry) return { path: p, name: entry.title, kind: "other" as const, size: 0, mtime: 0, knowledge: entry };
      return hostFile(path);
    }),
    cardUnsure: ({ id, arrived, requestId }) =>
      tap(requestId, "cardUnsure", requestRef(id, arrived), async () => {
        const c = store.resolveUnsure(id, arrived, "user");
        changed();
        return cardView(store, c);
      }),
    cardAnswer: ({ id, answer, requestId, drawing }) => tap(requestId, "cardAnswer", requestRef(id, answer), async () => cardView(store, await desk.answer(id, answer, { wait: false, drawing }))),
    cardAsk: ({ id, text, again, requestId }) => tap(requestId, "cardAsk", requestRef(id, text), async () => {
      await desk.askOnCard(id, text, { wait: false, again });
      return cardView(store, store.mustCard(id));
    }),
    cardSeen: ({ id }) => {
      store.markSeen(id);
      changed();
      return { ok: true as const };
    },
    pageSend: ({ id, text, requestId }) => tap(requestId, "pageSend", requestRef(id, text), async () => cardView(store, await desk.answer(id, { kind: "page", text }))),
    requestState: ({ requestId }) => requestState(store, requestId),
    pageSave: ({ id, value }) => plain(() => {
      store.savePage(id, value);
      return { ok: true as const };
    }),
    tasks: () => tasksView(store),
    task: ({ id }) => plain(() => taskDetail(store, store.mustTask(id))),
    taskCreate: ({ requestId, ...i }) => tap(requestId, "taskCreate", requestRef("new", i), () => {
      const t = store.createTask({ title: i.title, topic: i.topic ?? undefined, parent: i.parent ?? undefined, priority: i.priority, due: i.due ?? undefined, backOn: i.backOn ?? undefined, description: i.description ?? undefined, owner: i.owner ?? "you" }, "user");
      changed();
      return taskSummary(store, t);
    }),
    taskUpdate: ({ id, ...f }) => plain(() => {
      const r = store.updateTask(id, { title: f.title, topic: f.topic, priority: f.priority, due: f.due, backOn: f.backOn, responsible: f.responsible, ...(f.notes !== undefined ? { notes: f.notes } : {}) }, "user");
      changed();
      return taskSummary(store, r.task);
    }),
    taskHandOver: ({ id, owner, requestId }) => tap(requestId, "taskHandOver", requestRef(id, owner), () => desk.handOver(id, owner)),
    taskConfirm: ({ id }) => plain(() => {
      const t = store.mustTask(id);
      db.prepare(`UPDATE tasks SET confirmed_at = ? WHERE id = ?`).run(Date.now(), t.id);
      store.log("task", "You confirmed where it stands", "user", { task: t.id });
      changed();
      return taskSummary(store, store.mustTask(id));
    }),
    taskClose: ({ id, note }) => plain(() => {
      const r = store.closeTask(id, note ?? null, "user");
      changed();
      return taskSummary(store, r.task);
    }),
    taskReopen: ({ id }) => plain(() => {
      const t = store.reopenTask(id, "user");
      changed();
      return taskSummary(store, t);
    }),
    taskTell: ({ id, text, requestId }) => tap(requestId, "taskTell", requestRef(id, text), () => desk.tellTask(id, text)),
    jobs: () => readJobs(),
    chatCreate: ({ title, prompt, pick, requestId }) => tap(requestId, "chatCreate", requestRef("new-chat", { title: title ?? "", prompt, ...(pick ? { pick } : {}) }), () => desk.startChat({ title, prompt, pick })),
    chatDefaults: () => plain(async (): Promise<ChatDefaults> => {
      const s = deskSettings();
      const chief = s.chief ? await api.thread(s.chief) : null;
      const environmentId = chief?.environmentId ?? null;
      return { pick: await chatDefault(bb.sdk, s, { projectId: chief?.projectId ?? PERSONAL_PROJECT, environmentId }), environmentId, apart: s.apart };
    }),
    chatModel: ({ threadId }) => plain(() => chatModelName(bb.sdk, threadId)),
    chatLinks: () => chatLinks(store, deskSettings().chief),
    lastChat: async () => ({ threadId: ((await bb.storage.kv.get<string>("lastChat")) ?? null) as string | null }),
    chatList: ({ before }) => plain(() => {
      const p = store.problems().find((x) => x.key === "chats:list");
      return { ...chats.list(deskSettings().chief, before), listError: p?.detail ?? null };
    }),
    jobRuns: () => chats.runs(),
    chatSearch: ({ q, deep }) => plain(async () => {
      const chief = deskSettings().chief;
      if (!deep) return { rows: chats.search(q, chief) };
      const r = (await soon(bb.sdk.threads.search({ query: q, limitPerGroup: 20 } as never), "searching messages")) as unknown as Record<"active" | "archived", { results: { thread: { id: string }; matches: { text: string; sourceKind: string }[] }[] } | undefined>;
      const hits = [...(r.active?.results ?? []), ...(r.archived?.results ?? [])];
      const rows = new Map(chats.byIds(hits.map((h) => h.thread.id), chief).map((x) => [x.id, x]));
      return { rows: hits.flatMap((h) => { const row = rows.get(h.thread.id); const m = h.matches.find((x) => x.sourceKind.endsWith("message")); return row && m ? [{ ...row, about: { kind: "message", text: m.text.replace(/\s+/g, " ").slice(0, 240) } }] : []; }) };
    }),
    usage: (q) => plain(() => {
      // Reading goes on behind the answer; the page reads again when it is through.
      const at = usage.readAt();
      if (!at || Date.now() - at > 60_000) void readUsage().then(changed);
      return usage.view(q);
    }),
    claudeLimits: () => plain(() => usage.claude()),
    voice: ({ days }) => plain(() => voice.view(days)),
    voiceDeviceRemove: ({ device }) => plain(() => {
      const r = voice.remove(device);
      changed();
      return r;
    }),
    voiceEvents: (f) => plain(() => voice.events(f)),
    setLastChat: async ({ threadId, late }) => {
      if (late) bb.log.warn(`the last open chat was remembered late: ${late}`);
      await bb.storage.kv.set("lastChat", threadId);
      return { ok: true as const };
    },
    improve: () => new Improve(store).view(),
    evalRuns: () => new Runs(store).view(),
    evalMoment: ({ run, key }) => plain(() => new Runs(store).moment(run, key)),
    caseJudge: ({ id, verdict, seen, words, requestId }) =>
      tap(requestId, "caseJudge", requestRef(id, [verdict, seen, words ?? null]), async () => {
        const c = await new Improve(store).judge(id, verdict, words ?? null, seen, async (to, s) => {
          // An archived chat drops messages without a word: then the chief gets it.
          const target = (await desk.usable(to)) ? to : desk.mustChief();
          try {
            await api.send(target, s);
          } catch (e) {
            const m = e instanceof Error ? e.message : String(e);
            throw e instanceof Unsure ? new Unsure(`bb didn't confirm that the chat got it (${m}); it may have. Your answer isn't saved here: tap again to save it.`) : new Conflict(`The chat couldn't be told (${m}); nothing was saved.`);
          }
          return target;
        });
        changed();
        return { id: c.id, verdict: c.verdict };
      }),
    knowledge: (input) => knowledge.get(!!input?.fresh),
    knowledgeFile: ({ path }) => plain(() => knowledgeFile(roots(), path)),
    knowledgePage: ({ path }) => plain(() => knowledgePage(roots(), path)),
    knowledgeSearch: async ({ q }) => knowledgeSearch(await knowledge.get(), q, instructions),
    log: ({ task, before, limit }) => store.events({ task, before, limit: limit ?? 100 }).map(eventView),
    problems: ({ all }) => store.problems(all).map(problemView),
    problemDismiss: ({ id }) => {
      store.dismissProblem(id);
      changed();
      return { ok: true as const };
    },
  });

  // ---------------------------------------------------------------- bb's events: plain facts handled by code
  const safely = (what: string, f: () => Promise<unknown> | unknown) => {
    void (async () => {
      try {
        await f();
        store.resolve(`event:${what}`); // the same kind of event handled fine: the earlier failure is over
      } catch (e) {
        store.problem(`event:${what}`, `Desk couldn't handle: ${what}`, e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e));
        bb.log.error(`${what}: ${String(e)}`);
        changed();
      }
    })();
  };
  type Ev = { thread?: Record<string, unknown> };
  bb.events.on("thread.created", (e: Ev) => {
    const t = e.thread;
    if (t?.id)
      safely("a new chat inheriting its task", async () => {
        // A chat started by task start carries its task in Desk's metadata on the thread: linked to that task
        // directly, in one step (not first to the parent's task and then moved).
        const read = () => bb.sdk.threads.getPluginMetadata({ threadId: String(t.id), pluginId: "desk" });
        const meta = (await read().catch(() => new Promise((r) => setTimeout(r, 1500)).then(read)).catch(() => ({}))) as Record<string, unknown>;
        const how = linkForNewChat(meta);
        // A chat the user started themselves carries no task: the chief's chat is linked to whatever it works on, and that must not spread.
        if (how === "skip") return store.markOwnChat(String(t.id));
        if (typeof how === "object") {
          const seeded = store.task(how.task);
          if (seeded) {
            store.linkChat(String(t.id), seeded.id, "start", "desk", true);
            changed();
            return seeded;
          }
        }
        return desk.inherit(String(t.id), (t.parentThreadId as string | null) ?? null);
      });
  });
  bb.events.on("thread.archived", (e: Ev) => {
    if (e.thread?.id) safely("an archived chat handing its tasks to the chief", () => desk.chatGone(String(e.thread!.id), "archived"));
  });
  bb.events.on("thread.deleted", (e: Ev) => {
    if (e.thread?.id) safely("a deleted chat handing its tasks to the chief", () => desk.chatGone(String(e.thread!.id), "deleted"));
  });
  bb.events.on("thread.unarchived", (e: Ev) => {
    if (e.thread?.id === deskSettings().chief) {
      store.resolve("chief-gone");
      changed();
    }
  });
  // Something new in a chat: read it soon (at most every 20 s while it works, and once more when it stops).
  const lastRead = new Map<string, number>();
  const newIn = (t: Record<string, unknown> | undefined, gap: number) => {
    if (!t?.id) return;
    const id = String(t.id);
    chats.upsert(bbThread(t));
    chats.touch(id);
    if (Date.now() - (lastRead.get(id) ?? 0) < gap) return;
    lastRead.set(id, Date.now());
    void chats.scan(id).catch((e) => bb.log.warn(`reading chat ${id}: ${String(e)} (the minute check tries again)`));
  };
  bb.events.on("experimental_thread.events", (e: Ev) => newIn(e.thread, 20_000));
  bb.events.on("thread.idle", (e: Ev) => newIn(e.thread, 0));
  bb.events.on("thread.archived", (e: Ev) => {
    if (e.thread?.id) {
      chats.upsert(bbThread(e.thread));
      changed();
    }
  });
  bb.events.on("thread.unarchived", (e: Ev) => {
    if (e.thread?.id) {
      chats.upsert(bbThread(e.thread));
      changed();
    }
  });
  bb.events.on("thread.idle", (e: Ev) => {
    if (e.thread?.id) safely("reading a reply to what you wrote on a card", () => desk.collectAnswers(String(e.thread!.id)));
  });
  // Its chat stopped with an error or is gone: the card says so at once, not a minute later.
  bb.events.on("thread.failed", (e: Ev) => {
    if (e.thread?.id) safely("reading a reply to what you wrote on a card", () => desk.collectAnswers(String(e.thread!.id)));
  });
  bb.events.on("thread.archived", (e: Ev) => {
    if (e.thread?.id) safely("reading a reply to what you wrote on a card", () => desk.collectAnswers(String(e.thread!.id)));
  });

  // ---------------------------------------------------------------- the plugin's own schedule
  /** Every minute: dates that came become cards, answers missed by events are collected, stuck sends recover. */
  bb.background.schedule("desk-minute", "* * * * *", async () => {
    try {
      desk.dates();
      store.recoverSending(2 * 60_000).length && changed();
      store.recoverAsks(2 * 60_000).length && changed();
      desk.cutOffHandOvers();
      store.pruneRequests(7 * 24 * 3600_000);
      await desk.deliverNotifies();
      await desk.tellPlaces();
      await desk.collectAnswers();
      await reconcileChats();
      await checkAgentConfig();
      void noteScheduled().then(() => syncChats());
      void voiceMinute();
      // The chief's chat is back (unarchived, or another chief set): the problem is over.
      if (store.problems().some((p) => p.key === "chief-gone") && (await desk.usable(deskSettings().chief))) {
        store.resolve("chief-gone");
        changed();
      }
      store.resolve("schedule:minute");
    } catch (e) {
      store.problem("schedule:minute", "Desk's minute check failed (due dates, answers on cards)", e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e));
      changed();
      throw e;
    }
  });
  /** Every 10 minutes: what the chats used, so the Usage view opens with recent numbers. */
  bb.background.schedule("desk-usage", "*/10 * * * *", () => readUsage());
  // Also soon after a start: a first reading that a restart cut off goes on, instead of waiting for the next ten minutes.
  setTimeout(() => void readUsage().then(changed), 5000).unref();
  /** Every 5 minutes: failed job runs become cards. */
  bb.background.schedule("desk-jobs", "*/5 * * * *", async () => {
    const r = await readJobs();
    if (r.error) throw new Error(r.error);
  });

  /** bb rejects Desk's agent configuration (e.g. a skill it can't load) without telling the plugin: read bb's own
   *  status of Desk every minute, so agents getting nothing never looks fine. */
  async function checkAgentConfig() {
    try {
      const r = (await bb.sdk.plugins.list()) as unknown as { plugins?: Record<string, unknown>[] } | Record<string, unknown>[];
      const rows = Array.isArray(r) ? r : (r.plugins ?? []);
      const me = rows.find((p) => p.id === "desk");
      const detail = typeof me?.statusDetail === "string" ? me.statusDetail : "";
      if (cfg.tellAgents && /configure/i.test(detail)) {
        store.problem("agent-config", "Agents aren't getting Desk's instructions", `bb refused Desk's agent setup: ${detail}`);
        changed();
      } else store.resolve("agent-config");
      store.resolve("agent-config-read");
    } catch (e) {
      store.problem("agent-config-read", "Couldn't check whether agents get Desk's instructions", e instanceof Error ? e.message : String(e));
    }
  }

  /** Events can be missed (bb restarting, the plugin reloading): responsible chats that are archived hand over. */
  let lastReconcile = 0;
  async function reconcileChats() {
    if (!cfg.reconcile || Date.now() - lastReconcile < 10 * 60_000) return;
    lastReconcile = Date.now();
    const ids = new Set<string>();
    for (const t of store.tasks()) if (t.responsible) ids.add(t.responsible);
    for (const c of [...store.inbox(), ...store.asked(), ...store.later()]) if (c.responsible) ids.add(c.responsible);
    const list = [...ids];
    for (let i = 0; i < list.length; i += 200) {
      const r = (await bb.sdk.threads.list({ limit: 200, threadIds: list.slice(i, i + 200), archived: "all" } as never)) as unknown as Record<string, unknown>[] | { threads?: Record<string, unknown>[] };
      const rows = Array.isArray(r) ? r : (r.threads ?? []);
      const found = new Map(rows.map((t) => [String(t.id), t]));
      for (const id of list.slice(i, i + 200)) {
        const t = found.get(id);
        if (t && !t.archivedAt && !t.deletedAt) continue;
        // Not in the list, or marked archived: confirm with a direct lookup. Only a definite answer hands over;
        // a failed lookup (bb starting, a timeout) is a problem and is retried next round.
        let info: Awaited<ReturnType<Bb["thread"]>>;
        try {
          info = await api.thread(id);
        } catch (e) {
          store.problem(`reconcile:${id}`, `Couldn't check whether chat ${id} still exists`, `${e instanceof Error ? e.message : String(e)}\nNothing was handed over; Desk checks again in about a minute.`);
          lastReconcile = Date.now() - 9 * 60_000; // retry in about a minute
          continue;
        }
        store.resolve(`reconcile:${id}`);
        if (!info || info.deletedAt) await desk.chatGone(id, "deleted");
        else if (info.archivedAt) await desk.chatGone(id, "archived");
      }
    }
  }

  // ---------------------------------------------------------------- what agents are told
  const ownWords = new OwnWords(store, () => cfg.agentNotes);
  ownWords.text();
  bb.agents.configure((ctx) => {
    if (!cfg.tellAgents) return { tools: [], skills: [] };
    const threadId = ctx.thread.id;
    const apart = ctx.pluginMetadata.apart === true;
    let task = store.chatTask(threadId) ?? null;
    const seeded = typeof ctx.pluginMetadata.task === "string" ? store.task(ctx.pluginMetadata.task) : undefined;
    if (!task && seeded) task = seeded;
    if (!task && !apart && ctx.thread.parentThreadId) task = store.chatTask(ctx.thread.parentThreadId) ?? null;
    const responsibleFor = store.tasks().filter((t) => t.responsible === threadId).map((t) => ({ id: t.id, title: t.title }));
    return {
      tools: [],
      skills: ["desk", "desk-cards", "findings"],
      instructions: agentText({ chief: deskSettings().chief, thread: threadId, task, topic: task ? store.topicOf(task) : null, responsible: !!task && task.responsible === threadId, responsibleFor }) + (apart ? "" : ownWords.text()),
    };
  });

  // Start: sends interrupted by a restart are opened again, visibly.
  // Sends cut off by a restart become "unsure" after 2 minutes like any other (the minute job), never reopened.
}
