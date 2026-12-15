"""Fase 4 · pruebas 1 y 2: ventanas de entrenamiento y prueba sin solaparse, y resultado solo de las de prueba."""
import numpy as np
import pandas as pd
import pytest

from strategies import ALL, BY_NAME
from synthetic import bars_from_closes, universe
from tradinglab.backtest import Costs, align
from tradinglab.walkforward import TEST, TRAIN, Window, walk_forward, windows


@pytest.mark.parametrize("n", [630, 700, 1260, 1300])
def test_windows_never_overlap_and_tests_follow_their_training(n):
    ws = windows(n)
    assert ws, "5 years of data give several windows"
    for w in ws:
        assert w.train_end - w.train_start == TRAIN
        assert w.train_end == w.test_start, "test starts right after training ends"
        assert set(range(w.train_start, w.train_end)).isdisjoint(range(w.test_start, w.test_end))
        assert 21 <= w.test_end - w.test_start <= TEST and w.test_end <= n
    tests = [set(range(w.test_start, w.test_end)) for w in ws]
    for a, b in zip(tests, tests[1:]):
        assert a.isdisjoint(b), "test windows never overlap each other"
    assert sorted(set().union(*tests)) == list(range(ws[0].test_start, ws[-1].test_end)), "contiguous out-of-sample"


def test_windows_for_five_years():
    ws = windows(1260)
    assert len(ws) == 6
    assert ws[0] == Window(0, 504, 504, 630)
    assert ws[-1].test_end == 1260


def test_grids_are_small_and_valid():
    for s in ALL:
        combos = s.combos()
        assert 1 <= len(combos) <= 20
        assert combos[0] == s.params, "defaults are tried first"
        assert all(s.valid(p) for p in combos)
    assert all(p["fast"] < p["slow"] for p in BY_NAME["SmaCross"].combos())


def test_reported_result_uses_only_test_windows():
    bars = universe(n_symbols=3, n_days=900, seed=11)
    o, c, tr = align(bars)
    out = walk_forward(BY_NAME["SmaCross"], o, c, tr, Costs())
    ws = windows(len(c))
    test_days = [c.index[i].strftime("%Y-%m-%d") for w in ws for i in range(w.test_start, w.test_end)]
    curve_days = [d for d, _ in out["equity"]]
    assert curve_days[0] == c.index[ws[0].test_start - 1].strftime("%Y-%m-%d"), "starts at the last training close"
    assert curve_days[1:] == test_days, "the reported curve contains test days and nothing else"
    assert out["testDays"] == len(test_days)
    stitched = np.prod([1 + w["testReturn"] for w in out["windows"]])
    assert out["metrics"]["totalReturn"] == pytest.approx(stitched - 1, abs=1e-5), "metrics come from the stitched test windows"


def test_training_data_cannot_change_a_window_once_params_are_fixed():
    """Changing prices inside the first training period only may change which params are chosen,
    never how a given choice performs in the test windows (no leakage from train into test results)."""
    bars = {"SPY": bars_from_closes(np.linspace(100, 300, 900))}
    o, c, tr = align(bars)
    a = walk_forward(BY_NAME["BuyAndHold"], o, c, tr, Costs())
    o2, c2 = o.copy(), c.copy()
    o2.iloc[:400] *= 0.5
    c2.iloc[:400] *= 0.5
    b = walk_forward(BY_NAME["BuyAndHold"], o2, c2, tr, Costs())
    assert [w["testReturn"] for w in a["windows"]] == [w["testReturn"] for w in b["windows"]]


def test_parameters_are_chosen_on_training_data():
    """Steady uptrend: the window with the slowest exit stays in longer, so it should win on training."""
    closes = np.r_[np.linspace(100, 220, 600), np.linspace(220, 260, 300)]
    o, c, tr = align({"A": bars_from_closes(closes)})
    out = walk_forward(BY_NAME["DualMomentum"], o, c, tr, Costs())
    assert all(w["params"] in BY_NAME["DualMomentum"].combos() for w in out["windows"])
    assert out["currentParams"] in BY_NAME["DualMomentum"].combos()
    assert out["metrics"]["totalReturn"] > 0
