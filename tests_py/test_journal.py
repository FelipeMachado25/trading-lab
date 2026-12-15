"""Fase 4 · pruebas 3 y 5: degradación en un caso conocido, y repetir el job diario no duplica nada."""
from datetime import timedelta

import numpy as np
import pandas as pd
import pytest

from conftest import Clock, FakeProvider
from synthetic import bars_from_closes, universe
from tradinglab import journal, lab
from tradinglab.backtest import Costs
from tradinglab.cache import MarketCache, MemoryRepo


def test_degradation_known_case():
    # Promised 20 % a year; after 21 trading days the backtest promised (1.2)^(21/252) - 1 = 1.5309 %.
    prom = journal.promised_return(0.20, 21)
    assert prom == pytest.approx(0.015309, abs=1e-6)
    # It actually made 1 %: degradation = 0.5309 points.
    assert journal.degradation(prom, 0.01) == pytest.approx(0.005309, abs=1e-6)
    # Doing better than promised is negative degradation.
    assert journal.degradation(0.01, 0.03) == pytest.approx(-0.02)


def test_penalty_scale():
    assert journal.penalty(None) == 0 and journal.penalty(-0.05) == 0
    assert journal.penalty(0.05) == 10.0  # 5 points of degradation -> 10 score points
    assert journal.penalty(0.5) == journal.MAX_PENALTY


def test_summary_ignores_runs_with_too_few_days():
    latest = [
        {"run_id": 1, "strategy": "SmaCross", "days": 10, "degradation": 0.04},
        {"run_id": 2, "strategy": "SmaCross", "days": 6, "degradation": 0.02},
        {"run_id": 3, "strategy": "SmaCross", "days": 2, "degradation": 0.90},  # too early to judge
        {"run_id": 1, "strategy": "MacdTrend", "days": 10, "degradation": -0.01},
    ]
    s = journal.summarize(latest)
    assert s["SmaCross"] == {"runs": 2, "avgDegradation": 0.03, "penalty": 6.0}
    assert s["MacdTrend"]["penalty"] == 0.0


def test_forward_real_return_is_the_simulation_after_the_run():
    closes = np.linspace(100, 160, 400)
    bars = {"SPY": bars_from_closes(closes)}
    start = bars["SPY"].index[300]
    eq = journal.forward("BuyAndHold", {}, bars, start, Costs(capital=10_000, slippage=0, commission=0))
    assert eq.index[0] == start and len(eq) == 100
    # bought at the open after the start close (= that close here), held to the last close
    assert eq.iloc[-1] / eq.iloc[0] - 1 == pytest.approx(closes[-1] / closes[300] - 1, rel=1e-3)


def _setup(n_days=900):
    bars = universe(n_symbols=4, n_days=n_days)
    repo = MemoryRepo()
    cut = n_days - 30  # the tournament sees all but the last 30 days
    for s, b in bars.items():
        repo.upsert(s, "1d", b.iloc[:cut])
    now = bars["SPY"].index[cut - 1].to_pydatetime() + timedelta(hours=22)
    clock = Clock(now)
    # The "network" serves the full history: new days appear as the clock moves forward.
    provider = type("P", (), {"name": "fake", "calls": [],
                              "get_bars": lambda self, s, i, a, b: bars[s][(bars[s].index >= pd.Timestamp(a).normalize()) & (bars[s].index < pd.Timestamp(b))]})()
    return bars, repo, clock, MarketCache(repo, provider, clock), cut


def test_daily_job_twice_the_same_day_duplicates_nothing():
    bars, repo, clock, cache, cut = _setup()
    store = lab.MemoryLabStore()
    lab.run(cache, store, list(bars))
    clock.now = bars["SPY"].index[-1].to_pydatetime() + timedelta(hours=22)  # 30 market days later

    first = lab.daily_job(cache, store, list(bars))
    bars_after_first = {s: len(repo.read(s, "1d", bars[s].index[0], clock.now)) for s in bars}
    journal_after_first = dict(store.journal)
    assert first["journal"]["rows"] == 7 * 30, "7 strategies x the 30 days after the run's last bar"

    clock.now += timedelta(minutes=30)
    second = lab.daily_job(cache, store, list(bars))
    assert {s: len(repo.read(s, "1d", bars[s].index[0], clock.now)) for s in bars} == bars_after_first
    assert all(not repo.read(s, "1d", bars[s].index[0], clock.now).index.has_duplicates for s in bars)
    assert store.journal == journal_after_first
    assert second["journal"] == first["journal"]


def test_walkforward_updates_adoption_rule_and_promise():
    bars, repo, clock, cache, cut = _setup(n_days=1100)
    store = lab.MemoryLabStore()
    out = lab.run(cache, store, list(bars))
    r = lab.walkforward(cache, store, out["id"], "SmaCross")
    saved = store.get_run(out["id"])
    res = next(x for x in saved["results"] if x["name"] == "SmaCross")
    assert "walkForward" in res and "walkForward" in saved["benchmark"]
    assert res["adoptable"] == (not res["disqualified"] and res["beatsBenchmarkWf"])
    assert r["currentParams"] == res["walkForward"]["currentParams"]
    assert journal.promised_cagr(res) == res["walkForward"]["metrics"]["cagr"], "the journal promises the walk-forward result"
    with pytest.raises(LookupError):
        lab.walkforward(cache, store, out["id"], "Nope")


def test_walkforward_never_sees_bars_after_the_run():
    bars, repo, clock, cache, cut = _setup(n_days=1100)
    store = lab.MemoryLabStore()
    out = lab.run(cache, store, list(bars))
    a = lab.walkforward(cache, store, out["id"], "MacdTrend")
    clock.now = bars["SPY"].index[-1].to_pydatetime() + timedelta(hours=22)
    lab.daily_job(cache, store, list(bars))  # new bars arrive after the run
    b = lab.walkforward(cache, store, out["id"], "MacdTrend")
    assert a == b
