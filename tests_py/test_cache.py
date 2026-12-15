"""Fase 1 · pruebas 2 y 3: la caché solo descarga lo que falta, y sin red sirve la caché con su antigüedad."""
from datetime import timedelta

import pandas as pd

from conftest import Clock, FakeProvider
from tradinglab.cache import MarketCache, MemoryRepo
from tradinglab.service import bars_payload


def make(spy_1d, now, fail=False):
    repo, prov, clock = MemoryRepo(), FakeProvider(spy_1d, fail=fail), Clock(now)
    return MarketCache(repo, prov, clock), repo, prov, clock


def test_first_call_downloads_once_then_serves_from_cache(spy_1d, utc):
    cache, _, prov, clock = make(spy_1d, utc(2026, 10, 15, 22))
    start = utc(2026, 8, 1)
    r1 = cache.get_bars("SPY", "1d", start)
    assert len(prov.calls) == 1 and r1.source == "network"
    clock.now += timedelta(seconds=30)
    r2 = cache.get_bars("SPY", "1d", start)
    assert len(prov.calls) == 1, "nothing new to fetch inside the freshness window"
    assert r2.source == "cache"
    pd.testing.assert_frame_equal(r1.bars, r2.bars)


def test_later_call_downloads_only_the_missing_tail(spy_1d, utc):
    cache, _, prov, clock = make(spy_1d, utc(2026, 10, 15, 22))
    start = utc(2026, 8, 1)
    first = cache.get_bars("SPY", "1d", start)
    last_cached = first.bars.index[-1]
    clock.now = utc(2026, 11, 20, 22)
    second = cache.get_bars("SPY", "1d", start)
    assert len(prov.calls) == 2
    _, _, tail_start, tail_end = prov.calls[1]
    assert pd.Timestamp(tail_start) == last_cached, "re-fetch starts at the last stored bar"
    assert tail_end == clock.now
    assert second.bars.index[-1] == pd.Timestamp("2026-11-20", tz="UTC")
    assert not second.bars.index.has_duplicates


def test_earlier_start_downloads_only_the_missing_head(spy_1d, utc):
    cache, _, prov, _ = make(spy_1d, utc(2026, 11, 20, 22))
    cache.get_bars("SPY", "1d", utc(2026, 10, 1))
    cache.get_bars("SPY", "1d", utc(2026, 8, 1))
    assert len(prov.calls) == 2
    _, _, a, b = prov.calls[1]
    assert a == utc(2026, 8, 1) and b == utc(2026, 10, 1)


def test_weekend_gap_at_the_head_does_not_refetch(spy_1d, utc):
    cache, _, prov, _ = make(spy_1d, utc(2026, 11, 20, 22))
    cache.get_bars("SPY", "1d", utc(2026, 8, 3))
    cache.get_bars("SPY", "1d", utc(2026, 8, 1))  # Saturday: two days before the covered start
    assert len(prov.calls) == 1


def test_offline_serves_cache_and_reports_age(spy_1d, utc):
    cache, repo, prov, clock = make(spy_1d, utc(2026, 10, 15, 22))
    cache.get_bars("SPY", "1d", utc(2026, 8, 1))
    checked = repo.coverage("SPY", "1d").checked_at

    prov.fail = True
    clock.now = utc(2026, 11, 20, 22)
    res = cache.get_bars("SPY", "1d", utc(2026, 8, 1))
    assert res.stale and res.source == "cache-stale"
    assert "network down" in res.error
    assert not res.bars.empty
    assert res.checked_at == checked
    assert res.last_bar.date().isoformat() == "2026-10-15"


def test_offline_with_empty_cache_returns_empty_not_crash(spy_1d, utc):
    cache, *_ = make(spy_1d, utc(2026, 10, 15, 22), fail=True)
    res = cache.get_bars("SPY", "1d", utc(2026, 8, 1))
    assert res.stale and res.bars.empty and res.last_bar is None


def test_payload_exposes_staleness_for_the_ui(spy_1d, utc):
    cache, _, prov, clock = make(spy_1d, utc(2026, 10, 15, 22))
    cache.get_bars("SPY", "1d", utc(2021, 10, 1))
    prov.fail = True
    clock.now = utc(2026, 11, 20, 22)
    meta = bars_payload(cache, "SPY", "1d")["meta"]
    assert meta["stale"] is True and meta["source"] == "cache-stale"
    assert meta["last_bar"].startswith("2026-10-15")
    assert meta["checked_at"].startswith("2026-10-15")
