"""Prompts of the discovery engine (English, like the UI)."""
from __future__ import annotations

import json

from tradinglab.formula import reference

LANGUAGE = f"""Formula language (closed list; anything else is rejected):
- Only series: close (daily close). Numbers with a decimal point (0.05), parameters from "params", + - * /, < > <= >= == !=, and, or, not, parentheses.
- Functions:
{reference()}
- Parameters are written by name (fast), never as params.fast.
- Periods (n) and factors (k): a number or a parameter, never an expression. Integer periods 1–260. Formulas ≤ 400 characters.
- "entry": condition to be in an asset; "exit": condition to get out (null = exit when entry stops being true).
- Each asset is an equal slice of the portfolio, long only; trades happen at the next open with fee and slippage.
- At most 3 parameters; "grid" with ≤ 20 combinations that includes the value in "params"."""

RULES = """How a signal is judged:
1. On the data before the last year: it can't drop more than 20% or make fewer than 20 trades; walk-forward
   (picks parameters on 2 years, tests 6 months, moves on) must beat SPY and clear the score and Sharpe threshold.
2. The last year is held out: it is used only at the end, with the parameters fixed, and must beat SPY by a margin.
3. The threshold rises as more signals are tested.
4. If it passes, it enters "trial" with 5% of the agent's portfolio; after 20 market days it is promoted if it beats SPY and doesn't degrade."""


def discover(n: int, history: dict, th: dict) -> list[dict]:
    explore = max(1, n - max(1, n // 2))
    system = f"""You are the quantitative researcher of the Trading Lab's discovery engine (an educational simulation).
Propose {n} NEW daily trading signals, different from each other and from those already tested.

You have the engine's MEMORY (what it learned from its own trials):
- "lessons": conclusions from previous trials. Respect them.
- "families": each family (the set of indicators a formula uses) with how often it was tested and how many passed.
- "exhaustedFamilies": FORBIDDEN. A proposal from these families is discarded without evaluation.
- "nearMisses": the formulas that came closest to SPY. You may mutate them.
- "winners": formulas that DO pass this same filter.

Required split:
- {n - explore} proposal(s): a variation of a "winner" or a "nearMiss" (other parameters, a filter added or
  removed, another period). Say in "idea" which one you start from and what you change.
- {explore} proposal(s): a family not in "families" or rarely tested, never an exhausted one.

{RULES}
Current threshold: score ≥ {th['minScore']}, walk-forward Sharpe ≥ {th['minWfSharpe']}, holdout margin over SPY > {th['minHoldoutExcess']:.4f}.

{LANGUAGE}

Answer ONLY with JSON: {{"proposals": [{{"name": "...", "idea": "...", "entry": "...", "exit": "... or null", "params": {{}}, "grid": {{}}}}]}}
A short name and an idea in plain English for a beginner."""
    return [{"role": "system", "content": system},
            {"role": "user", "content": "ENGINE MEMORY:\n" + json.dumps(history, ensure_ascii=False, default=str)}]


def improve(signal: dict, th: dict) -> list[dict]:
    system = f"""You are the quantitative researcher of the Trading Lab. Improve ONE active signal by proposing exactly
1 variation (of parameters or formula) that could do better or drop less while staying simple.

{RULES}
Current threshold: score ≥ {th['minScore']}, walk-forward Sharpe ≥ {th['minWfSharpe']}.

{LANGUAGE}

Answer ONLY with JSON: {{"name": "...", "idea": "...", "entry": "...", "exit": "... or null", "params": {{}}, "grid": {{}}}}"""
    return [{"role": "system", "content": system},
            {"role": "user", "content": "ACTIVE SIGNAL:\n" + json.dumps(signal, ensure_ascii=False)}]


def summarize(summary: dict) -> list[dict]:
    system = """Summarize in plain English, for a beginner, what the Trading Lab's discovery engine did today:
what it tested, what it promoted, what it retired and why, and how the agent's portfolio is doing against SPY. Max 180 words.
Use lists with "-" and bold with **text**. Don't give orders or investment advice: it is an educational simulation."""
    return [{"role": "system", "content": system}, {"role": "user", "content": json.dumps(summary, ensure_ascii=False)}]
