// Where Desk is, as a URL. Every screen has its own address under bb's route for the panel
// (/plugins/desk/desk/<subPath>?<search>), so the phone's back button, a reload and a link all work like in a real
// app: bb pushes one browser history entry per screen (useBbNavigate().toPluginPanel), back walks them.
//
//   inbox                      the Inbox (the card on screen is kept in the address: inbox/<cardId>, replaced, not pushed)
//   inbox/<cardId>/page        a card's page (Open)
//   chat/new                   a new chat (a child of the chief, if one is set)
//   chat/<threadId>            a chat
//   tasks                      the task list (?f=mine|agents|jobs: the filter, replaced, not pushed)
//   tasks/<taskId>             a task's screen
//   tasks/new[/<parentId>]     a new task (inside a task)
//   tasks/done                 the closed tasks
//   knowledge                  Knowledge
//   knowledge/<path…>          one file (?t=its title)
//
// Sheets and menus over a screen (?o=…) are a history entry of their own, so back closes them first.

export type Tab = "inbox" | "chat" | "tasks" | "knowledge" | "improve";
export const TAB_IDS: Tab[] = ["inbox", "chat", "tasks", "knowledge", "improve"];

export type Loc = {
  tab: Tab;
  /** Path segments after the tab, decoded. */
  rest: string[];
  /** Search params other than the overlay. */
  params: Record<string, string>;
  /** A sheet or menu open over the screen. */
  overlay: string | null;
};

export function parseLoc(subPath: string, search?: string): Loc | null {
  const segs = subPath
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  const tab = segs[0] as Tab | undefined;
  if (!tab || !TAB_IDS.includes(tab)) return null;
  const sp = new URLSearchParams(search ?? "");
  const params: Record<string, string> = {};
  let overlay: string | null = null;
  sp.forEach((v, k) => {
    if (k === "o") overlay = v || null;
    else params[k] = v;
  });
  return { tab, rest: segs.slice(1), params, overlay };
}

export function locPath(l: Loc): string {
  return [l.tab, ...l.rest].join("/");
}

export function locSearch(l: Loc): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(l.params).sort(([a], [b]) => a.localeCompare(b))) if (v) sp.set(k, v);
  if (l.overlay) sp.set("o", l.overlay);
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** One string per location, to compare two. */
export const locKey = (l: Loc) => locPath(l) + locSearch(l);

export const loc = (tab: Tab, rest: string[] = [], params: Record<string, string> = {}, overlay: string | null = null): Loc => ({ tab, rest, params, overlay });

export const withoutOverlay = (l: Loc): Loc => ({ ...l, overlay: null });

// ------------------------------------------------------------------ "Press back again to leave Desk"
// Under the first screen Desk shows, Desk keeps one extra history entry: the same screen marked ?leave=1. Back from
// the first screen lands on it; Desk then says "Press back again to leave Desk" and steps forward to the screen again.
// A second back within LEAVE_WINDOW_MS lands on it again and Desk goes on back, out of Desk.
export const LEAVE_WINDOW_MS = 2000;
export const isGuard = (l: Loc) => l.params.leave === "1";
export const guardOf = (l: Loc): Loc => ({ ...withoutOverlay(l), params: { ...l.params, leave: "1" } });
export const realOf = (l: Loc): Loc => {
  if (!isGuard(l)) return l;
  const { leave: _leave, ...params } = l.params;
  return { ...l, params };
};

// ------------------------------------------------------------------ the history Desk has seen in this browser tab
// bb's router numbers its history entries (history.state.idx). Desk notes which of its locations sits at which
// number, in this tab's sessionStorage (it survives a reload, like the browser's own history). That tells, before
// going back, whether the entry behind is still inside Desk (so the on-screen ‹ can use the browser's back) or is
// some other bb page (then ‹ goes up to the screen above instead, and never leaves Desk).

const HIST_KEY = "desk:history";
type Hist = Record<string, string>;

function readHist(): Hist {
  try {
    const raw = window.sessionStorage.getItem(HIST_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Hist) : {};
  } catch {
    return {};
  }
}

function writeHist(h: Hist) {
  try {
    window.sessionStorage.setItem(HIST_KEY, JSON.stringify(h));
  } catch {
    /* storage blocked: the on-screen ‹ then always goes up instead of back */
  }
}

/** bb's number for the current history entry, or null if bb's router doesn't give one. */
export function historyIndex(): number | null {
  const s = window.history.state as { idx?: unknown } | null;
  return s && typeof s.idx === "number" ? s.idx : null;
}

/** Notes that the current history entry shows `l`. Entries above it are gone from the browser's history. */
export function noteEntry(l: Loc) {
  const i = historyIndex();
  if (i === null) return;
  const h = readHist();
  for (const k of Object.keys(h)) if (Number(k) > i) delete h[k];
  h[String(i)] = locKey(l);
  writeHist(h);
  noteAhead(i, l);
}

/** Notes what entry `i` shows (the "press back again" entry, written by replacing the current one). */
export function noteAt(i: number, l: Loc) {
  const h = readHist();
  h[String(i)] = locKey(l);
  writeHist(h);
}

/**
 * Desk came on screen (opened from bb's menu, a link, back from another bb page, or a reload). If this entry isn't
 * one Desk noted, Desk was opened from elsewhere: whatever Desk noted for the entry behind is out of date (it now
 * holds the bb page Desk came from), so it is forgotten.
 */
export function noteArrival(l: Loc) {
  const i = historyIndex();
  if (i === null) return;
  const h = readHist();
  if (h[String(i)] !== locKey(l)) delete h[String(i - 1)];
  writeHist(h);
  forgetAhead(); // where bb went meanwhile isn't known
  noteEntry(l);
}

// What lies ahead after going back, for the Mac's › (ui/mac.tsx). The browser doesn't tell, so each entry is noted with
// bb's key for it: a known key means the user came back to that entry (what is above it is still there), a new key at the same
// or a lower number that it was replaced or not noted yet (still there too), anything else is a new screen, which ends what was ahead.
const AHEAD_KEY = "desk:ahead";
type Ahead = { at: number | null; entries: Record<string, [loc: string, key: string]> };
function readAhead(): Ahead {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(AHEAD_KEY) ?? "null") as Ahead | null;
    if (v && typeof v.entries === "object") return v;
  } catch {
    /* storage blocked: › stays grey */
  }
  return { at: null, entries: {} };
}
function writeAhead(a: Ahead) {
  try {
    window.sessionStorage.setItem(AHEAD_KEY, JSON.stringify(a));
  } catch {
    /* as above */
  }
}
const entryKey = () => String((window.history.state as { key?: unknown } | null)?.key ?? "");
function noteAhead(i: number, l: Loc) {
  const a = readAhead();
  const key = entryKey();
  // `at` may still be the entry the user came back from: bb's router can draw the screen before the listener below runs.
  const same = a.entries[i]?.[1] === key || (a.at !== null && i <= a.at);
  if (!same) for (const k of Object.keys(a.entries)) if (Number(k) > i) delete a.entries[k];
  a.entries[i] = [locKey(l), key];
  writeAhead({ at: i, entries: a.entries });
}
export const forgetAhead = () => writeAhead({ at: null, entries: {} });
if (typeof window !== "undefined") window.addEventListener("popstate", () => writeAhead({ ...readAhead(), at: historyIndex() }));

/** The Desk screen one entry ahead, or null: nothing there, not Desk's, or only a closed sheet. */
export function entryAhead(): Loc | null {
  const i = historyIndex();
  const a = readAhead();
  if (i === null || a.at !== i) return null;
  const l = a.entries[i + 1] ? keyLoc(a.entries[i + 1]![0]) : null;
  return l && !isGuard(l) && !l.overlay ? l : null;
}

/** The Desk location `n` entries back, if that entry is Desk's (and every entry between is too); else null. */
export function entryBack(n: number): Loc | null {
  const i = historyIndex();
  if (i === null || i - n < 0) return null;
  const h = readHist();
  for (let k = 1; k <= n; k++) if (!h[String(i - k)]) return null;
  const l = keyLoc(h[String(i - n)]!);
  // The "press back again" entry isn't a screen: the on-screen ‹ never goes back onto it.
  return l && !isGuard(l) ? l : null;
}

function keyLoc(key: string): Loc | null {
  const q = key.indexOf("?");
  return parseLoc(q >= 0 ? key.slice(0, q) : key, q >= 0 ? key.slice(q) : "");
}

/** Whether the entry right behind the current one is Desk's "press back again" entry. */
export function guardBehind(): boolean {
  const i = historyIndex();
  if (i === null) return false;
  const key = readHist()[String(i - 1)];
  const l = key ? keyLoc(key) : null;
  return !!l && isGuard(l);
}

/** Whether nothing Desk knows lies behind the current entry (Desk was opened here). */
export function nothingBehind(): boolean {
  const i = historyIndex();
  return i !== null && !readHist()[String(i - 1)];
}

/** How many entries back `target` sits (looking at most `max` back, through Desk's own entries only), or null. */
export function stepsBackTo(target: Loc, max = 30): number | null {
  const i = historyIndex();
  if (i === null) return null;
  const h = readHist();
  const want = locKey(target);
  for (let k = 1; k <= max && i - k >= 0; k++) {
    const key = h[String(i - k)];
    if (!key) return null;
    const l = keyLoc(key);
    if (!l || isGuard(l)) return null;
    if (key === want) return k;
  }
  return null;
}
