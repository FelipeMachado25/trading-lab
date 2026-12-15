"""Phase 6 · agent proposals: closed formula language, restricted evaluation, maximum per run, acceptance threshold."""
import builtins
import socket
import subprocess
from datetime import timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from conftest import Clock
from synthetic import bars_from_closes, gbm, universe
from tradinglab import formula, lab, proposals
from tradinglab.backtest import align
from tradinglab.cache import MarketCache, MemoryRepo

GOOD = {"name": "Trend with pause", "idea": "In while the price is above its 10-session average.",
        "entry": "close > sma(close, n) and ret(close, 60) > 0.08", "exit": "close < sma(close, n)", "params": {"n": 10}, "grid": {"n": [5, 10, 20]}}
BAD = {"name": "Contra corriente", "idea": "Compra cuando cae.", "entry": "close < sma(close, 10)", "params": {}}


# --- prueba 1: operador fuera de la lista -----------------------------------------------------------------

@pytest.mark.parametrize("text, reason", [
    ("foo(close, 3) > 1", "\"foo\" is not in the allowed list"),
    ("__import__('os') > 0", "Character not allowed"),
    ("__import__(close) > 0", "\"__import__\" is not in the allowed list"),
    ("open(close) > 0", "\"open\" is not in the allowed list"),
    ("eval(close)", "\"eval\" is not in the allowed list"),
    ("close.__class__", "Character not allowed"),
    ("lambda: 1", "Character not allowed"),
    ("close > sma(close, -5)", "periods and factors must be a number or a parameter"),
    ("close > lag(close, 0 - 1)", "periods and factors must be a number or a parameter"),
    ("close > sma(close, 999)", "the period must be an integer between 1 and 260"),
    ("close > sma(close, 2.5)", "the period must be an integer"),
    ("close > sma(close)", "needs 2 argument(s)"),
    ("volume > 0", "\"volume\" is not an allowed series, parameter or function"),
    ("close > sma", "is a function: use it with parentheses"),
    ("1 < close < 2", "Chain comparisons"),
    ("close >", "ends too early"),
    ("close > 1 1", "Extra text"),
    ("", "empty"),
    ("close > " + " + ".join(["1"] * 120), "too"),
    ("(" * 20 + "close" + ")" * 20, "nested too deeply"),
])
def test_formula_outside_the_closed_list_is_rejected(text, reason):
    with pytest.raises(formula.FormulaError) as e:
        formula.validate({"name": "x", "entry": text, "params": {}})
    assert reason in str(e.value)


@pytest.mark.parametrize("params, reason", [
    ({"sma": 3}, "Invalid parameter name"),
    ({"close": 3}, "Invalid parameter name"),
    ({"n": "20"}, "must be a number"),
    ({"n": True}, "must be a number"),
    ({"n": 1e9}, "must be a number"),
    ({f"p{i}": 1 for i in range(7)}, "at most 6"),
])
def test_bad_params_are_rejected(params, reason):
    with pytest.raises(formula.FormulaError) as e:
        formula.validate({"name": "x", "entry": "close > 0", "params": params})
    assert reason in str(e.value)


def test_params_dot_name_is_the_same_parameter():
    a = formula.validate({"name": "x", "entry": "sma(close, params.fast) > sma(close, slow)", "params": {"fast": 10, "slow": 30}})
    assert formula.parse(a["entry"], a["params"]) == formula.parse("sma(close, fast) > sma(close, slow)", a["params"])
    with pytest.raises(formula.FormulaError, match="Character not allowed"):
        formula.validate({"name": "x", "entry": "close.params > 1", "params": {}})
    with pytest.raises(formula.FormulaError, match="\"nope\" is not an allowed series"):
        formula.validate({"name": "x", "entry": "close > params.nope", "params": {}})


def test_grid_limits():
    spec = formula.validate({"name": "x", "entry": "close > sma(close, a) + b + c", "params": {"a": 10, "b": 0, "c": 1},
                             "grid": {"a": [5, 10, 20], "b": [0, 1, 2], "c": [0, 1, 2]}})
    sizes = [len(v) for v in spec["grid"].values()]
    assert np.prod(sizes) <= 20 and all(n >= 2 for n in sizes)  # trimmed from 27, every parameter still varies
    assert spec["grid"]["a"][0:2] == [5, 10] or 10 in spec["grid"]["a"]
    assert all(spec["params"][k] in v for k, v in spec["grid"].items())  # the declared values survive
    assert formula.validate({"name": "x", "entry": "close > sma(close, a)", "params": {"a": 7}, "grid": {"a": [5, 10]}})["grid"]["a"] == [7, 5, 10]
    with pytest.raises(formula.FormulaError, match="the period must be an integer"):
        formula.validate({"name": "x", "entry": "close > sma(close, a)", "params": {"a": 5}, "grid": {"a": [5, 400]}})


def test_every_operator_runs_and_the_reference_lists_them_all():
    bars = universe(n_symbols=3, n_days=320)
    _, closes, _ = align(bars)
    texts = [
        "sma(close, 5) > ema(close, 5) or rsi(close, 14) < 30 or macd(close, 12, 26) > macd_signal(close, 12, 26, 9)"
        " or close > bb_upper(close, 20, 2) or close < bb_lower(close, 20, 2) or ret(close, 5) > 0.01",
        "volatility(close, 20) < 0.1 or close >= highest(close, 20) or close <= lowest(close, 20)"
        " or zscore(close, 20) > 1 or lag(close, 1) > close or rank(ret(close, 20)) > 0.5",
        "cross_above(close, sma(close, 10)) or cross_below(close, sma(close, 10)) or abs(ret(close, 1)) > 0.02"
        " or min(close, 100) == max(close, 100)",
    ]
    for text in texts:
        spec = formula.validate({"name": "todos", "entry": text, "params": {}})
        w = formula.formula_class(spec, "F0")().weights(closes)
        assert w.shape == closes.shape and w.notna().all().all() and (w >= 0).all().all()
    text = " ".join(texts)
    ref = formula.reference()
    for name in formula.FUNCTIONS:
        assert f"{name}(" in ref and f"{name}(" in text


# --- prueba 2: entorno restringido -----------------------------------------------------------------------

def test_evaluation_touches_neither_network_nor_files(monkeypatch):
    bars = universe(n_symbols=3, n_days=400)
    _, closes, _ = align(bars)
    spec = formula.validate({"name": "x", "entry": "rank(ret(close, n)) > 0.5 and rsi(close, 14) < 70", "exit": "cross_below(close, sma(close, 50))", "params": {"n": 20}})
    cls = formula.formula_class(spec, "F0")

    def forbidden(*a, **k):
        raise AssertionError("I/O during formula evaluation")
    monkeypatch.setattr(socket.socket, "connect", forbidden)
    monkeypatch.setattr(socket, "create_connection", forbidden)
    monkeypatch.setattr(builtins, "open", forbidden)
    monkeypatch.setattr(subprocess, "Popen", forbidden)
    w = cls().weights(closes)
    assert w.to_numpy().sum() > 0


def test_the_compiler_never_uses_dynamic_code():
    src = Path(formula.__file__).read_text().replace("re.compile(", "")  # regex compile, not code
    for banned in ("eval(", "exec(", "compile(", "__import__", "getattr(", "importlib", "subprocess", "socket", "open("):
        assert banned not in src.replace('"open(', "").replace('\\"open\\"', ""), banned


def test_formulas_cannot_look_ahead():
    bars = universe(n_symbols=4, n_days=500, seed=3)
    _, closes, _ = align(bars)
    spec = formula.validate({"name": "x", "entry": "rank(ret(close, 20)) > 0.6 and close > bb_lower(close, 20, 2)",
                             "exit": "zscore(close, 30) > 1.5 or cross_below(close, ema(close, 50))", "params": {}})
    strat = formula.formula_class(spec, "F0")()
    full = strat.weights(closes)
    for cut in [100, 260, 401, 499]:
        pd.testing.assert_frame_equal(full.iloc[: cut + 1], strat.weights(closes.iloc[: cut + 1]), check_freq=False)


# --- pruebas 3 y 4: máximo por ejecución y umbral de aceptación ------------------------------------------

def _trend_universe(n=1300):
    t = np.arange(n)
    trend = 100 * np.exp(0.0012 * t) * (1 + 0.03 * np.sin(t / 4))
    return {"SPY": bars_from_closes(gbm(n, 11, drift=0.0001)), "AAA": bars_from_closes(trend), "BBB": bars_from_closes(gbm(n, 12, drift=0.0))}


def _run(bars):
    repo = MemoryRepo()
    for s, b in bars.items():
        repo.upsert(s, "1d", b)
    clock = Clock(bars["SPY"].index[-1].to_pydatetime() + timedelta(hours=22))
    cache = MarketCache(repo, type("P", (), {"name": "fake", "get_bars": lambda *a: pd.DataFrame()})(), clock)
    store = lab.MemoryLabStore()
    out = lab.run(cache, store, list(bars))
    return cache, store, out["id"]


LENIENT = {"minScore": 0.0, "minWfSharpe": 0.0}


def test_maximum_proposals_per_run_is_respected(monkeypatch):
    cache, store, run_id = _run(_trend_universe())
    monkeypatch.setenv("AGENT_MAX_PROPOSALS", "2")
    many = [{"name": f"p{i}", "entry": f"close > sma(close, {5 + i})", "params": {}} for i in range(7)]
    res = lab.propose(cache, store, run_id, many, "agent")
    assert len(res["results"]) == 2 and res["ignored"] == 5 and res["max"] == 2
    assert len(store.proposals) == 2


def test_saved_only_above_threshold_and_reason_recorded_otherwise():
    cache, store, run_id = _run(_trend_universe())
    payload = store.get_run(run_id)
    window = lab._window(cache, payload)
    lab._benchmark_wf(store, run_id, payload, *window)
    junk = {"name": "Mala", "entry": "close > foo(close)", "params": {}}
    res = proposals.evaluate_proposals(window, payload, store, run_id, [GOOD, BAD, junk, GOOD], "agent", max_n=5, thresholds=LENIENT)
    good, bad, invalid, dup = res["results"]

    assert good["status"] == "accepted", good["reasons"]
    assert good["name"] == "F1" and good["reasons"] == []
    assert good["result"]["walkForward"]["totalReturn"] > good["result"]["spyWalkForward"]

    assert bad["status"] == "rejected" and bad["name"] is None
    assert any("Doesn't beat SPY in the walk-forward test windows" in r for r in bad["reasons"])

    assert invalid["status"] == "invalid" and "\"foo\" is not in the allowed list" in invalid["reasons"][0]
    assert dup["status"] == "invalid" and "This exact formula with these parameters was already tested" in dup["reasons"][0] and "#1" in dup["reasons"][0]

    # Every verdict is recorded, but only the accepted one enters the next tournament.
    assert [p["status"] for p in store.proposals] == ["accepted", "rejected", "invalid", "invalid"]
    assert store.accepted_proposals(10) == [{"name": "F1", "spec": good["spec"]}]
    out = lab.run(cache, store, ["SPY", "AAA", "BBB"])
    run2 = store.get_run(out["id"])
    f1 = next(r for r in run2["results"] if r["name"] == "F1")
    assert f1["label"] == "Trend with pause" and f1["formula"]["entry"] == GOOD["entry"]
    wf = lab.walkforward(cache, store, out["id"], "F1")  # resolvable from the payload alone
    assert wf["strategy"] == "F1"


def test_a_strict_threshold_rejects_with_its_reason():
    cache, store, run_id = _run(_trend_universe())
    payload = store.get_run(run_id)
    window = lab._window(cache, payload)
    lab._benchmark_wf(store, run_id, payload, *window)
    res = proposals.evaluate_proposals(window, payload, store, run_id, [GOOD], "manual", thresholds={"minScore": 101.0, "minWfSharpe": 50.0})
    r = res["results"][0]
    assert r["status"] == "rejected"
    assert any("below the threshold of 101" in x for x in r["reasons"])
    assert any("Walk-forward Sharpe" in x and "minimum of 50.00" in x for x in r["reasons"])
    assert store.accepted_proposals(10) == []


def test_acceptance_reasons_known_case():
    result = {"score": 40.0, "disqualified": [{"code": "max_drawdown", "value": 0.253, "limit": 0.2}, {"code": "few_trades", "value": 7, "limit": 20}]}
    wf = {"metrics": {"totalReturn": 0.12, "sharpe": 0.31}}
    assert proposals.acceptance(result, wf, 0.691, {"minScore": 50, "minWfSharpe": 0.5}) == [
        "Disqualified: max drawdown 25.3% (limit 20%).",
        "Disqualified: only 7 trades in 5 years (minimum 20).",
        "Doesn't beat SPY in the walk-forward test windows (+12.0% vs +69.1%).",
        "Score 40.00 below the threshold of 50.",
        "Walk-forward Sharpe 0.31 below the minimum of 0.50.",
    ]
    ok = {"score": 60.0, "disqualified": []}
    assert proposals.acceptance(ok, {"metrics": {"totalReturn": 0.8, "sharpe": 1.1}}, 0.691, {"minScore": 50, "minWfSharpe": 0.5}) == []


def test_thresholds_and_max_from_env():
    assert proposals.thresholds_from_env({}) == {"minScore": 50.0, "minWfSharpe": 0.5}
    assert proposals.thresholds_from_env({"PROPOSAL_MIN_SCORE": "65", "PROPOSAL_MIN_WF_SHARPE": "x"}) == {"minScore": 65.0, "minWfSharpe": 0.5}
    assert proposals.max_from_env({}) == 5 and proposals.max_from_env({"AGENT_MAX_PROPOSALS": "99"}) == 20
