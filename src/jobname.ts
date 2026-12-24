// A job run's name and which job it belongs to, from bb's own titles (used by the app and the server).
type Titled = { title?: string | null; titleFallback?: string | null; displayTitle?: string };
/** The automation a run belongs to: bb's run threads start with "[bb automation due:auto_…]". */
export function jobKey(t: Titled): string {
  const m = /\[bb automation due:([^\]\s]+)\]/.exec(`${t.titleFallback ?? ""} ${t.title ?? ""}`);
  return m?.[1] ?? `name:${jobName(t)}`;
}
/** The job's name as the user knows it: the run's title without the explanation in brackets. */
export function jobName(t: Titled): string {
  const raw = (t.title ?? t.displayTitle ?? t.titleFallback ?? "").replace(/\[bb automation due:[^\]]*\]\s*/, "").trim();
  return raw.replace(/\s*\(.*$/, "").trim() || raw || "A job";
}
