// Words and numbers of the usage page.
export const UsageTitle = "Usage";
/** 1,234,567 → "1.2 M". */
export const tokens = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)} B` : v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)} M` : v >= 1e3 ? `${Math.round(v / 1e3)} k` : String(Math.round(v)));
export const percent = (part: number, whole: number) => {
  const p = whole > 0 ? (part / whole) * 100 : 0;
  return p === 0 ? "0%" : p < 1 ? "<1%" : `${Math.round(p)}%`;
};
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const day = (ms: number, long = false) => new Date(ms).toLocaleDateString("en-GB", long ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" });
const isToday = (ms: number, now: number) => new Date(ms).toDateString() === new Date(now).toDateString();
/** "03:00", or with the day when it isn't today. */
export const moment = (ms: number, now: number) => (isToday(ms, now) ? clock(ms) : `${day(ms, true)}, ${clock(ms)}`);
/** claude-opus-5-6 → "Opus 5.6", grok-4.7-build → "Grok 4.7". */
export const model = (m: string) => {
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(m);
  if (c) return `${c[1]![0]!.toUpperCase()}${c[1]!.slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ""}`;
  const g = /^grok-([\d.]+)/.exec(m);
  return g ? `Grok ${g[1]}` : m;
};
