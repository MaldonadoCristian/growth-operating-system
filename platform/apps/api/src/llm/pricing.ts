/** USD per million tokens, Claude API first-party list prices (checked 2026-12-12). */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-fable-5-2': { input: 8, output: 40 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
// A model we do not know (e.g. a server-side fallback target) is charged at the
// highest known price, so budgets err on the safe side.
const UNKNOWN = { input: 8, output: 40 };

export function priceOf(model: string): { input: number; output: number } {
  return PRICES[model] ?? UNKNOWN;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** 5-minute cache writes cost 1.25x input; cache reads cost 0.1x input. */
  cacheWriteTokens?: number;
  cacheReadTokens?: number;
  /** Server-side web searches, US$10 per 1,000. */
  webSearches?: number;
}

export function costUsd(model: string, usage: TokenUsage): number {
  const p = priceOf(model);
  const input = usage.inputTokens + 1.25 * (usage.cacheWriteTokens ?? 0) + 0.1 * (usage.cacheReadTokens ?? 0);
  const searches = (usage.webSearches ?? 0) * 0.01;
  return Number(((input * p.input + usage.outputTokens * p.output) / 1_000_000 + searches).toFixed(6));
}
