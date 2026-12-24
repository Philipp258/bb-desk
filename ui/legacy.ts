// Reply buttons and answer pages were drawn by the Stream plugin before Desk, which kept what was sent or saved in
// its own thread metadata (same keys). Desk reads both and writes its own, so marks from before the switch still
// show ("✓ Sent") and an option already sent can't be sent twice by mistake.
import type { useSdk } from "@get-bb/plugin-sdk/app";

type Sdk = ReturnType<typeof useSdk>;
type Meta = Record<string, unknown>;
const key = (m: unknown) => (m && typeof m === "object" ? `${(m as { at?: string }).at ?? ""}|${String((m as { text?: string }).text ?? "").slice(0, 40)}` : JSON.stringify(m));

/** Desk's metadata on the thread, with the Stream's under it (lists are joined, other values: Desk's wins). */
export async function readMerged(sdk: Sdk, threadId: string): Promise<Meta> {
  const [own, old] = await Promise.all([
    sdk.threads.getPluginMetadata({ threadId }) as Promise<Meta>,
    // The Stream may be disabled or gone; then there is nothing old to show.
    (sdk.threads.getPluginMetadata({ threadId, pluginId: "stream" }) as Promise<Meta>).catch(() => ({}) as Meta),
  ]);
  const out: Meta = { ...(old ?? {}) };
  for (const [k, v] of Object.entries(own ?? {})) {
    const o = out[k];
    if (Array.isArray(v) && (Array.isArray(o) || (o && typeof o === "object"))) {
      const all = [...(Array.isArray(o) ? o : [o]), ...v];
      const seen = new Set<string>();
      out[k] = all.filter((m) => (seen.has(key(m)) ? false : (seen.add(key(m)), true)));
    } else out[k] = v;
  }
  return out;
}
