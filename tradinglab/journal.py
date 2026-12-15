"""Level 3 · journal and memory (spec section 8).

Every tracked tournament run is followed forward in simulation, day by day, from the last bar it saw:
what the backtest promised over those days versus what actually happened. The difference is the
*degradation*, and the next tournament penalises strategies that degrade a lot.
"""
from __future__ import annotations

from datetime import timedelta

import pandas as pd

from strategies import BY_NAME

from .registry import strategy_class

from .backtest import TRADING_DAYS, Costs, align, run_backtest

MIN_DAYS_FOR_PENALTY = 5
MAX_PENALTY = 20.0  # score points
PENALTY_PER_UNIT = 200.0  # 5 points of degradation (0.05) -> 10 score points


def promised_return(cagr: float, days: int) -> float:
    """What an annual rate promises over `days` trading days."""
    return (1 + cagr) ** (days / TRADING_DAYS) - 1


def degradation(promised: float, real: float) -> float:
    """Spec: promised by the backtest minus achieved in simulation. Positive = it did worse than promised."""
    return promised - real


def penalty(avg_degradation: float | None) -> float:
    if avg_degradation is None or avg_degradation <= 0:
        return 0.0
    return round(min(MAX_PENALTY, avg_degradation * PENALTY_PER_UNIT), 1)


def promised_cagr(result: dict) -> float:
    wf = result.get("walkForward")
    return float((wf or {}).get("metrics", result["metrics"]["outOfSample"])["cagr"])


def current_params(result: dict) -> dict:
    wf = result.get("walkForward")
    return dict((wf or {}).get("currentParams") or result["params"])


def forward(strategy, params: dict, bars: dict[str, pd.DataFrame], start: pd.Timestamp, costs: Costs) -> pd.Series:
    """Equity of `strategy` from the close of `start` onwards (first fill at the next open), from `costs.capital`."""
    opens, closes, traded = align(bars)
    cls = BY_NAME[strategy] if isinstance(strategy, str) else strategy
    w = cls(**params).weights(closes)  # causal: uses the full history only up to each day
    rows = closes.index >= start
    if not rows.any():
        return pd.Series(dtype=float)
    first = int(rows.argmax())
    if closes.index[first] > start and first > 0:
        first -= 1  # start at the last close the run had seen
    sl = slice(first, None)
    return run_backtest(opens.iloc[sl], closes.iloc[sl], w.iloc[sl], costs, traded.iloc[sl]).equity


def journal_rows(run: dict, bars: dict[str, pd.DataFrame], costs: Costs) -> list[dict]:
    """One row per (strategy, day) after the run: real and promised returns so far, and their gap."""
    start = pd.Timestamp(run["to"], tz="UTC")
    usable = {s: bars[s] for s in run["universe"] if s in bars and not bars[s].empty}
    out = []
    for r in run["results"]:
        eq = forward(strategy_class(r), current_params(r), usable, start, costs)
        cagr = promised_cagr(r)
        for days, (ts, v) in enumerate(eq.items()):
            if days == 0:
                continue
            real = float(v / eq.iloc[0] - 1)
            prom = promised_return(cagr, days)
            out.append({"run_id": run["id"], "strategy": r["name"], "day": ts.date(), "days": days,
                        "real": round(real, 6), "promised": round(prom, 6), "degradation": round(degradation(prom, real), 6)})
    return out


def update_journal(store, repo, now, costs: Costs | None = None) -> dict:
    """Recomputes the journal of every tracked run. Idempotent: rows are keyed by (run, strategy, day)."""
    costs = costs or Costs()
    runs = store.tracked_runs()
    symbols = sorted({s for r in runs for s in r["universe"]})
    start = now - timedelta(days=365 * 5 + 30)
    bars = {s: repo.read(s, "1d", start, now) for s in symbols}
    rows = [row for r in runs for row in journal_rows(r, bars, costs)]
    store.upsert_journal(rows)
    return {"runs": len(runs), "rows": len(rows)}


def summarize(latest: list[dict]) -> dict[str, dict]:
    """Per strategy: average degradation over its tracked runs (latest day of each, with enough days)."""
    by: dict[str, list[dict]] = {}
    for row in latest:
        if row["days"] >= MIN_DAYS_FOR_PENALTY:
            by.setdefault(row["strategy"], []).append(row)
    out = {}
    for name, rows in by.items():
        avg = sum(r["degradation"] for r in rows) / len(rows)
        out[name] = {"runs": len(rows), "avgDegradation": round(avg, 6), "penalty": penalty(avg)}
    return out
