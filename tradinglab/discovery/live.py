"""Live trial of a signal since it entered testing (step 1): real return vs SPY, degradation, drawdown."""
from __future__ import annotations

import pandas as pd

from tradinglab.backtest import Costs, run_backtest
from tradinglab.formula import formula_class
from tradinglab.journal import promised_return
from tradinglab.tournament import BENCHMARK


def live_trial(spec: dict, params: dict, start_day: str, promised_cagr: float, opens, closes, traded, costs: Costs) -> dict:
    """From the close of `start_day` (first fill at the next open) to the last close available."""
    start = pd.Timestamp(start_day, tz="UTC")
    rows = closes.index[closes.index.normalize() <= start]
    if not len(rows):
        return {"start": start_day, "days": 0, "ret": 0.0, "spyRet": 0.0, "promised": 0.0, "degradation": 0.0, "drawdown": 0.0}
    a = closes.index.get_loc(rows[-1])
    cls = formula_class(spec, "live")
    w = cls(**params).weights(closes)
    res = run_backtest(opens.iloc[a:], closes.iloc[a:], w.iloc[a:], costs, traded.iloc[a:])
    eq = res.equity
    days = len(eq) - 1
    ret = float(eq.iloc[-1] / eq.iloc[0] - 1)
    spy = closes[BENCHMARK].iloc[a:]
    prom = promised_return(promised_cagr, days)
    dd = float((1 - eq / eq.cummax()).max()) if days else 0.0
    return {"start": start_day, "days": days, "ret": round(ret, 6), "spyRet": round(float(spy.iloc[-1] / spy.iloc[0] - 1), 6),
            "promised": round(prom, 6), "degradation": round(prom - ret, 6), "drawdown": round(dd, 6),
            "lastDay": closes.index[-1].strftime("%Y-%m-%d")}
