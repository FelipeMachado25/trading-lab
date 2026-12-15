"""Level 1 tournament: every strategy over the whole universe, ranked, always against SPY buy & hold."""
from __future__ import annotations

import os
import time
from datetime import timedelta

import pandas as pd

from strategies import ALL
from strategies.builtin import BuyAndHold

from .backtest import Costs, align, disqualification, metrics, run_backtest, score, segment

YEARS = 5
IS_SPLIT = 0.70  # first 70 % in sample, last 30 % out of sample
MIN_BARS = 260  # a symbol needs about a year of history to take part
BENCHMARK = "SPY"
MAX_TRADES_STORED = 400


def costs_from_env() -> Costs:
    # Same rule as src/lib/paper/core.ts: a fixed USD fee; the older PAPER_COMMISSION_EUR is converted at 1.10.
    usd = os.environ.get("PAPER_COMMISSION_USD")
    return Costs(
        capital=float(os.environ.get("PAPER_STARTING_CASH", 1_000_000)),
        slippage=float(os.environ.get("PAPER_SLIPPAGE", 0.0005)),
        commission=float(usd) if usd else float(os.environ.get("PAPER_COMMISSION_EUR", 1)) * 1.10,
    )


def _curve(equity: pd.Series) -> list[list]:
    return [[ts.strftime("%Y-%m-%d"), round(float(v), 2)] for ts, v in equity.items()]


def segments(res, split_ts) -> dict:
    return {"full": metrics(res.equity, res.trades), "inSample": segment(res, None, split_ts), "outOfSample": segment(res, split_ts, None)}


def evaluate_strategy(strat, opens, closes, traded, costs: Costs, split_ts, bench_oos: float, deg: dict | None = None) -> dict:
    """One strategy on the tournament window: metrics, score (minus its degradation penalty) and verdict."""
    s0 = time.perf_counter()
    res = run_backtest(opens, closes, strat.weights(closes), costs, traded)
    m = segments(res, split_ts)
    disq = disqualification(m["full"])
    beats = m["outOfSample"]["totalReturn"] > bench_oos
    raw = score(m["full"])
    pen = deg["penalty"] if deg else 0.0
    out = {
        "name": strat.name, "label": strat.label, "description": strat.description, "params": strat.p,
        "metrics": m, "score": round(raw - pen, 1), "scoreRaw": raw, "penalty": pen,
        "degradation": deg, "disqualified": disq, "beatsBenchmarkOos": beats,
        "adoptable": not disq and beats,
        "equity": _curve(res.equity),
        "trades": [tr.to_json() for tr in res.trades[-MAX_TRADES_STORED:]],
        "seconds": round(time.perf_counter() - s0, 3),
    }
    formula = getattr(strat, "formula", None)
    if formula:
        out["formula"] = formula  # agent-proposed: the run carries its own definition (journal, walk-forward)
    return out


def run_tournament(bars: dict[str, pd.DataFrame], costs: Costs | None = None, strategies=None,
                   degradation: dict[str, dict] | None = None) -> dict:
    """`degradation`: per-strategy journal summary; strategies that degraded get fewer points (level 3)."""
    t0 = time.perf_counter()
    costs = costs or costs_from_env()
    strategies = strategies or [cls() for cls in ALL]

    usable = {s: b for s, b in bars.items() if len(b) >= MIN_BARS}
    skipped = sorted(set(bars) - set(usable))
    if BENCHMARK not in usable:
        raise ValueError("SPY data is required for the benchmark")
    opens, closes, traded = align(usable)
    start = closes.index[-1] - timedelta(days=365 * YEARS)
    keep = closes.index >= start
    opens, closes, traded = opens[keep], closes[keep], traded[keep]
    split_ts = closes.index[int(len(closes.index) * IS_SPLIT)]

    bench_res = run_backtest(opens[[BENCHMARK]], closes[[BENCHMARK]], BuyAndHold().weights(closes[[BENCHMARK]]), costs, traded[[BENCHMARK]])
    bench = {"name": "SPY", "label": "SPY comprar y mantener", "metrics": segments(bench_res, split_ts), "equity": _curve(bench_res.equity)}
    bench_oos = bench["metrics"]["outOfSample"]["totalReturn"]

    results = [evaluate_strategy(strat, opens, closes, traded, costs, split_ts, bench_oos, (degradation or {}).get(strat.name))
               for strat in strategies]

    results.sort(key=lambda r: (bool(r["disqualified"]), -r["score"]))
    for i, r in enumerate(results, 1):
        r["rank"] = i
    return {
        "universe": list(usable), "skipped": skipped,
        "from": closes.index[0].strftime("%Y-%m-%d"), "to": closes.index[-1].strftime("%Y-%m-%d"),
        "splitDate": split_ts.strftime("%Y-%m-%d"),
        "costs": {"capital": costs.capital, "slippage": costs.slippage, "commission": costs.commission},
        "benchmark": bench, "results": results, "seconds": round(time.perf_counter() - t0, 3),
    }
