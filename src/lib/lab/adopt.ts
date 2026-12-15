import type { StrategyResult } from "./types";

/**
 * Spec section 8: a strategy that does not beat SPY buy & hold out of sample cannot be adopted
 * (once walk-forward has run, "out of sample" means its stitched test windows),
 * and neither can a disqualified one. Returns the reason in Spanish, or null when it can be adopted.
 */
export function adoptionBlocker(result: StrategyResult | undefined): string | null {
  if (!result) return "That strategy is not in the latest tournament run.";
  if (result.disqualified.length) return `${result.label} is disqualified: ${result.disqualified.map(describeDisqualification).join(" and ")}.`;
  if (result.walkForward) {
    if (!result.beatsBenchmarkWf) return `${result.label} does not beat SPY (buy and hold) in the walk-forward test windows.`;
  } else if (!result.beatsBenchmarkOos) return `${result.label} does not beat SPY (buy and hold) out of sample.`;
  return null;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function describeDisqualification(d: { code: string; value: number; limit: number }): string {
  return d.code === "max_drawdown"
    ? `max drawdown ${pct(d.value)} (limit ${pct(d.limit)})`
    : `only ${d.value} trades (minimum ${d.limit})`;
}
