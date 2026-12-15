"""Fase 3 · pruebas 2, 3 y 4: métricas contra valores calculados a mano, descalificación y tiempo del torneo."""
import time

import numpy as np
import pandas as pd
import pytest

from synthetic import bars_from_closes, universe
from tradinglab.backtest import Costs, Trade, disqualification, metrics, run_backtest, score
from tradinglab.tournament import run_tournament


def tr(pnl):
    t = pd.Timestamp("2026-01-02", tz="UTC")
    return Trade("A", t, t, 1, 1, 1, pnl)


def test_metrics_match_hand_computed_values():
    eq = pd.Series([100, 110, 99, 108.9], index=pd.bdate_range("2026-01-01", periods=4, tz="UTC"))
    m = metrics(eq, [tr(10), tr(-5), tr(20), tr(-5)])
    # returns +10 %, -10 %, +10 %
    assert m["totalReturn"] == pytest.approx(0.089)
    # mean 0.033333 / sd(ddof=1) 0.115470 = 0.288675, x sqrt(252) = 4.5826
    assert m["sharpe"] == pytest.approx(4.5826, abs=1e-4)
    assert m["maxDrawdown"] == pytest.approx(0.10)  # 110 -> 99
    assert m["cagr"] == pytest.approx(1.089 ** (252 / 3) - 1, rel=1e-6)
    assert m["winRate"] == 0.5
    assert m["profitFactor"] == pytest.approx(3.0)  # 30 / 10
    assert m["trades"] == 4
    # 0.4·1 + 0.3·1 + 0.15·1 + 0.15·0 = 0.85 -> (0.85 + 1)·50
    assert score(m) == 92.5


def test_profit_factor_edge_cases():
    eq = pd.Series([100.0, 101.0], index=pd.bdate_range("2026-01-01", periods=2, tz="UTC"))
    assert metrics(eq, [tr(5)])["profitFactor"] is None  # no losing trades
    assert metrics(eq, [])["profitFactor"] == 0.0
    assert metrics(eq, [])["winRate"] == 0.0


def test_engine_costs_match_a_hand_computed_round_trip():
    bars = pd.DataFrame({"open": [100, 100, 110, 120], "close": [100, 105, 115, 121]},
                        index=pd.bdate_range("2026-01-01", periods=4, tz="UTC"), dtype=float)
    w = pd.DataFrame({"A": [1.0, 0.0, 0.0, 0.0]}, index=bars.index)
    res = run_backtest(bars[["open"]].set_axis(["A"], axis=1), bars[["close"]].set_axis(["A"], axis=1), w,
                       Costs(capital=10_000, slippage=0.0005, commission=1.0))
    # buy at open 1: 100.05, qty floor4(9999 / 100.05) = 99.94, cash left 0.003
    assert res.fills[0].qty == pytest.approx(99.94) and res.fills[0].price == pytest.approx(100.05)
    assert res.equity.iloc[1] == pytest.approx(0.003 + 99.94 * 105)
    # sell at open 2: 110 · 0.9995 = 109.945 -> 10 987.9033 - 1 commission
    assert res.equity.iloc[-1] == pytest.approx(10_986.9063, abs=1e-3)
    assert res.trades[0].pnl == pytest.approx(986.9063, abs=1e-3)


def test_disqualification_rules():
    ok = {"maxDrawdown": 0.19, "trades": 20}
    assert disqualification(ok) == []
    assert [d["code"] for d in disqualification({"maxDrawdown": 0.2001, "trades": 20})] == ["max_drawdown"]
    assert [d["code"] for d in disqualification({"maxDrawdown": 0.10, "trades": 19})] == ["few_trades"]
    assert len(disqualification({"maxDrawdown": 0.5, "trades": 3})) == 2


def test_tournament_ranks_all_strategies_against_spy():
    bars = universe(n_symbols=6, n_days=900)
    bars["NEW"] = bars_from_closes(np.linspace(10, 12, 100))  # too short: skipped, not a crash
    out = run_tournament(bars, Costs())
    assert out["skipped"] == ["NEW"]
    assert [r["rank"] for r in out["results"]] == list(range(1, 8))
    qualified = [r for r in out["results"] if not r["disqualified"]]
    disq = [r for r in out["results"] if r["disqualified"]]
    assert out["results"][: len(qualified)] == qualified, "qualified strategies rank above disqualified ones"
    assert [r["score"] for r in qualified] == sorted((r["score"] for r in qualified), reverse=True)
    bench_oos = out["benchmark"]["metrics"]["outOfSample"]["totalReturn"]
    for r in out["results"]:
        assert r["beatsBenchmarkOos"] == (r["metrics"]["outOfSample"]["totalReturn"] > bench_oos)
        assert r["adoptable"] == (r["beatsBenchmarkOos"] and not r["disqualified"])
    assert disq or qualified
    assert out["from"] < out["splitDate"] < out["to"]


def test_tournament_requires_spy():
    with pytest.raises(ValueError):
        run_tournament({"QQQ": universe(1, 400)["SPY"]})


def test_full_universe_fits_well_inside_300_seconds():
    """Prueba 4: 10 symbols x 5+ years of daily bars, all seven strategies."""
    bars = universe(n_symbols=10, n_days=1300)
    t0 = time.perf_counter()
    out = run_tournament(bars, Costs())
    elapsed = time.perf_counter() - t0
    print(f"\ntournament: {elapsed:.2f}s for {len(out['universe'])} symbols")
    assert elapsed < 300
    assert elapsed < 30, "budget for growth: a regression this large needs a look"
