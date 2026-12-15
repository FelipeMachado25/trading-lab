"""Real network checks. Run apart: pytest -m smoke"""
from datetime import datetime, timedelta, timezone

import pytest

from tradinglab.market_data import OHLCV, YFinanceProvider

pytestmark = pytest.mark.smoke


def test_yfinance_spy_daily_real():
    now = datetime.now(timezone.utc)
    df = YFinanceProvider(timeout=10).get_bars("SPY", "1d", now - timedelta(days=14), now)
    assert len(df) >= 5
    assert list(df.columns) == OHLCV and df.index.is_monotonic_increasing


def test_lab_tournament_real_universe_each_call_under_300s(monkeypatch):
    """Fase 3 · prueba 4 (humo): universo real en la rama de desarrollo de Neon, midiendo cada llamada."""
    import os
    import time

    from tradinglab import lab
    from tradinglab.cache import MarketCache
    from tradinglab.db import PgRepo, connect

    url = os.environ.get("SMOKE_DATABASE_URL")
    if not url:
        pytest.skip("SMOKE_DATABASE_URL not set")
    monkeypatch.setenv("DATABASE_URL", url)
    universe = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "ASML", "SAN.MC", "ITX.MC"]
    with connect() as conn:
        conn.autocommit = False
        try:
            cache = MarketCache(PgRepo(conn), YFinanceProvider(timeout=10))
            times = {}
            for s in universe:
                t0 = time.perf_counter()
                lab.prepare(cache, s)
                times[s] = time.perf_counter() - t0
            t0 = time.perf_counter()
            out = lab.run(cache, lab.PgLabStore(conn), universe)
            times["run"] = time.perf_counter() - t0
            print("\n" + "  ".join(f"{k} {v:.1f}s" for k, v in times.items()), "| best:", out["best"])
            assert max(times.values()) < 300
            assert out["symbols"] == len(universe) and not out["skipped"]
        finally:
            conn.rollback()
