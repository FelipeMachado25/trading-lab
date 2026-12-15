"""Fase 3 · pruebas 1 y 5: cada estrategia opera como se espera en datos sintéticos, y ninguna mira al futuro."""
import numpy as np
import pandas as pd
import pytest

from strategies import ALL, BY_NAME
from synthetic import bars_from_closes, gbm, universe, up_then_down
from tradinglab.backtest import Costs, align, run_backtest

FREE = Costs(capital=10_000, slippage=0.0, commission=0.0)


def run(strategy, bars: dict, costs=FREE):
    o, c, tr = align(bars)
    return run_backtest(o, c, strategy.weights(c), costs, tr)


def test_every_strategy_declares_params_and_a_small_grid():
    assert [s.name for s in ALL] == ["BuyAndHold", "SmaCross", "RsiMeanReversion", "MacdTrend", "BollingerReversion",
                                     "Momentum12_1", "DualMomentum"]
    for s in ALL:
        assert s.label and s.description
        assert set(s.grid) <= set(s.params)
        combos = int(np.prod([len(v) for v in s.grid.values()])) if s.grid else 1
        assert combos <= 20, f"{s.name}: {combos} combinations"
    with pytest.raises(ValueError):
        BY_NAME["SmaCross"](nope=1)


def test_buy_and_hold_one_trade_per_symbol_and_known_return():
    bars = {"A": bars_from_closes(np.linspace(100, 200, 300))}
    res = run(BY_NAME["BuyAndHold"](), bars)
    assert len(res.trades) == 1 and res.trades[0].open
    o1 = bars["A"]["open"].iloc[1]  # bought at the open after the first close
    q = np.floor(10_000 / o1 * 1e4) / 1e4
    assert res.equity.iloc[-1] == pytest.approx(q * 200 + (10_000 - q * o1))


def test_sma_cross_rides_the_rise_and_exits_after_the_top():
    closes = up_then_down(200, 200)
    res = run(BY_NAME["SmaCross"](fast=10, slow=30), {"A": bars_from_closes(closes)})
    assert len(res.trades) == 1
    tr = res.trades[0]
    idx = bars_from_closes(closes).index
    top = idx[199]
    assert idx[30] <= tr.entry_ts <= idx[35], "enters once both averages exist"
    assert top < tr.exit_ts <= idx[199 + 30], "exits after the top, within the slow window"
    assert tr.pnl > 0 and not tr.open


def test_rsi_mean_reversion_buys_dips_and_sells_rips():
    # Plateau, sharp drop (RSI < 30), sharp recovery (RSI > 70), repeated three times.
    cycle = np.r_[np.full(30, 100.0), np.linspace(100, 80, 8), np.linspace(80, 110, 10), np.full(20, 110.0) - np.linspace(0, 10, 20)]
    res = run(BY_NAME["RsiMeanReversion"](), {"A": bars_from_closes(np.tile(cycle, 3))})
    closed = [t for t in res.trades if not t.open]
    assert len(closed) == 3
    assert all(t.pnl > 0 for t in closed), "each dip is bought below and sold above"


def test_macd_trend_is_in_during_the_uptrend_only():
    closes = up_then_down(200, 200)
    res = run(BY_NAME["MacdTrend"](), {"A": bars_from_closes(closes)})
    assert len(res.trades) == 1 and res.trades[0].pnl > 0
    assert res.trades[0].exit_ts > bars_from_closes(closes).index[199]


def test_bollinger_buys_a_single_crash_and_exits_at_the_mean():
    closes = np.full(120, 100.0) + np.sin(np.arange(120)) * 0.5
    closes[80] = 90.0  # one close far below the lower band
    res = run(BY_NAME["BollingerReversion"](), {"A": bars_from_closes(closes)})
    assert len(res.trades) == 1
    idx = bars_from_closes(closes).index
    assert res.trades[0].entry_ts == idx[81], "bought at the open after the crash close"


def test_momentum_holds_the_fastest_growers():
    n = 400
    bars = {s: bars_from_closes(100 * np.exp(g * np.arange(n))) for s, g in [("SLOW", 0.0002), ("MID", 0.0006), ("FAST", 0.0012)]}
    o, c, tr = align(bars)
    w = BY_NAME["Momentum12_1"](top=1).weights(c)
    held = w[w.sum(axis=1) > 0]
    assert not held.empty and (held["FAST"] == 1.0).all()
    res = run_backtest(o, c, w, FREE, tr)
    assert {t.symbol for t in res.trades} == {"FAST"}


def test_dual_momentum_goes_to_cash_when_trend_turns_negative():
    closes = up_then_down(400, 400, start=100, step=0.2)
    bars = {"A": bars_from_closes(closes)}
    o, c, tr = align(bars)
    w = BY_NAME["DualMomentum"](lookback=126).weights(c)
    idx = c.index
    assert w["A"].iloc[300] == 1.0, "invested during the rise"
    assert w["A"].iloc[-1] == 0.0, "in cash after a long fall"


@pytest.mark.parametrize("cls", ALL, ids=lambda c: c.name)
def test_no_look_ahead(cls):
    """Weights decided at bar t are identical whether or not the future exists."""
    bars = universe(n_symbols=4, n_days=600, seed=3)
    _, closes, _ = align(bars)
    strat = cls(**({"lookback": 126} if "lookback" in cls.params else {}))
    full = strat.weights(closes)
    for cut in [150, 260, 333, 480, 599]:
        part = strat.weights(closes.iloc[: cut + 1])
        pd.testing.assert_frame_equal(full.iloc[: cut + 1], part, check_freq=False, obj=f"{cls.name} @ {cut}")


def test_engine_executes_at_the_next_open_never_the_same_bar():
    closes = gbm(50, 1)
    bars = {"A": bars_from_closes(closes, gap=0.01)}
    o, c, tr = align(bars)
    w = pd.DataFrame(0.0, index=c.index, columns=["A"])
    w.iloc[10:] = 1.0  # decided at the close of bar 10
    res = run_backtest(o, c, w, FREE, tr)
    assert res.fills[0].ts == c.index[11]
    assert res.fills[0].price == pytest.approx(o["A"].iloc[11])
