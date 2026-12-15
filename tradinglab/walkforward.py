"""Level 2 · walk-forward validation (spec section 8).

Rolling windows: choose parameters on 2 years (train), test them on the next 6 months (test),
move forward 6 months and repeat. Only the test windows are reported, stitched together.
"""
from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from .backtest import Costs, metrics, run_backtest, score

TRAIN = 504  # ~2 years of trading days
TEST = 126  # ~6 months
STEP = 126
MIN_LAST_TEST = 21  # a shorter final window is still reported if it has at least a month


@dataclass(frozen=True)
class Window:
    train_start: int
    train_end: int  # exclusive
    test_start: int
    test_end: int  # exclusive


def windows(n: int, train: int = TRAIN, test: int = TEST, step: int = STEP) -> list[Window]:
    out, s = [], 0
    while s + train + test <= n:
        out.append(Window(s, s + train, s + train, s + train + test))
        s += step
    if s + train < n and n - (s + train) >= MIN_LAST_TEST:
        out.append(Window(s, s + train, s + train, n))
    return out


def _slice(df: pd.DataFrame, a: int, b: int) -> pd.DataFrame:
    return df.iloc[a:b]


def walk_forward(strategy_cls, opens: pd.DataFrame, closes: pd.DataFrame, traded: pd.DataFrame, costs: Costs,
                 train: int = TRAIN, test: int = TEST) -> dict:
    n = len(closes)
    wins = windows(n, train, test, test)
    if not wins:
        raise ValueError("not enough history for walk-forward")

    # Weights are causal (tests/test_strategies.py::test_no_look_ahead), so computing them once on the
    # whole history gives exactly the values each window would have seen at that time.
    combos = strategy_cls.combos()
    weights = [strategy_cls(**p).weights(closes) for p in combos]

    def run(w: pd.DataFrame, a: int, b: int, capital: float):
        return run_backtest(_slice(opens, a, b), _slice(closes, a, b), _slice(w, a, b), Costs(capital, costs.slippage, costs.commission),
                            _slice(traded, a, b))

    def best_on(a: int, b: int) -> tuple[int, float]:
        scored = [(score(metrics(r.equity, r.trades)), -i, i) for i, w in enumerate(weights) for r in [run(w, a, b, costs.capital)]]
        s, _, i = max(scored)  # ties go to the earlier combo: the declared defaults come first
        return i, s

    curve: list[pd.Series] = []
    trades = []
    report = []
    equity = costs.capital
    for win in wins:
        i, train_score = best_on(win.train_start, win.train_end)
        # Start flat at the last training close: the first decision there fills at the first test open.
        res = run(weights[i], win.test_start - 1, win.test_end, equity)
        seg = res.equity.iloc[1:]
        test_return = float(seg.iloc[-1] / res.equity.iloc[0] - 1)
        equity = float(seg.iloc[-1])
        curve.append(seg)
        trades.extend(res.trades)
        idx = closes.index
        report.append({
            "train": [idx[win.train_start].strftime("%Y-%m-%d"), idx[win.train_end - 1].strftime("%Y-%m-%d")],
            "test": [idx[win.test_start].strftime("%Y-%m-%d"), idx[win.test_end - 1].strftime("%Y-%m-%d")],
            "params": combos[i], "trainScore": train_score, "testReturn": round(test_return, 6),
        })

    stitched = pd.concat([pd.Series([costs.capital], index=[closes.index[wins[0].test_start - 1]])] + curve)
    current, _ = best_on(max(0, n - train), n)  # what it would adopt today: best on the latest 2 years
    return {
        "windows": report,
        "metrics": metrics(stitched, trades),
        "currentParams": combos[current],
        "equity": [[ts.strftime("%Y-%m-%d"), round(float(v), 2)] for ts, v in stitched.items()],
        "testDays": int(sum(w.test_end - w.test_start for w in wins)),
    }
