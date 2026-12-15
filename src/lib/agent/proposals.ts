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
  ["sma(x, n)", "simple average of n sessions"],
  ["ema(x, n)", "exponential average of n sessions"],
  ["rsi(x, n)", "Wilder's RSI (0–100)"],
  ["macd(x, fast, slow)", "MACD line: fast ema − slow ema"],
  ["macd_signal(x, fast, slow, signal)", "MACD signal line"],
  ["bb_upper(x, n, k)", "upper Bollinger band: average + k deviations"],
  ["bb_lower(x, n, k)", "lower Bollinger band: average − k deviations"],
  ["ret(x, n)", "return over the last n sessions (0.05 = 5%)"],
  ["volatility(x, n)", "annualized volatility of n sessions (0.2 = 20%)"],
  ["highest(x, n)", "highest of the last n sessions, today included (for breakouts: close > lag(highest(close, n), 1))"],
  ["lowest(x, n)", "lowest of the last n sessions, today included (for breakdowns: close < lag(lowest(close, n), 1))"],
  ["zscore(x, n)", "deviations from the n-session average"],
  ["lag(x, n)", "value n sessions ago"],
  ["rank(x)", "position among the universe's assets that day (0 worst … 1 best)"],
  ["cross_above(a, b)", "true on the day a crosses above b"],
  ["cross_below(a, b)", "true on the day a crosses below b"],
  ["abs(x)", "absolute value"],
  ["min(a, b)", "the smaller of two values"],
  ["max(a, b)", "the larger of two values"],
] as const;

export const LANGUAGE_RULES = `Formula language (closed list; anything else is rejected):
- Only series: close (daily close of each asset). No volume, no intraday highs or lows.
- Numbers (decimal point: 0.05), parameters declared in "params", + - * /, comparisons < > <= >= == !=, and, or, not, parentheses.
- Functions:
${OPERATORS.map(([s, d]) => `  ${s}: ${d}`).join("\n")}
- Parameters are written by name (fast), never as params.fast.
- Periods (n) and factors (k) must be a number or a parameter, never an expression. Integer periods between 1 and 260.
- At most 400 characters per formula, 6 parameters and 20 grid combinations.
How it is used:
- "entry": condition to be in an asset. "exit": condition to get out (if null, it exits when entry stops being true).
- Evaluated every day at the close for each asset in the universe; each asset is an equal slice of the portfolio, long only; orders fill at the next open with fee and slippage.
Valid example: {"name": "Trend with RSI brake", "idea": "In while the 20-day average is above the 100-day one and RSI is not overbought.", "entry": "sma(close, fast) > sma(close, slow) and rsi(close, 14) < 75", "exit": "sma(close, fast) < sma(close, slow)", "params": {"fast": 20, "slow": 100}, "grid": {"fast": [10, 20, 50], "slow": [100, 200]}}`;

export interface PastProposal { label: string; entry?: string; status: string; reasons: string[] }

export function buildProposalMessages(n: number, context: Record<string, unknown>, past: PastProposal[], th = thresholds()): ChatMessage[] {
  const system = `You are a quantitative researcher at the Trading Lab (an educational simulation with play money).
Your task: propose ${n} NEW daily trading strategies with a real chance of passing the filter, written in the formula language below.

How they are judged (on 5 years of data for the universe):
- Disqualified if max drawdown exceeds 20% or it makes fewer than 20 trades.
- Walk-forward: picks parameters from the grid on 2 years and tests the next 6 months, moving 6 months at a time. It must beat SPY buy-and-hold in those test windows.
- It also needs a score ≥ ${th.minScore} and a walk-forward Sharpe ≥ ${th.minWfSharpe}.
- Beating SPY is hard: look for ideas that cut drawdowns (trend or volatility filters) or rotate into strong assets (rank).

${LANGUAGE_RULES}

Rules for your answer:
- Ideas different from each other and from those already tried; learn from the rejection reasons.
- Simple: at most 3 parameters. A grid with at most 20 combinations in total (e.g. 3 × 3 × 2 = 18) that includes the value in "params". A short English name and an idea in plain English for a beginner.
- Answer ONLY with JSON, no text around it: {"proposals": [ ... ${n} objects with name, idea, entry, exit, params, grid ... ]}`;

  const pastText = past.length
    ? past.map((p) => `- ${p.label} [${p.status}]${p.entry ? ` entry: ${p.entry}` : ""}${p.reasons.length ? ` · reason: ${p.reasons.join(" ")}` : ""}`).join("\n")
    : "(none yet)";
  const user = `APP DATA (latest tournament, journal and portfolio):\n${JSON.stringify(context)}\n\nPREVIOUS PROPOSALS AND THEIR RESULT:\n${pastText}\n\nPropose ${n} new strategies.`;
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
  if (!Array.isArray(list)) throw new AgentError("unavailable", "The agent did not return the proposals as valid JSON. Try again.");
  const objects = list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
  if (!objects.length) throw new AgentError("unavailable", "The agent returned no proposals.");
  return objects.slice(0, max);
}
