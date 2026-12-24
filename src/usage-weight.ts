// How much a model call weighs. A token read again from the cache costs a provider a fraction of one it writes, so plain
// token counts say little about who used up a limit. No provider publishes how its limits count; the only official
// measure of what the kinds of tokens are worth against each other is the price list, so that is what Desk uses, and the
// page says so. Dollars per million tokens; only the proportions matter here, nobody is billed this.
// Source: Anthropic's price list as of 10 Dec 2026. Raise VERSION when it changes: every stored call is weighed again.
export const VERSION = 1;
type Price = { in: number; out: number; reread: number };
const PRICES: [RegExp, Price][] = [
  [/(fable|mythos)-5-[2-9]/, { in: 8, out: 40, reread: 0.2 }],
  [/(fable|mythos)-5-1/, { in: 10, out: 50, reread: 0.25 }],
  [/fable|mythos/, { in: 10, out: 50, reread: 1 }],
  [/opus-5-[5-9]/, { in: 4, out: 20, reread: 0.2 }],
  [/opus/, { in: 5, out: 25, reread: 0.5 }],
  [/sonnet-5-[5-9]/, { in: 2, out: 10, reread: 0.1 }],
  [/sonnet-5/, { in: 2, out: 10, reread: 0.2 }],
  [/sonnet/, { in: 3, out: 15, reread: 0.3 }],
  [/haiku-5/, { in: 0.1, out: 0.5, reread: 0.01 }],
  [/haiku/, { in: 1, out: 5, reread: 0.1 }],
];
export type Call = { model: string; fresh: number; reread: number; cached5m: number; cached1h: number; written: number };
/** null: a model Desk has no price for. It is counted in tokens and named on the page, never quietly weighed as zero. */
export function weigh(c: Call): number | null {
  const p = PRICES.find(([re]) => re.test(c.model))?.[1];
  if (!p) return null;
  // Haiku 5 costs five times as much for a prompt over 100,000 tokens.
  const k = /haiku-5/.test(c.model) && c.fresh + c.reread + c.cached5m + c.cached1h > 100_000 ? 5 : 1;
  return (k * (p.in * (c.fresh + 1.25 * c.cached5m + 2 * c.cached1h) + p.reread * c.reread + p.out * c.written)) / 1e6;
}
