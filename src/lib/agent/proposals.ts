import { AgentError, cleanAnswer, type ChatMessage } from "./llm";

/**
 * Phase 6: the agent proposes strategies as JSON in the closed formula language of tradinglab/formula.py.
 * Node only asks and parses; Python validates, evaluates and decides. Nothing here executes the proposals.
 */

export const DEFAULT_MAX_PROPOSALS = 5;

export function maxProposals(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.AGENT_MAX_PROPOSALS ?? DEFAULT_MAX_PROPOSALS);
  return Number.isInteger(n) ? Math.max(1, Math.min(20, n)) : DEFAULT_MAX_PROPOSALS;
}

export function thresholds(env: Record<string, string | undefined> = process.env) {
  const num = (v: string | undefined, d: number) => (v != null && Number.isFinite(Number(v)) ? Number(v) : d);
  return { minScore: num(env.PROPOSAL_MIN_SCORE, 50), minWfSharpe: num(env.PROPOSAL_MIN_WF_SHARPE, 0.5) };
}

/** Same list as FUNCTIONS in tradinglab/formula.py (tests/agent-proposals.test.ts keeps them in sync). */
export const OPERATORS = [
  ["sma(x, n)", "media simple de n sesiones"],
  ["ema(x, n)", "media exponencial de n sesiones"],
  ["rsi(x, n)", "RSI de Wilder (0–100)"],
  ["macd(x, rápida, lenta)", "línea MACD: ema rápida − ema lenta"],
  ["macd_signal(x, rápida, lenta, señal)", "señal del MACD"],
  ["bb_upper(x, n, k)", "banda de Bollinger superior: media + k desviaciones"],
  ["bb_lower(x, n, k)", "banda de Bollinger inferior: media − k desviaciones"],
  ["ret(x, n)", "rentabilidad de las últimas n sesiones (0.05 = 5 %)"],
  ["volatility(x, n)", "volatilidad anualizada de n sesiones (0.2 = 20 %)"],
  ["highest(x, n)", "máximo de las últimas n sesiones, incluida la de hoy (para rupturas: close > lag(highest(close, n), 1))"],
  ["lowest(x, n)", "mínimo de las últimas n sesiones, incluida la de hoy (para rupturas: close < lag(lowest(close, n), 1))"],
  ["zscore(x, n)", "desviaciones respecto a la media de n sesiones"],
  ["lag(x, n)", "valor de hace n sesiones"],
  ["rank(x)", "posición entre los activos del universo ese día (0 peor … 1 mejor)"],
  ["cross_above(a, b)", "verdadero el día que a cruza por encima de b"],
  ["cross_below(a, b)", "verdadero el día que a cruza por debajo de b"],
  ["abs(x)", "valor absoluto"],
  ["min(a, b)", "el menor de dos valores"],
  ["max(a, b)", "el mayor de dos valores"],
] as const;

export const LANGUAGE_RULES = `Lenguaje de fórmulas (lista cerrada; cualquier otra cosa se rechaza):
- Única serie: close (cierre diario de cada activo). No hay volumen, máximos ni mínimos intradía.
- Números (con punto decimal: 0.05), parámetros declarados en "params", + - * /, comparaciones < > <= >= == !=, and, or, not, paréntesis.
- Funciones:
${OPERATORS.map(([s, d]) => `  ${s}: ${d}`).join("\n")}
- Los parámetros se escriben por su nombre tal cual (fast), nunca como params.fast.
- Los periodos (n) y factores (k) deben ser un número o un parámetro, nunca una expresión. Periodos enteros entre 1 y 260.
- Máximo 400 caracteres por fórmula, 6 parámetros y 20 combinaciones en la rejilla.
Cómo se usa:
- "entry": condición para entrar en un activo. "exit": condición para salir (si es null, sale cuando entry deja de cumplirse).
- Se evalúa cada día al cierre para cada activo del universo; cada activo es una porción igual de la cartera, solo en largo; la orden se llena en la apertura siguiente con comisión y deslizamiento.
Ejemplo válido: {"name": "Tendencia con freno de RSI", "idea": "Dentro si la media de 20 está sobre la de 100 y el RSI no está sobrecomprado.", "entry": "sma(close, fast) > sma(close, slow) and rsi(close, 14) < 75", "exit": "sma(close, fast) < sma(close, slow)", "params": {"fast": 20, "slow": 100}, "grid": {"fast": [10, 20, 50], "slow": [100, 200]}}`;

export interface PastProposal { label: string; entry?: string; status: string; reasons: string[] }

export function buildProposalMessages(n: number, context: Record<string, unknown>, past: PastProposal[], th = thresholds()): ChatMessage[] {
  const system = `Eres un investigador cuantitativo del Trading Lab (simulación educativa con dinero ficticio).
Tu tarea: proponer ${n} estrategias NUEVAS de trading diario que tengan posibilidades reales de pasar el filtro, escritas en el lenguaje de fórmulas de abajo.

Cómo se juzgan (sobre 5 años de datos del universo):
- Se descalifica si la caída máxima supera el 20 % o hace menos de 20 operaciones.
- Walk-forward: elige parámetros de la rejilla con 2 años y examina los 6 meses siguientes, avanzando 6 meses. Debe ganar a SPY comprar y mantener en esas ventanas de examen.
- Además necesita una puntuación ≥ ${th.minScore} y un Sharpe en walk-forward ≥ ${th.minWfSharpe}.
- Ganar a SPY es difícil: busca ideas que reduzcan caídas (filtros de tendencia o volatilidad) o que roten hacia los activos fuertes (rank).

${LANGUAGE_RULES}

Reglas para tu respuesta:
- Ideas distintas entre sí y distintas de las ya probadas; aprende de los motivos de rechazo.
- Simples: como mucho 3 parámetros. La rejilla ("grid") con como mucho 20 combinaciones en total (por ejemplo 3 × 3 × 2 = 18) y que incluya el valor de "params". Nombre corto en español y una idea en español claro para un principiante.
- Responde SOLO con JSON, sin texto alrededor: {"proposals": [ ... ${n} objetos con name, idea, entry, exit, params, grid ... ]}`;

  const pastText = past.length
    ? past.map((p) => `- ${p.label} [${p.status}]${p.entry ? ` entry: ${p.entry}` : ""}${p.reasons.length ? ` · motivo: ${p.reasons.join(" ")}` : ""}`).join("\n")
    : "(ninguna todavía)";
  const user = `DATOS DE LA APP (último torneo, diario y cartera):\n${JSON.stringify(context)}\n\nPROPUESTAS ANTERIORES Y SU RESULTADO:\n${pastText}\n\nPropón ${n} estrategias nuevas.`;
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

/** Extracts the proposals array from the model's text; never more than `max`. */
export function parseProposals(text: string, max: number): Record<string, unknown>[] {
  const clean = cleanAnswer(text).replace(/```(?:json)?/gi, "");
  const start = clean.search(/[[{]/);
  const end = Math.max(clean.lastIndexOf("}"), clean.lastIndexOf("]"));
  let data: unknown = null;
  if (start >= 0 && end > start) {
    try { data = JSON.parse(clean.slice(start, end + 1)); } catch { data = null; }
  }
  const list = Array.isArray(data) ? data : (data as { proposals?: unknown } | null)?.proposals;
  if (!Array.isArray(list)) throw new AgentError("unavailable", "El agente no devolvió las propuestas en JSON válido. Vuelve a intentarlo.");
  const objects = list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
  if (!objects.length) throw new AgentError("unavailable", "El agente no devolvió ninguna propuesta.");
  return objects.slice(0, max);
}
