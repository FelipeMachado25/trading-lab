"""The seven starting strategies of the tournament (spec section 8, level 1)."""
from __future__ import annotations

import numpy as np
import pandas as pd

from tradinglab.indicators import rsi as wilder_rsi

from .base import Strategy, hysteresis, month_starts


class BuyAndHold(Strategy):
    name = "BuyAndHold"
    label = "Buy and hold"
    description = "Buys at the start and never sells. The benchmark."

    def signal(self, close):
        return pd.Series(1.0, index=close.index)


class SmaCross(Strategy):
    name = "SmaCross"
    label = "Moving-average cross"
    description = "In while the fast average is above the slow one; out when it crosses below."
    params = {"fast": 20, "slow": 50}
    grid = {"fast": [10, 20, 50], "slow": [50, 100, 200]}

    @classmethod
    def valid(cls, p):
        return p["fast"] < p["slow"]

    def signal(self, close):
        fast = close.rolling(self.p["fast"]).mean()
        slow = close.rolling(self.p["slow"]).mean()
        return (fast > slow).astype(float)


class RsiMeanReversion(Strategy):
    name = "RsiMeanReversion"
    label = "RSI mean reversion"
    description = "Buys when the RSI drops below the low level and sells above the high level."
    params = {"period": 14, "low": 30, "high": 70}
    grid = {"period": [7, 14], "low": [25, 30, 35], "high": [65, 70, 75]}

    def signal(self, close):
        r = pd.Series(wilder_rsi(close.tolist(), self.p["period"]), index=close.index, dtype=float)
        return hysteresis(r < self.p["low"], r > self.p["high"])


class MacdTrend(Strategy):
    name = "MacdTrend"
    label = "MACD trend"
    description = "In while the MACD line is above its signal line."
    params = {"fast": 12, "slow": 26, "signal": 9}
    grid = {"fast": [8, 12], "slow": [26, 35], "signal": [9, 12]}

    @classmethod
    def valid(cls, p):
        return p["fast"] < p["slow"]

    def signal(self, close):
        macd = close.ewm(span=self.p["fast"], adjust=False).mean() - close.ewm(span=self.p["slow"], adjust=False).mean()
        sig = macd.ewm(span=self.p["signal"], adjust=False).mean()
        warm = np.arange(len(close)) >= self.p["slow"] + self.p["signal"]
        return ((macd > sig) & warm).astype(float)


class BollingerReversion(Strategy):
    name = "BollingerReversion"
    label = "Bollinger band reversion"
    description = "Buys when the price closes below the lower band and sells back at the average."
    params = {"period": 20, "k": 2.0}
    grid = {"period": [10, 20, 30], "k": [1.5, 2.0, 2.5]}

    def signal(self, close):
        mid = close.rolling(self.p["period"]).mean()
        sd = close.rolling(self.p["period"]).std(ddof=0)
        return hysteresis(close < mid - self.p["k"] * sd, close >= mid)


class Momentum12_1(Strategy):
    name = "Momentum12_1"
    label = "Momentum 12-1"
    description = "Each month buys, in equal parts, the assets with the best 12-month return, skipping the last month."
    params = {"lookback": 252, "skip": 21, "top": 3}
    grid = {"lookback": [126, 252], "skip": [0, 21], "top": [2, 3, 5]}
    portfolio = True

    def weights(self, close):
        mom = close.shift(self.p["skip"]) / close.shift(self.p["lookback"]) - 1
        out = pd.DataFrame(np.nan, index=close.index, columns=close.columns)
        for ts in close.index[month_starts(close.index).to_numpy()]:
            row = mom.loc[ts].dropna()
            if row.empty:
                continue
            w = pd.Series(0.0, index=close.columns)
            best = row.sort_values(ascending=False).index[: self.p["top"]]
            w[best] = 1.0 / len(best)
            out.loc[ts] = w
        return out.ffill().fillna(0.0)


class DualMomentum(Strategy):
    name = "DualMomentum"
    label = "Dual momentum"
    description = "Each month picks the asset with the best 12-month return; if it is negative, stays in cash."
    params = {"lookback": 252}
    grid = {"lookback": [126, 189, 252]}
    portfolio = True

    def weights(self, close):
        mom = close / close.shift(self.p["lookback"]) - 1
        out = pd.DataFrame(np.nan, index=close.index, columns=close.columns)
        for ts in close.index[month_starts(close.index).to_numpy()]:
            row = mom.loc[ts].dropna()
            if row.empty:
                continue
            w = pd.Series(0.0, index=close.columns)
            if row.max() > 0:
                w[row.idxmax()] = 1.0
            out.loc[ts] = w
        return out.ffill().fillna(0.0)


ALL = [BuyAndHold, SmaCross, RsiMeanReversion, MacdTrend, BollingerReversion, Momentum12_1, DualMomentum]
BY_NAME = {s.name: s for s in ALL}
