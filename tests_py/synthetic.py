"""Synthetic daily bars with a known shape, for strategy and tournament tests."""
from __future__ import annotations

import numpy as np
import pandas as pd


def bars_from_closes(closes, start="2020-01-01", gap=0.0) -> pd.DataFrame:
    """Business-day bars. open = previous close * (1 + gap), so fills at the open are easy to predict."""
    c = np.asarray(closes, float)
    idx = pd.bdate_range(start, periods=len(c), tz="UTC", name="ts")
    o = np.r_[c[0], c[:-1]] * (1 + gap)
    return pd.DataFrame({"open": o, "high": np.maximum(o, c) * 1.001, "low": np.minimum(o, c) * 0.999, "close": c,
                         "volume": 1e6}, index=idx)


def up_then_down(n_up=150, n_down=150, start=100.0, step=1.0):
    return np.r_[start + step * np.arange(n_up), start + step * (n_up - 1) - step * np.arange(1, n_down + 1)]


def gbm(n, seed, drift=0.0004, vol=0.015, start=100.0):
    rng = np.random.default_rng(seed)
    return start * np.exp(np.cumsum(rng.normal(drift, vol, n)))


def universe(n_symbols=10, n_days=1300, seed=7) -> dict[str, pd.DataFrame]:
    names = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "ASML", "SAN.MC", "ITX.MC"][:n_symbols]
    return {s: bars_from_closes(gbm(n_days, seed + i, drift=0.0002 + 0.0001 * i)) for i, s in enumerate(names)}
