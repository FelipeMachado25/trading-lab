"""Strategy replay (Portfolio tab): costs, no lookahead, SPY sanity, insights, and the real-data reproduction."""
from __future__ import annotations

import os

import numpy as np
import pandas as pd
import pytest

from tradinglab import replay
from tradinglab.backtest import Costs

SPEC = {"name": "Trend", "entry": "close > sma(close, n)", "exit": None, "params": {"n": 50}, "grid": {"n": [20, 50]}}


def synthetic(symbols, days=1600, seed=7, end="2026-12-15"):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range(end=end, periods=days, tz="UTC")
    out = {}
    for k, s in enumerate(symbols):
        r = rng.normal(0.0004 + 0.0001 * k, 0.012, days)
        close = 100 * np.exp(np.cumsum(r))
        open_ = close * np.exp(rng.normal(0, 0.003, days))
        out[s] = pd.DataFrame({"open": open_, "high": np.maximum(open_, close), "low": np.minimum(open_, close),
                               "close": close, "volume": 1e6}, index=idx)
    return out


ALL = sorted(set(replay.DEFAULT_UNIVERSE) | set(replay.WATCHLIST))


def loader(bars):
    def load(symbols, as_of):
        end = pd.Timestamp(as_of, tz="UTC")
        return {s: bars[s][bars[s].index <= end] for s in symbols if s in bars}
    return load


def frames(prices: list[float]):
    idx = pd.bdate_range("2026-01-01", periods=len(prices), tz="UTC")
    o = pd.DataFrame({"SPY": prices}, index=idx)
    return o, o.copy(), o.notna()


def test_fee_and_slippage_math():
    o, c, t = frames([100.0] * 5)
    sim = replay.rebalance_sim(o, c, t, {0}, {"SPY": 1.0}, Costs(100_000, 0.0005, 1.10))
    price = 100 * 1.0005
    q = np.floor((100_000 - 1.10) / price * 10_000) / 10_000
    cash = 100_000 - q * price - 1.10
    assert sim.fills == [(c.index[1], "SPY", q, price)]
    assert sim.equity.iloc[1] == pytest.approx(cash + q * 100, abs=1e-6)
    st = replay.stats(sim, c.index, c, Costs(100_000, 0.0005, 1.10))
    assert st["fees"] == 1.10 and st["trades"] == 1
    assert st["slippage"] == pytest.approx(q * price * 0.0005 / 1.0005, abs=0.01)
    assert cash / sim.equity.iloc[-1] < 0.02  # fully invested: cash ≤ 2% after the rebalance


def test_monthly_rebalance_stays_fully_invested():
    bars = synthetic(replay.WATCHLIST, days=300)
    o, c, t = replay.align(bars)
    sim = replay.rebalance_sim(o, c, t, {0} | replay.month_ends(c.index), {s: 1 / 8 for s in replay.WATCHLIST})
    ex = replay.exposure(sim, c)
    assert (ex.iloc[2:] > 0.98).all()
    months = {ts.strftime("%Y-%m") for ts, *_ in sim.fills}
    assert len(months) >= 13  # one rebalance per month


def test_no_lookahead_future_prices_do_not_change_the_past():
    bars = synthetic(ALL)
    base = replay.replay(loader(bars), signals={"A": SPEC, "B": {**SPEC, "name": "B", "params": {"n": 20}}})
    cut = base["strategies"][0]["equity"][len(base["strategies"][0]["equity"]) // 2][0]
    shocked = {s: b.copy() for s, b in bars.items()}
    for b in shocked.values():  # change everything strictly after `cut`
        later = b.index > pd.Timestamp(cut, tz="UTC")
        b.loc[later, ["open", "close"]] *= 1.5
    alt = replay.replay(loader(shocked), signals={"A": SPEC, "B": {**SPEC, "name": "B", "params": {"n": 20}}})
    for s0, s1 in zip(base["strategies"], alt["strategies"]):
        before = [v for d, v in s0["equity"] if d <= cut]
        assert before == [v for d, v in s1["equity"] if d <= cut], s0["key"]


def test_spy_line_is_the_engines_benchmark_and_the_footnote_is_plain_spy():
    from strategies.builtin import BuyAndHold
    from tradinglab.walkforward import walk_forward

    bars = synthetic(ALL)
    out = replay.replay(loader(bars), signals={"A": SPEC, "B": {**SPEC, "name": "B"}})
    spy = next(s for s in out["strategies"] if s["key"] == "spy")
    # Like for like: the SPY line is exactly the engine's walk-forward benchmark (spy_wf in the validation context).
    o, c, t = replay.engine_frames(loader(bars))
    _, _, ctx = replay.replay_window(o, c, t)
    od, cd, td = ctx.dev()
    engine = walk_forward(BuyAndHold, od[["SPY"]], cd[["SPY"]], td[["SPY"]], replay.COSTS)["metrics"]["totalReturn"]
    assert spy["metrics"]["totalReturn"] == pytest.approx(engine, abs=1e-6)
    # The footnote is plain SPY: bought at the first open, held to the last close; within 0.1% of the raw price change.
    px = bars["SPY"]
    days = [pd.Timestamp(d, tz="UTC") for d, _ in spy["equity"]]
    raw = px["close"].loc[days[-1]] / px["open"].loc[days[1]] - 1
    assert (1 + out["plainSpy"]) / (1 + raw) == pytest.approx(1, abs=0.001)
    assert f"{out['plainSpy'] * 100:+.1f}%" in out["footnote"] and "skips overnight gaps" in out["footnote"]
    assert "hold cash when their rule is out" in out["tableNote"] and "hindsight" in out["tableNote"]


def test_signal_line_is_exactly_the_engines_walk_forward():
    from tradinglab.formula import formula_class, validate
    from tradinglab.walkforward import walk_forward

    bars = synthetic(ALL)
    out = replay.replay(loader(bars), signals={"A": SPEC, "B": {**SPEC, "name": "B"}})
    o, c, t = replay.engine_frames(loader(bars))
    _, _, ctx = replay.replay_window(o, c, t)
    od, cd, td = ctx.dev()
    engine = walk_forward(formula_class(validate(SPEC), "x"), od, cd, td, replay.COSTS)["metrics"]["totalReturn"]
    assert next(s for s in out["strategies"] if s["key"] == "accepted")["metrics"]["totalReturn"] == pytest.approx(engine, abs=1e-6)


def test_time_invested_is_a_share_between_0_and_1():
    bars = synthetic(ALL)
    out = replay.replay(loader(bars), signals={"A": SPEC, "B": {**SPEC, "name": "B"}})
    for st in out["strategies"]:
        assert 0 <= st["metrics"]["timeInvested"] <= 1.0001, st["key"]


def test_insights_are_rules_on_the_numbers():
    bars = synthetic(ALL)
    out = replay.replay(loader(bars), signals={"A": SPEC, "B": {**SPEC, "name": "B"}})
    assert len(out["insights"]) == 3
    assert "SPY" in out["insights"][0] and "Trading costs took $" in out["insights"][1] and "Hindsight" in out["insights"][2]
    assert out["label"] == replay.LABEL and out["capital"] == 100_000
    assert all(s["equity"][0][1] == 100_000 for s in out["strategies"])


@pytest.mark.smoke
@pytest.mark.skipif(not os.environ.get("REPLAY_DATABASE_URL"), reason="needs the production bars (REPLAY_DATABASE_URL)")
def test_near_miss_reproduces_the_engine_result():
    """The engine logged Ret_Momentum_Filtro_Tendencia at +54.4% vs SPY +58.1% (run 49511674557)."""
    import psycopg

    from tradinglab.db import PgRepo

    with psycopg.connect(os.environ["REPLAY_DATABASE_URL"]) as conn:
        out = replay.replay(replay.db_loader(PgRepo(conn)))
    near = next(s for s in out["strategies"] if s["key"] == "nearMiss")
    assert near["metrics"]["totalReturn"] == pytest.approx(0.544, abs=0.005)
    spy = next(s for s in out["strategies"] if s["key"] == "spy")
    assert spy["metrics"]["totalReturn"] == pytest.approx(0.581206, abs=1e-5)  # the engine's own SPY benchmark
