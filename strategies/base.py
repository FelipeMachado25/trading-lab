"""Common base for every Trading Lab strategy.

A strategy turns daily closes into *target weights*: for each close (row) and symbol (column), the share
of the portfolio it wants to hold from the next open on. The value at row t may use closes up to and
including t, never later ones (tests/test_strategies.py checks this for every strategy).
"""
from __future__ import annotations

from typing import ClassVar

import numpy as np
import pandas as pd


class Strategy:
    name: ClassVar[str] = ""
    label: ClassVar[str] = ""  # Spanish, for the UI
    description: ClassVar[str] = ""  # Spanish, plain-language logic
    params: ClassVar[dict] = {}  # declared parameters with their defaults
    grid: ClassVar[dict[str, list]] = {}  # small search grid for walk-forward (phase 4), <= 20 combinations
    portfolio: ClassVar[bool] = False  # True: decides across symbols (rotation); False: one sleeve per symbol

    def __init__(self, **overrides):
        unknown = set(overrides) - set(self.params)
        if unknown:
            raise ValueError(f"{self.name}: unknown params {sorted(unknown)}")
        self.p = {**self.params, **overrides}

    def weights(self, close: pd.DataFrame) -> pd.DataFrame:
        """Single-asset strategies: equal sleeve per symbol, each sleeve fully in or out."""
        out = pd.DataFrame(0.0, index=close.index, columns=close.columns)
        n = close.shape[1]
        for sym in close.columns:
            col = close[sym].dropna()
            if col.empty:
                continue
            sig = self.signal(col).reindex(close.index).fillna(0.0).clip(0.0, 1.0)
            out[sym] = sig / n
        return out

    @classmethod
    def valid(cls, p: dict) -> bool:
        """Rejects meaningless grid combinations (e.g. a fast average slower than the slow one)."""
        return True

    @classmethod
    def combos(cls) -> list[dict]:
        """Every valid parameter set of the grid (defaults filled in), defaults first."""
        import itertools

        keys = list(cls.grid)
        out = [dict(cls.params)]
        for values in itertools.product(*(cls.grid[k] for k in keys)):
            p = {**cls.params, **dict(zip(keys, values))}
            if cls.valid(p) and p not in out:
                out.append(p)
        return [p for p in out if cls.valid(p)]

    def signal(self, close: pd.Series) -> pd.Series:  # pragma: no cover - abstract
        raise NotImplementedError

    def __repr__(self) -> str:
        return f"{self.name}({', '.join(f'{k}={v}' for k, v in self.p.items())})"


def hysteresis(enter: pd.Series, exit_: pd.Series) -> pd.Series:
    """1 from the first `enter` until the next `exit_`, then 0 until the next `enter`. Causal by construction."""
    pos, out = 0, np.zeros(len(enter))
    for i, (e, x) in enumerate(zip(enter.to_numpy(dtype=bool), exit_.to_numpy(dtype=bool))):
        if pos == 0 and e:
            pos = 1
        elif pos == 1 and x:
            pos = 0
        out[i] = pos
    return pd.Series(out, index=enter.index)


def month_starts(index: pd.DatetimeIndex) -> pd.Series:
    """True on the first bar of each month. Known at that bar's close without peeking at the next date."""
    per = np.asarray(index.year * 12 + index.month)
    first = np.r_[True, per[1:] != per[:-1]]
    return pd.Series(first, index=index)
