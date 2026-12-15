"""Fase 1 · prueba 1: get_bars devuelve velas ordenadas, sin duplicados y con OHLCV."""
from datetime import datetime, timezone

import pandas as pd
import pytest

from conftest import FakeProvider, load_yf
from tradinglab.market_data import OHLCV, normalize


def check_canonical(df: pd.DataFrame):
    assert list(df.columns) == OHLCV
    assert df.index.name == "ts"
    assert str(df.index.tz) == "UTC"
    assert df.index.is_monotonic_increasing
    assert not df.index.has_duplicates
    assert not df[["open", "high", "low", "close"]].isna().any().any()
    assert (df["high"] >= df[["open", "close"]].max(axis=1) - 1e-9).all()
    assert (df["low"] <= df[["open", "close"]].min(axis=1) + 1e-9).all()


def test_daily_fixture_is_canonical():
    df = normalize(load_yf("spy_1d_yf.csv"), "1d")
    check_canonical(df)
    assert len(df) == 79
    assert (df.index == df.index.normalize()).all(), "daily bars keyed at 00:00 UTC"
    assert df.index[0] == pd.Timestamp("2026-08-03", tz="UTC")


def test_hourly_fixture_converted_to_utc():
    df = normalize(load_yf("spy_1h_yf.csv"), "1h")
    check_canonical(df)
    # 09:30 New York (EST, UTC-5) -> 14:30 UTC
    assert df.index[0] == pd.Timestamp("2026-11-17 14:30", tz="UTC")


def test_unsorted_and_duplicated_input_is_fixed():
    raw = load_yf("spy_1d_yf.csv")
    messy = pd.concat([raw.iloc[::-1], raw.iloc[:5]])
    df = normalize(messy, "1d")
    check_canonical(df)
    assert len(df) == 79


def test_rows_with_missing_prices_are_dropped():
    raw = load_yf("spy_1d_yf.csv")
    raw.iloc[3, 0] = None
    assert len(normalize(raw, "1d")) == 78


def test_missing_column_is_an_error():
    raw = load_yf("spy_1d_yf.csv").drop(columns="Volume", level=0)
    with pytest.raises(ValueError):
        normalize(raw, "1d")


def test_provider_contract_returns_requested_window(spy_1d):
    p = FakeProvider(spy_1d)
    start = datetime(2026, 9, 1, tzinfo=timezone.utc)
    end = datetime(2026, 9, 30, tzinfo=timezone.utc)
    df = p.get_bars("SPY", "1d", start, end)
    check_canonical(df)
    assert df.index.min() >= pd.Timestamp(start) and df.index.max() < pd.Timestamp(end)


def test_yfinance_daily_includes_todays_bar(monkeypatch):
    """Regression (24 nov 2026): Yahoo's `end` is exclusive, so asking for end=today dropped today's bar
    and pending market orders never saw the next open."""
    import sys
    import types

    raw = load_yf("spy_1d_yf.csv")
    seen = {}

    def fake_download(symbol, start=None, end=None, **kw):
        seen["end"] = end
        idx = pd.to_datetime(raw.index)
        keep = (idx >= pd.Timestamp(start)) & ((idx < pd.Timestamp(end)) if end else True)
        return raw[keep]

    monkeypatch.setitem(sys.modules, "yfinance", types.SimpleNamespace(download=fake_download))
    from tradinglab.market_data import YFinanceProvider

    now = datetime(2026, 11, 20, 15, 0, tzinfo=timezone.utc)  # during the session of 20 nov
    df = YFinanceProvider().get_bars("SPY", "1d", datetime(2026, 11, 17, tzinfo=timezone.utc), now)
    assert df.index[-1] == pd.Timestamp("2026-11-20", tz="UTC"), f"today's bar missing (end sent: {seen['end']})"
