"""Validation of a proposed signal (step 5) without touching the reserved final year until the last exam.

The window is split into `dev` (everything but the last HOLDOUT_DAYS bars) and `holdout`:
- tournament metrics, score, disqualification and walk-forward (which chooses the parameters) see `dev` only;
- the reserved year is used once, with the parameters already fixed, as the final acceptance exam."""
from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from strategies.builtin import BuyAndHold
from tradinglab.backtest import Costs, metrics, run_backtest
from tradinglab.formula import formula_class
from tradinglab.tournament import BENCHMARK, IS_SPLIT, evaluate_strategy, segments
from tradinglab.walkforward import walk_forward

from .ic import information_coefficients
from .rules import HOLDOUT_DAYS, acceptance_reasons


@dataclass
class Context:
    opens: pd.DataFrame
    closes: pd.DataFrame
    traded: pd.DataFrame
    costs: Costs
    cut: int                 # first holdout row
    split_ts: pd.Timestamp   # in-sample / out-of-sample split inside dev
    spy_dev_oos: float
    spy_wf: float
    spy_hold: float

    def dev(self):
        return self.opens.iloc[: self.cut], self.closes.iloc[: self.cut], self.traded.iloc[: self.cut]


def build_context(opens, closes, traded, costs: Costs, holdout: int = HOLDOUT_DAYS) -> Context:
    if len(closes) < holdout + 700:
        raise ValueError("not enough history for discovery validation")
    cut = len(closes) - holdout
    o, c, t = opens.iloc[:cut], closes.iloc[:cut], traded.iloc[:cut]
    split_ts = c.index[int(len(c) * IS_SPLIT)]
    b = [BENCHMARK]
    spy_dev = run_backtest(o[b], c[b], BuyAndHold().weights(c[b]), costs, t[b])
    spy_wf = walk_forward(BuyAndHold, o[b], c[b], t[b], costs)["metrics"]["totalReturn"]
    spy_hold = float(closes[BENCHMARK].iloc[-1] / closes[BENCHMARK].iloc[cut - 1] - 1)
    return Context(opens, closes, traded, costs, cut, split_ts, segments(spy_dev, split_ts)["outOfSample"]["totalReturn"], spy_wf, spy_hold)


def holdout_exam(cls, params: dict, ctx: Context) -> dict:
    """Fixed parameters, start flat at the last dev close, trade through the reserved year."""
    w = cls(**params).weights(ctx.closes)  # causal: the dev rows equal what dev alone would give
    a = ctx.cut - 1
    res = run_backtest(ctx.opens.iloc[a:], ctx.closes.iloc[a:], w.iloc[a:], ctx.costs, ctx.traded.iloc[a:])
    m = metrics(res.equity, res.trades)
    return {"totalReturn": m["totalReturn"], "sharpe": m["sharpe"], "maxDrawdown": m["maxDrawdown"], "trades": m["trades"]}


def validate_signal(spec: dict, ctx: Context, th: dict) -> dict:
    cls = formula_class(spec, "candidate")
    o, c, t = ctx.dev()
    dev = evaluate_strategy(cls(), o, c, t, ctx.costs, ctx.split_ts, ctx.spy_dev_oos)
    wf = walk_forward(cls, o, c, t, ctx.costs)
    params = wf["currentParams"]
    ic = information_coefficients(cls(**params).weights(c), c)
    hold = holdout_exam(cls, params, ctx)
    reasons = acceptance_reasons(dev, wf, ctx.spy_wf, hold, ctx.spy_hold, th)
    return {
        "accepted": not reasons, "reasons": reasons, "params": params,
        "metrics": {
            "score": dev["score"], "dev": dev["metrics"]["full"], "disqualified": dev["disqualified"],
            "walkForward": wf["metrics"], "spyWalkForward": ctx.spy_wf,
            "holdout": hold, "spyHoldout": ctx.spy_hold, "ic": ic, "threshold": th,
            "devTo": c.index[-1].strftime("%Y-%m-%d"), "holdoutFrom": ctx.closes.index[ctx.cut].strftime("%Y-%m-%d"),
        },
    }
