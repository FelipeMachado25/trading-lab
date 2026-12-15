"""Bar cache: serve from storage, download only what is missing, fall back to cache offline."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Protocol

import pandas as pd

from .market_data import MarketDataProvider, empty_bars

# How long a "covered up to now" check stays fresh before asking the provider again.
# Below the UI's 60 s auto refresh, so every refresh while the tab is open brings the live daily bar.
FRESHNESS = timedelta(seconds=45)


@dataclass
class Coverage:
    covered_from: datetime
    covered_to: datetime
    checked_at: datetime


class BarRepo(Protocol):
    def read(self, symbol: str, interval: str, start: datetime, end: datetime) -> pd.DataFrame: ...
    def upsert(self, symbol: str, interval: str, bars: pd.DataFrame) -> None: ...
    def coverage(self, symbol: str, interval: str) -> Coverage | None: ...
    def set_coverage(self, symbol: str, interval: str, cov: Coverage) -> None: ...


@dataclass
class BarsResult:
    bars: pd.DataFrame
    source: str  # "cache" | "network" | "cache-stale"
    stale: bool
    checked_at: datetime | None
    error: str | None = None

    @property
    def last_bar(self) -> datetime | None:
        return None if self.bars.empty else self.bars.index[-1].to_pydatetime()


class MarketCache:
    def __init__(self, repo: BarRepo, provider: MarketDataProvider, clock=lambda: datetime.now(timezone.utc)):
        self.repo, self.provider, self.clock = repo, provider, clock

    def missing_ranges(self, symbol: str, interval: str, start: datetime, end: datetime) -> list[tuple[datetime, datetime]]:
        cov = self.repo.coverage(symbol, interval)
        if cov is None:
            return [(start, end)]
        ranges = []
        if start < cov.covered_from - timedelta(days=4):  # tolerate weekends/holidays at the head
            ranges.append((start, cov.covered_from))
        if end > cov.covered_to and self.clock() - cov.checked_at > FRESHNESS:
            # Re-fetch from the last stored bar so an in-progress bar gets its final values.
            last = self.repo.read(symbol, interval, cov.covered_from, cov.covered_to)
            tail_from = last.index[-1].to_pydatetime() if not last.empty else cov.covered_to
            ranges.append((min(tail_from, cov.covered_to), end))
        return ranges

    def get_bars(self, symbol: str, interval: str, start: datetime, end: datetime | None = None) -> BarsResult:
        now = self.clock()
        end = min(end or now, now)
        cov = self.repo.coverage(symbol, interval)
        ranges = self.missing_ranges(symbol, interval, start, end)
        error = None
        fetched = False
        for a, b in ranges:
            try:
                new = self.provider.get_bars(symbol, interval, a, b)
            except Exception as exc:  # network, provider breakage: keep serving the cache
                error = f"{type(exc).__name__}: {exc}"[:300]
                break
            if not new.empty:
                self.repo.upsert(symbol, interval, new)
            fetched = True
            cov = Coverage(
                covered_from=min(a, cov.covered_from) if cov else a,
                covered_to=max(b, cov.covered_to) if cov else b,
                checked_at=now,
            )
            self.repo.set_coverage(symbol, interval, cov)
        bars = self.repo.read(symbol, interval, start, end)
        if error:
            return BarsResult(bars, "cache-stale", True, cov.checked_at if cov else None, error)
        return BarsResult(bars, "network" if fetched else "cache", False, cov.checked_at if cov else None)


class MemoryRepo:
    """In-memory BarRepo for tests and local experiments."""

    def __init__(self):
        self.frames: dict[tuple[str, str], pd.DataFrame] = {}
        self.cov: dict[tuple[str, str], Coverage] = {}

    def read(self, symbol, interval, start, end):
        df = self.frames.get((symbol, interval), empty_bars())
        lo = pd.Timestamp(start).tz_convert("UTC")
        if interval == "1d":
            lo = lo.normalize()
        return df[(df.index >= lo) & (df.index <= pd.Timestamp(end).tz_convert("UTC"))].copy()

    def upsert(self, symbol, interval, bars):
        cur = self.frames.get((symbol, interval), empty_bars())
        merged = pd.concat([cur, bars])
        merged = merged[~merged.index.duplicated(keep="last")].sort_index()
        self.frames[(symbol, interval)] = merged

    def coverage(self, symbol, interval):
        return self.cov.get((symbol, interval))

    def set_coverage(self, symbol, interval, cov):
        self.cov[(symbol, interval)] = cov
