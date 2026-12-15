"""The seven starting strategies of the tournament (spec section 8, level 1)."""
from __future__ import annotations

import numpy as np
import pandas as pd

from tradinglab.indicators import rsi as wilder_rsi

from .base import Strategy, hysteresis, month_starts


class BuyAndHold(Strategy):
    name = "BuyAndHold"
    label = "Comprar y mantener"
    description = "Compra al principio y no vende nunca. Es la referencia."

    def signal(self, close):
        return pd.Series(1.0, index=close.index)


class SmaCross(Strategy):
    name = "SmaCross"
    label = "Cruce de medias"
    description = "Dentro mientras la media rápida está por encima de la lenta; fuera cuando cruza hacia abajo."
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
    label = "RSI: reversión a la media"
    description = "Compra cuando el RSI cae por debajo del nivel bajo y vende cuando supera el nivel alto."
    params = {"period": 14, "low": 30, "high": 70}
    grid = {"period": [7, 14], "low": [25, 30, 35], "high": [65, 70, 75]}

    def signal(self, close):
        r = pd.Series(wilder_rsi(close.tolist(), self.p["period"]), index=close.index, dtype=float)
        return hysteresis(r < self.p["low"], r > self.p["high"])


class MacdTrend(Strategy):
    name = "MacdTrend"
    label = "Tendencia MACD"
    description = "Dentro mientras la línea MACD está por encima de su línea de señal."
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
    label = "Bandas de Bollinger: reversión"
    description = "Compra cuando el precio cierra por debajo de la banda inferior y vende al volver a la media."
    params = {"period": 20, "k": 2.0}
    grid = {"period": [10, 20, 30], "k": [1.5, 2.0, 2.5]}

    def signal(self, close):
        mid = close.rolling(self.p["period"]).mean()
        sd = close.rolling(self.p["period"]).std(ddof=0)
        return hysteresis(close < mid - self.p["k"] * sd, close >= mid)


class Momentum12_1(Strategy):
    name = "Momentum12_1"
    label = "Momentum 12-1"
    description = "Cada mes compra, a partes iguales, los activos con mejor rentabilidad de 12 meses sin contar el último."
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
    label = "Momentum dual"
    description = "Cada mes elige el activo con mejor rentabilidad de 12 meses; si es negativa, se queda en efectivo."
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
