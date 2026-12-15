"""Market data providers. Read-only price data: nothing here can place orders."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Protocol

import pandas as pd

OHLCV = ["open", "high", "low", "close", "volume"]
INTERVALS = {"1d", "1h"}


class MarketDataProvider(Protocol):
    name: str

    def get_bars(self, symbol: str, interval: str, start: datetime, end: datetime) -> pd.DataFrame:
        """Bars in [start, end): UTC DatetimeIndex named 'ts', columns OHLCV, sorted, unique."""
        ...


def empty_bars() -> pd.DataFrame:
    return pd.DataFrame(columns=OHLCV, index=pd.DatetimeIndex([], tz="UTC", name="ts"), dtype="float64")


def normalize(raw: pd.DataFrame, interval: str) -> pd.DataFrame:
    """yfinance-shaped frame (possibly MultiIndex columns) -> canonical bars."""
    if raw is None or raw.empty:
        return empty_bars()
    df = raw.copy()
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)
    df.columns = [str(c).strip().lower() for c in df.columns]
    missing = [c for c in OHLCV if c not in df.columns]
    if missing:
        raise ValueError(f"missing columns: {missing}")
    df = df[OHLCV]
    idx = pd.DatetimeIndex(pd.to_datetime(df.index))
    idx = idx.tz_localize("UTC") if idx.tz is None else idx.tz_convert("UTC")
    if interval == "1d":
        # A daily bar is keyed by its calendar date at 00:00 UTC.
        idx = idx.normalize()
    df.index = idx.rename("ts")
    df = df.dropna(subset=["open", "high", "low", "close"])
    df = df[~df.index.duplicated(keep="last")].sort_index()
    df["volume"] = df["volume"].fillna(0)
    return df.astype("float64")


class YFinanceProvider:
    name = "yfinance"

    def __init__(self, timeout: float = 10.0):
        self.timeout = timeout

    def get_bars(self, symbol: str, interval: str, start: datetime, end: datetime) -> pd.DataFrame:
        if interval not in INTERVALS:
            raise ValueError(f"unsupported interval {interval}")
        import yfinance as yf  # imported lazily: heavy, and tests never need it

        raw = yf.download(
            symbol,
            start=start.astimezone(timezone.utc).strftime("%Y-%m-%d"),
            # Yahoo's `end` is exclusive: ask for the day after, or today's bar never arrives.
            end=(end.astimezone(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d") if interval == "1d" else None,
            interval=interval,
            auto_adjust=True,
            progress=False,
            threads=False,
            timeout=self.timeout,
        )
        if raw is None:
            raise ConnectionError(f"no data from yfinance for {symbol}")
        df = normalize(raw, interval)
        return df[(df.index >= _floor(start, interval)) & (df.index < end)]


def _floor(ts: datetime, interval: str) -> pd.Timestamp:
    t = pd.Timestamp(ts).tz_convert("UTC") if pd.Timestamp(ts).tzinfo else pd.Timestamp(ts, tz="UTC")
    return t.normalize() if interval == "1d" else t
