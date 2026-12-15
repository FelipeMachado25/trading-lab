"""Phase 7 · discovery engine (spec section 12, fase 7)."""
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from synthetic import bars_from_closes, gbm
from tradinglab.backtest import Costs, align
from tradinglab.discovery import engine, rules
from tradinglab.discovery.__main__ import main
from tradinglab.discovery.cvar import cvar_of, mean_cvar
from tradinglab.discovery.ic import information_coefficients
from tradinglab.discovery.llm import BudgetExhausted, NvidiaClient, Unavailable, parse_json
from tradinglab.discovery.portfolio import Account, fill, make_orders, target_weights, to_usd
from tradinglab.discovery.store import MemoryStore
from tradinglab.discovery.validate import build_context, validate_signal
from tradinglab.formula import validate

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "discovery.yml"
GOOD = {"name": "Tendencia con pausa", "idea": "Dentro si el precio supera su media de 10 sesiones.",
        "entry": "close > sma(close, n) and ret(close, 60) > 0.08", "exit": "close < sma(close, n)", "params": {"n": 10}, "grid": {"n": [5, 10, 20]}}


def trend_universe(n=1300):
    t = np.arange(n)
    trend = 100 * np.exp(0.0012 * t) * (1 + 0.03 * np.sin(t / 4))
    fx = bars_from_closes(np.full(n, 1.10))
    return {"SPY": bars_from_closes(gbm(n, 11, drift=0.0001)), "AAA": bars_from_closes(trend),
            "BBB": bars_from_closes(gbm(n, 12, drift=0.0)), "EURUSD=X": fx}


# --- prueba 1: solo arranca con el horario o con el botón, y DISCOVERY_ENABLED=off no hace nada -------------

def test_workflow_triggers_only_on_schedule_or_by_hand():
    text = WORKFLOW.read_text()
    on_block = text.split("\non:\n", 1)[1].split("\nconcurrency:", 1)[0]
    triggers = re.findall(r"^  (\w+):", on_block, flags=re.M)
    assert triggers == ["schedule", "workflow_dispatch"]
    assert "push" not in on_block and "pull_request" not in on_block
    assert "if: vars.DISCOVERY_ENABLED == 'on'" in text  # opt-in: off until you configure it
    assert "timeout-minutes: 30" in text
    assert re.search(r'cron: "30 23 \* \* 1-5"', text)  # after the US close; a day already done is skipped
    secrets = set(re.findall(r"secrets\.(\w+)", text))
    assert secrets == {"DATABASE_URL_DISCOVERY", "DATABASE_URL", "NVIDIA_API_KEY"}


def test_off_switch_does_nothing(capsys):
    assert main([], {"DISCOVERY_ENABLED": "off"}) == 0  # no database URL needed: it never connects
    assert "no hace nada" in capsys.readouterr().out
    assert main([], {"DISCOVERY_ENABLED": "OFF "}) == 0


# --- prueba 2: fórmula fuera de la lista rechazada; nunca se ejecuta Python libre ---------------------------

def test_formula_outside_the_list_is_rejected_and_logged():
    store = MemoryStore()
    bars = trend_universe()
    o, c, t = align({k: v for k, v in bars.items() if k != "EURUSD=X"})
    ctx = build_context(o, c, t, Costs(100_000.0, 0.0005, 1.10))
    summary = {"tested": []}
    for raw in [{"name": "Hack", "entry": "__import__(close) > 0", "params": {}},
                {"name": "Hack2", "entry": "__import__(close).system(close) > 0", "params": {}},
                {"name": "Volumen", "entry": "volume > sma(volume, 20)", "params": {}},
                "esto no es un objeto"]:
        engine._try(store, 1, ctx, raw, rules.threshold(0), summary)
    assert [x["accepted"] for x in store.trials] == [False, False, False, False]
    assert "«__import__» no está en la lista permitida" in store.trials[0]["reason"]
    assert "Carácter no permitido en la fórmula: «.»" in store.trials[1]["reason"]
    assert "«volume» no es una serie" in store.trials[2]["reason"]
    assert store.sigs == []


def test_no_dynamic_code_in_the_engine():
    for f in (ROOT / "tradinglab" / "discovery").glob("*.py"):
        src = f.read_text()
        for banned in ("eval(", "exec(", "__import__", "importlib", "compile("):
            assert banned not in src, f"{f.name}: {banned}"


# --- prueba 3: el año reservado solo se usa en la prueba final y nunca para elegir parámetros ---------------

def test_reserved_year_is_only_used_for_the_final_exam():
    bars = trend_universe()
    del bars["EURUSD=X"]
    o, c, t = align(bars)
    costs = Costs(100_000.0, 0.0005, 1.10)
    spec = validate(GOOD)
    a = validate_signal(spec, build_context(o, c, t, costs), rules.threshold(0))

    # Rewrite the reserved year completely: SPY rallies 50 %, every other symbol crashes.
    o2, c2 = o.copy(), c.copy()
    cut = len(c) - rules.HOLDOUT_DAYS
    path = np.where(np.array(c.columns) == "SPY", 1.0, 0.0)[None, :]
    ramp = np.linspace(1, 1.5, rules.HOLDOUT_DAYS)[:, None] * path + np.linspace(1, 0.5, rules.HOLDOUT_DAYS)[:, None] * (1 - path)
    c2.iloc[cut:] = c.iloc[cut:].to_numpy() * ramp
    o2.iloc[cut:] = o.iloc[cut:].to_numpy() * ramp
    b = validate_signal(spec, build_context(o2, c2, t, costs), rules.threshold(0))

    assert a["params"] == b["params"]  # parameters never depend on the reserved year
    for k in ("score", "dev", "walkForward", "spyWalkForward", "ic", "devTo"):
        assert a["metrics"][k] == b["metrics"][k], k
    assert a["metrics"]["devTo"] < a["metrics"]["holdoutFrom"]
    assert a["metrics"]["holdout"] != b["metrics"]["holdout"]  # only the final exam changes
    assert a["accepted"] and not b["accepted"]
    assert any("año reservado" in r for r in b["reasons"])


# --- prueba 4: el umbral sube con el número de señales probadas ----------------------------------------------

def test_threshold_rises_with_signals_tested():
    seq = [rules.threshold(n) for n in (0, 1, 10, 50, 200, 1000)]
    assert seq[0] | {"tested": 0} == {**rules.BASE, "tested": 0}
    for k in ("minScore", "minWfSharpe", "minHoldoutExcess"):
        values = [s[k] for s in seq]
        assert values == sorted(values) and values[0] < values[-1], k
    assert rules.threshold(100)["minWfSharpe"] == pytest.approx(0.86, abs=0.01)


def test_engine_uses_the_count_of_trials_for_the_threshold():
    store = MemoryStore()
    for i in range(30):
        store.add_trial(1, f"k{i}", "x", False, "r")
    store.add_trial(1, None, "typo", False, "Carácter no permitido")  # never evaluated: does not count
    assert store.count_trials() == 30
    assert rules.threshold(store.count_trials())["minWfSharpe"] > rules.BASE["minWfSharpe"]


def test_rejection_reasons_read_well():
    dev = {"disqualified": [], "score": 38.8}
    wf = {"metrics": {"totalReturn": 0.0, "sharpe": 0.0}}
    reasons = rules.acceptance_reasons(dev, wf, 0.593, {"totalReturn": 0.0, "maxDrawdown": 0.0}, 0.06, rules.threshold(11))
    assert reasons[1] == "Puntuación 38,8 por debajo de 53,7."
    assert reasons[2] == "Sharpe en walk-forward 0,00 por debajo de 0,61."
    assert all(r.endswith(".") and ",," not in r for r in reasons)


# --- pruebas 5 y 6: ciclo de vida ------------------------------------------------------------------------

def live(days, ret, spy, deg=0.0, dd=0.0):
    return {"days": days, "ret": ret, "spyRet": spy, "degradation": deg, "drawdown": dd}


def test_testing_needs_min_days_and_beating_spy():
    assert rules.next_status("testing", live(19, 0.10, 0.01), 0) is None  # great, but too early
    to, why = rules.next_status("testing", live(20, 0.03, 0.01), 0)
    assert to == "active" and "20 días" in why
    to, why = rules.next_status("testing", live(25, 0.01, 0.02), 0)
    assert to == "retired" and "no supera a SPY" in why
    to, why = rules.next_status("testing", live(20, 0.03, 0.01, deg=0.08), 0)
    assert to == "retired" and "peor de lo prometido" in why
    assert rules.next_status("testing", live(30, 0.03, 0.01), rules.MAX_ACTIVE) is None  # waits for a free slot


def test_active_is_retired_on_degradation_or_drawdown_with_reason():
    to, why = rules.next_status("active", live(60, 0.02, 0.01, dd=0.16), 3)
    assert to == "retired" and "Caída en vivo del 16,0 %" in why and "15,0 %" in why
    to, why = rules.next_status("active", live(60, 0.02, 0.01, deg=0.06), 3)
    assert to == "retired" and "Degradación de +6,0 %" in why
    assert rules.next_status("active", live(60, 0.02, 0.01, deg=0.01, dd=0.05), 3) is None


def test_candidates_enter_testing_the_next_day_while_slots_last():
    cands = [{"id": i, "createdDay": "2026-11-26" if i < 4 else "2026-11-27", "ageDays": 1} for i in range(1, 6)]
    moves = rules.promote_candidates(cands, n_testing=3, today_day="2026-11-27")
    assert [(c["id"], to) for c, to, _ in moves] == [(1, "testing"), (2, "testing")]  # 2 free slots; id 4-5 created today
    old = [{"id": 9, "createdDay": "2026-10-01", "ageDays": 57}]
    assert rules.promote_candidates(old, n_testing=5, today_day="2026-11-27")[0][1] == "retired"


# --- cartera del agente, Mean-CVaR e IC ---------------------------------------------------------------

def test_agent_portfolio_orders_and_fills():
    acc = Account(10_000.0)
    target = target_weights({"1": 0.05, "2": 0.05, "3": 0.9}, {"1": {"AAA": 0.5}, "2": {"AAA": 0.5, "SAN.MC": 0.5}, "3": {}})
    assert target == pytest.approx({"AAA": 0.05, "SAN.MC": 0.025})
    prices = {"AAA": 100.0, "SAN.MC": to_usd("SAN.MC", 4.0, 1.10)}
    orders = make_orders(acc, target, prices)
    assert [(o["symbol"], o["side"]) for o in orders] == [("AAA", "buy"), ("SAN.MC", "buy")]
    assert orders[0]["qty"] == 5.0
    r = fill(acc, orders[0], 101.0, slippage=0.0005, commission=1.10)
    assert r["priceUsd"] == pytest.approx(101.0505)
    assert acc.cash == pytest.approx(10_000 - 5 * 101.0505 - 1.10)
    assert acc.positions["AAA"]["qty"] == 5.0
    sell = make_orders(acc, {}, {"AAA": 110.0})
    assert sell == [{"symbol": "AAA", "side": "sell", "qty": 5.0}]
    big = fill(acc, {"symbol": "BBB", "side": "buy", "qty": 1_000_000}, 50.0, 0.0, 1.10)
    assert acc.cash >= 0 and big["qty"] < 1_000_000  # never more than the cash


def test_mean_cvar_prefers_less_tail_risk_and_sums_to_one():
    rng = np.random.default_rng(1)
    calm = rng.normal(0.0006, 0.005, 500)
    wild = rng.normal(0.0006, 0.02, 500)
    w = mean_cvar(pd.DataFrame({"calm": calm, "wild": wild}))
    assert sum(w.values()) == pytest.approx(1.0)
    assert w["calm"] > w["wild"]
    assert cvar_of(pd.Series(wild)) > cvar_of(pd.Series(calm))
    assert mean_cvar(pd.DataFrame({"solo": calm})) == {"solo": 1.0}
    assert mean_cvar(pd.DataFrame()) == {}


def test_information_coefficient_detects_a_predictive_signal():
    idx = pd.date_range("2024-01-01", periods=300, tz="UTC")
    rng = np.random.default_rng(3)
    rets = pd.DataFrame(rng.normal(0, 0.01, (300, 4)), index=idx, columns=list("ABCD"))
    closes = 100 * (1 + rets).cumprod()
    perfect = (closes.shift(-1) / closes - 1)  # knows tomorrow: IC must be ~1
    ic = information_coefficients(perfect, closes)
    assert ic["ic"] > 0.99 and ic["rankIc"] > 0.99
    noise = pd.DataFrame(rng.normal(0, 1, (300, 4)), index=idx, columns=list("ABCD"))
    assert abs(information_coefficients(noise, closes)["ic"]) < 0.15


# --- límites de NVIDIA ------------------------------------------------------------------------------------

class FakeHTTP:
    def __init__(self, replies):
        self.replies, self.calls = list(replies), 0

    def __call__(self, req, timeout):
        self.calls += 1
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        body = json.dumps({"choices": [{"message": {"content": r}}]}).encode()
        return type("R", (), {"read": lambda self: body, "__enter__": lambda self: self, "__exit__": lambda self, *a: None})()


def test_llm_takes_a_slot_per_attempt_backs_off_and_respects_the_budget():
    import urllib.error
    err = urllib.error.HTTPError("u", 429, "busy", {}, None)
    slots, waits = [], []
    http = FakeHTTP([err, err, "ok"])
    llm = NvidiaClient("k", lambda: slots.append(1) or True, budget=60, sleep=waits.append, opener=http, models=(("m", 5),))
    assert llm.complete([{"role": "user", "content": "x"}]) == "ok"
    assert len(slots) == 3 and waits == [1, 2] and llm.used == 3
    tight = NvidiaClient("k", lambda: True, budget=1, sleep=lambda s: None, opener=FakeHTTP(["a", "b"]), models=(("m", 5),))
    tight.complete([])
    with pytest.raises(BudgetExhausted):
        tight.complete([])
    full = NvidiaClient("k", lambda: False, budget=5, sleep=lambda s: None, opener=FakeHTTP([]), slot_wait_s=4)
    with pytest.raises(Unavailable, match="limitador"):
        full.complete([])


def test_llm_falls_back_to_the_fast_model_on_timeout():
    http = FakeHTTP([TimeoutError(), "rápido"])
    llm = NvidiaClient("k", lambda: True, sleep=lambda s: None, opener=http)
    assert llm.complete([]) == "rápido" and http.calls == 2


def test_parse_json_tolerates_fences():
    assert parse_json('Claro:\n```json\n{"proposals": [{"name": "a"}]}\n```') == {"proposals": [{"name": "a"}]}
    with pytest.raises(ValueError):
        parse_json("nada")


# --- ejecución completa, varios días ----------------------------------------------------------------------

class FakeLLM:
    models = (("fake-model", 1),)

    def __init__(self, proposals):
        self.proposals, self.used, self.calls = proposals, 0, []

    def complete(self, messages, max_tokens=4000):
        self.used += 1
        system = messages[0]["content"]
        self.calls.append(system[:40])
        if "Resume" in system:
            return "Hoy se probó una señal."
        if "Mejora UNA señal" in system:
            return json.dumps({**GOOD, "params": {"n": 12}, "name": "Variación"})
        out, self.proposals = self.proposals, []
        return json.dumps({"proposals": out})


def test_full_runs_over_days_candidate_testing_active_and_portfolio():
    full = trend_universe()
    store = MemoryStore()
    llm = FakeLLM([GOOD, {"name": "Mala", "entry": "close < sma(close, 10)", "params": {}}])
    n = len(full["SPY"])
    days = list(range(n - 30, n))  # 30 consecutive market days

    def loader(cut):
        return lambda symbols: {s: full[s].iloc[: cut + 1] for s in symbols if s in full}

    out = engine.run(store, loader(days[0]), llm, engine.Settings(["SPY", "AAA", "BBB"], 2, 10_000.0), "manual")
    assert [t["accepted"] for t in out["tested"]] == [True, False]
    assert [s["status"] for s in store.sigs] == ["candidate"]
    assert store.notes and store.notes[0][1] == "Hoy se probó una señal."
    assert store.runs[0]["ok"] is True and store.runs[0]["requests"] == 2

    engine.run(store, loader(days[1]), llm, engine.Settings(["SPY", "AAA", "BBB"], 2, 10_000.0))
    s = store.sigs[0]
    assert s["status"] == "testing" and s["live"]["start"] == engine._day(full["SPY"].index[days[1]])
    assert any(t["status"] == "pending" for t in store.trades)  # its 5 % sleeve is bought at the next open

    for d in days[2:]:
        engine.run(store, loader(d), llm, engine.Settings(["SPY", "AAA", "BBB"], 0, 10_000.0))
    s = store.sigs[0]
    assert s["live"]["days"] >= 20
    statuses = [(e["from"], e["to"]) for e in store.events if e["signal"] == 1]
    assert statuses[:2] == [(None, "candidate"), ("candidate", "testing")]
    assert len(statuses) >= 3 and statuses[2][0] == "testing"  # judged after 20 days: promoted or retired, with a reason
    assert all(e["reason"] for e in store.events)
    filled = [t for t in store.trades if t["status"] == "filled"]
    assert filled and all(t["fillDay"] > t["decidedDay"] for t in filled)  # always at a later open
    assert len(store.equity) == len(days)
    assert store.acc["cash"] >= 0


def test_ai_steps_stop_cleanly_when_the_budget_runs_out():
    full = trend_universe()
    store = MemoryStore()

    class Broke:
        models = (("m", 1),)
        used = 60

        def complete(self, *a, **k):
            raise BudgetExhausted("presupuesto de 60 peticiones agotado")

    out = engine.run(store, lambda syms: {s: full[s] for s in syms if s in full}, Broke(), engine.Settings(["SPY", "AAA", "BBB"], 5, 10_000.0))
    assert "Pasos con IA interrumpidos" in out["ai"] and store.runs[0]["ok"] is True
    assert "portfolio" in out


def test_engine_never_touches_felipes_account():
    for f in (ROOT / "tradinglab" / "discovery").glob("*.py"):
        assert not re.search(r"paper_(accounts|orders|fills|positions)", f.read_text()), f.name


# --- aprendizaje del motor y proveedor del modelo ---------------------------------------------------------

from tradinglab.discovery import learning  # noqa: E402
from tradinglab.discovery.llm import LlmClient, client_from_env  # noqa: E402


def test_family_is_the_set_of_indicators_ignoring_helpers():
    assert learning.family({"entry": "rsi(close, 2) < 10 and close > sma(close, 200)", "exit": "rsi(close, 2) > 70"}) == "rsi+sma"
    assert learning.family({"entry": "close > lag(highest(close, 20), 1)", "exit": None}) == "breakout"
    assert learning.family({"entry": "close < bb_lower(close, 20, 2)", "exit": "close > bb_upper(close, 20, 2)"}) == "bollinger"
    assert learning.family({"entry": "close > 10", "exit": ""}) == "precio"
    assert learning.family_from_label("RSI2_Volatility_Target") == "rsi+volatility"


def _trial(label, fam, gap, accepted=False):
    return {"label": label, "accepted": accepted, "reason": "r", "family": fam,
            "spec": {"entry": "close > sma(close, n)", "exit": None, "params": {"n": 10}},
            "metrics": {"walkForward": {"totalReturn": 0.5 + gap}, "spyWalkForward": 0.5}}


def test_history_marks_exhausted_families_near_misses_and_seed_winners():
    trials = [_trial(f"rsi{i}", "rsi", -0.3) for i in range(learning.EXHAUST_AFTER)] + [_trial("sma", "sma", -0.01), _trial("ok", "rank+ret", 0.1, True)]
    h = learning.build_history(trials, [], [])
    assert h["familiasAgotadas"] == ["rsi"]
    assert h["casiPasan"][0]["señal"] == "sma"
    assert h["ganadoras"][0]["señal"] == "ok" and len(h["ganadoras"]) == 1 + len(learning.SEED_WINNERS)
    assert h["familias"]["rsi"]["probadas"] == learning.EXHAUST_AFTER
    seed = learning.family(learning.SEED_WINNERS[0])  # rsi+sma: the 50/200 winner's family can always be varied
    h = learning.build_history([_trial(f"t{i}", seed, -0.3) for i in range(learning.EXHAUST_AFTER + 2)], [], [])
    assert seed not in h["familiasAgotadas"]


def test_exhausted_family_is_rejected_without_raising_the_threshold():
    store = MemoryStore()
    for i in range(learning.EXHAUST_AFTER):
        store.add_trial(1, f"k{i}", f"x{i}", False, "r", "rsi", {"entry": f"rsi(close, {i + 2}) < 10", "exit": None, "params": {}})
    summary = {"tested": []}
    before = store.count_trials()
    engine._try(store, 1, None, {"name": "Otra RSI", "entry": "rsi(close, 3) < 5", "params": {}}, {}, summary,
                exhausted=set(store.history()["familiasAgotadas"]))
    assert "Familia agotada" in summary["tested"][0]["reason"] and store.count_trials() == before


def test_llm_provider_nvidia_by_default_or_local_server():
    assert client_from_env({}, lambda: True) is None
    nv = client_from_env({"NVIDIA_API_KEY": "k"}, lambda: True)
    assert nv.nvidia and nv.url.endswith("integrate.api.nvidia.com/v1/chat/completions")
    local = client_from_env({"LLM_BASE_URL": "http://localhost:11434/v1", "LLM_MODEL": "qwen3:14b"}, lambda: True)
    assert not local.nvidia and local.api_key is None and local.models == (("qwen3:14b", 300),)
    with pytest.raises(ValueError):
        client_from_env({"LLM_BASE_URL": "http://localhost:11434/v1"}, lambda: True)


def test_local_server_gets_no_nvidia_only_fields_and_no_auth_header():
    seen = {}

    class Res:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps({"choices": [{"message": {"content": "hola"}}]}).encode()

    def opener(req, timeout):
        seen["body"], seen["auth"], seen["url"] = json.loads(req.data), req.get_header("Authorization"), req.full_url
        return Res()

    c = LlmClient(None, lambda: True, models=(("m", 5),), opener=opener, base_url="http://localhost:11434/v1/")
    assert c.complete([{"role": "user", "content": "x"}]) == "hola"
    assert "chat_template_kwargs" not in seen["body"] and seen["auth"] is None and seen["url"] == "http://localhost:11434/v1/chat/completions"


def test_fallback_schedule_skips_a_day_already_done_by_the_daily_run():
    full = trend_universe()
    store = MemoryStore()
    loader = lambda symbols: {s: full[s] for s in symbols if s in full}  # noqa: E731
    settings = engine.Settings(["SPY", "AAA", "BBB"], 0, 10_000.0)
    first = engine.run(store, loader, None, settings, "daily")
    again = engine.run(store, loader, None, settings, "schedule")
    assert first["runId"] == 1 and again["runId"] is None and "ya tiene" in again["skipped"] and len(store.runs) == 1
    assert engine.run(store, loader, None, settings, "manual")["runId"] == 2  # by hand it always runs


def test_env_file_fills_missing_settings_only(tmp_path):
    from tradinglab.discovery.__main__ import load_env_file
    f = tmp_path / ".env.local"
    f.write_text("DATABASE_URL='postgres://x'\nexport LLM_MODEL=\"qwen3:14b\"\nNVIDIA_API_KEY=from-file\n# comment\n")
    env = {"NVIDIA_API_KEY": "real"}
    load_env_file(str(f), env)
    assert env == {"NVIDIA_API_KEY": "real", "DATABASE_URL": "postgres://x", "LLM_MODEL": "qwen3:14b"}
