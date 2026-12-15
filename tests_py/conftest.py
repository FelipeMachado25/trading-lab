import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

FIXTURES = Path(__file__).parent / "fixtures"


def load_yf(name: str) -> pd.DataFrame:
    """Recorded yfinance download (MultiIndex columns, as yfinance returns them)."""
    return pd.read_csv(FIXTURES / name, header=[0, 1], index_col=0)


class FakeProvider:
    """Serves recorded bars and counts calls, like the real provider would be called."""

    name = "fake"

    def __init__(self, bars: pd.DataFrame, fail: bool = False):
        self.bars, self.fail, self.calls = bars, fail, []

    def get_bars(self, symbol, interval, start, end):
        self.calls.append((symbol, interval, start, end))
        if self.fail:
            raise ConnectionError("network down")
        lo = pd.Timestamp(start).tz_convert("UTC")
        if interval == "1d":
            lo = lo.normalize()
        return self.bars[(self.bars.index >= lo) & (self.bars.index < pd.Timestamp(end).tz_convert("UTC"))]


class Clock:
    def __init__(self, now: datetime):
        self.now = now

    def __call__(self):
        return self.now


@pytest.fixture
def spy_1d():
    from tradinglab.market_data import normalize

    return normalize(load_yf("spy_1d_yf.csv"), "1d")


@pytest.fixture
def utc():
    return lambda *a: datetime(*a, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def _no_real_env(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    os.environ.setdefault("PYTHONHASHSEED", "0")
