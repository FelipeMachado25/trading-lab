import type { StrategyResult } from "./types";

/**
 * Spec section 8: a strategy that does not beat SPY buy & hold out of sample cannot be adopted
 * (once walk-forward has run, "out of sample" means its stitched test windows),
 * and neither can a disqualified one. Returns the reason in Spanish, or null when it can be adopted.
 */
export function adoptionBlocker(result: StrategyResult | undefined): string | null {
  if (!result) return "Esa estrategia no está en la última ejecución del torneo.";
  if (result.disqualified.length) return `${result.label} está descalificada: ${result.disqualified.map(describeDisqualification).join(" y ")}.`;
  if (result.walkForward) {
    if (!result.beatsBenchmarkWf) return `${result.label} no supera a SPY (comprar y mantener) en las ventanas de prueba del walk-forward.`;
  } else if (!result.beatsBenchmarkOos) return `${result.label} no supera a SPY (comprar y mantener) fuera de muestra.`;
  return null;
}

const pct = (x: number) => `${(x * 100).toFixed(1).replace(".", ",")} %`;

export function describeDisqualification(d: { code: string; value: number; limit: number }): string {
  return d.code === "max_drawdown"
    ? `caída máxima del ${pct(d.value)} (límite ${pct(d.limit)})`
    : `solo ${d.value} operaciones (mínimo ${d.limit})`;
}
