"""One discovery run (spec section 13), in order:
0. fill the agent's pending orders at today's open (decided at the previous run's close)
1. Evaluate (no AI)   live trial of every testing/active signal
2. Curate   (no AI)   promote, keep or retire, with the reason; candidates from earlier days enter testing
3. Improve  (AI)      at most 1 variation per active signal
4. Discover (AI)      up to DISCOVERY_MAX_PROPOSALS new signals
5. Validate           every proposal: walk-forward + reserved year + rising threshold → candidate or rejected
6. Allocate (no AI)   Fridays: Mean-CVaR across active signals; then rebalance orders for the next open
7. Summarize (AI)     one call: a Spanish note in agent_notes
AI steps stop when the request budget runs out; the run then finishes the non-AI steps and says so."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import timedelta

import pandas as pd

from tradinglab.backtest import Costs, align, run_backtest
from tradinglab.formula import FormulaError, formula_class, key, validate
from tradinglab.tournament import BENCHMARK, YEARS

from . import prompts, rules
from .learning import family
from .cvar import mean_cvar
from .live import live_trial
from .llm import BudgetExhausted, Unavailable, parse_json
from .portfolio import FX_SYMBOL, Account, fill, make_orders, target_weights, to_usd
from .validate import build_context, validate_signal

DEFAULT_UNIVERSE = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "ASML", "SAN.MC", "ITX.MC"]


@dataclass
class Settings:
    universe: list[str] = field(default_factory=lambda: list(DEFAULT_UNIVERSE))
    max_proposals: int = 5
    starting_cash: float = 10_000.0
    costs: Costs = field(default_factory=lambda: Costs(10_000.0, 0.0005, 1.10))

    @classmethod
    def from_env(cls, env=os.environ) -> "Settings":
        uni = [s.strip().upper() for s in env.get("DISCOVERY_UNIVERSE", "").split(",") if s.strip()] or list(DEFAULT_UNIVERSE)
        if BENCHMARK not in uni:
            uni.insert(0, BENCHMARK)
        cash = float(env.get("AGENT_STARTING_CASH", 10_000) or 10_000)
        try:
            n = max(0, min(10, int(env.get("DISCOVERY_MAX_PROPOSALS", 5))))
        except ValueError:
            n = 5
        return cls(uni, n, cash, Costs(cash, float(env.get("PAPER_SLIPPAGE", 0.0005) or 0.0005), 1.10))


def _day(ts) -> str:
    return pd.Timestamp(ts).strftime("%Y-%m-%d")


def run(store, load_bars, llm, settings: Settings, trigger: str = "schedule") -> dict:
    """`load_bars(symbols) -> {symbol: DataFrame}`; `llm` may be None (no key): AI steps are skipped."""
    bars = load_bars(settings.universe + [FX_SYMBOL])
    fx = bars.pop(FX_SYMBOL, None)
    bars = {s: b for s, b in bars.items() if len(b) >= 260}
    if BENCHMARK not in bars:
        raise ValueError("SPY data is required")
    opens, closes, traded = align(bars)
    keep = closes.index >= closes.index[-1] - timedelta(days=365 * YEARS)
    opens, closes, traded = opens[keep], closes[keep], traded[keep]
    today = _day(closes.index[-1])
    if trigger == "schedule" and store.has_ok_run(today):
        # The fallback schedule found the day already done (normally by the Vercel-started "daily" run).
        return {"runId": None, "day": today, "skipped": "Ese día de datos ya tiene una ejecución correcta.", "events": [], "tested": []}
    run_id = store.start_run(trigger, today)
    summary: dict = {"day": today, "universe": list(closes.columns), "events": [], "tested": [], "ai": "ok"}
    try:
        eurusd = _fx_series(fx, closes.index)
        _fill_pending(store, opens, closes, eurusd, settings, summary)
        _evaluate(store, opens, closes, traded, settings.costs)
        _curate(store, run_id, today, summary)

        th = rules.threshold(store.count_trials())
        ctx = build_context(opens, closes, traded, Costs(100_000.0, settings.costs.slippage, settings.costs.commission))
        try:
            if llm is None:
                raise Unavailable("sin modelo configurado (NVIDIA_API_KEY o LLM_BASE_URL)")
            for parent in store.signals(["active"]):  # 3. improve
                raw = parse_json(llm.complete(prompts.improve(_brief(parent), th), max_tokens=1500))
                _try(store, run_id, ctx, raw, th, summary, parent_id=parent["id"])
                th = rules.threshold(store.count_trials())
            if settings.max_proposals:  # 4. discover
                history = store.history()
                out = parse_json(llm.complete(prompts.discover(settings.max_proposals, history, th)))
                for raw in (out.get("proposals") if isinstance(out, dict) else out or [])[: settings.max_proposals]:
                    _try(store, run_id, ctx, raw, th, summary, exhausted=set(history["familiasAgotadas"]))  # 5. validate
                    th = rules.threshold(store.count_trials())
        except (BudgetExhausted, Unavailable, ValueError) as e:
            summary["ai"] = f"Pasos con IA interrumpidos: {e}. El resto de la ejecución continúa."

        if pd.Timestamp(today).weekday() == 4 or store.allocation() is None:  # 6. allocate (Fridays)
            _allocate(store, opens, closes, traded, settings.costs, summary)
        _rebalance(store, run_id, today, closes, eurusd, settings, summary)

        note = None
        if llm is not None and summary["ai"] == "ok":  # 7. summarize
            try:
                note = llm.complete(prompts.summarize(_public(summary, store)), max_tokens=900)
                store.add_note(f"Resumen del motor de descubrimiento · {today}", note, getattr(llm, "label", llm.models[0][0]))
            except (BudgetExhausted, Unavailable) as e:
                summary["ai"] = f"Sin resumen: {e}."
        store.finish_run(run_id, True, getattr(llm, "used", 0), summary, note)
        return {"runId": run_id, **summary}
    except Exception as e:
        summary["error"] = f"{type(e).__name__}: {e}"[:300]
        store.finish_run(run_id, False, getattr(llm, "used", 0), summary, None)
        raise


def _fx_series(fx, index) -> pd.Series:
    if fx is None or fx.empty:
        return pd.Series(1.10, index=index)
    s = fx["close"].copy()
    s.index = s.index.normalize()
    return s.reindex(index.normalize(), method="ffill").bfill().fillna(1.10).set_axis(index)


def _evaluate(store, opens, closes, traded, costs: Costs) -> None:
    for s in store.signals(["testing", "active"]):
        start = s["live"].get("start")
        if not start:
            continue
        cagr = s["metrics"].get("walkForward", {}).get("cagr", 0.0)
        store.update_live(s["id"], live_trial(s["spec"], s["params"], start, cagr, opens, closes, traded, costs))


def _curate(store, run_id: int, today: str, summary: dict) -> None:
    active = store.signals(["active"])
    n_active = len(active)
    for s in store.signals(["testing", "active"]):
        move = rules.next_status(s["status"], s["live"], n_active)
        if move:
            to, reason = move
            store.set_status(s["id"], run_id, to, reason)
            summary["events"].append({"signal": s["label"], "from": s["status"], "to": to, "reason": reason})
            n_active += (to == "active") - (s["status"] == "active" and to == "retired")
    testing = store.signals(["testing"])
    cands = sorted(store.signals(["candidate"]), key=lambda c: -c["metrics"].get("walkForward", {}).get("sharpe", 0))
    for c in cands:
        c["ageDays"] = (pd.Timestamp(today) - pd.Timestamp(c["createdDay"])).days
    for c, to, reason in rules.promote_candidates(cands, len(testing), today):
        store.set_status(c["id"], run_id, to, reason)
        if to == "testing":
            store.update_live(c["id"], {"start": today, "days": 0, "ret": 0.0, "spyRet": 0.0, "promised": 0.0, "degradation": 0.0, "drawdown": 0.0})
        summary["events"].append({"signal": c["label"], "from": "candidate", "to": to, "reason": reason})


def _try(store, run_id: int, ctx, raw, th: dict, summary: dict, parent_id: int | None = None, exhausted=()) -> None:
    label = str(raw.get("name") or "(sin nombre)")[:60] if isinstance(raw, dict) else "(sin nombre)"
    try:
        spec = validate(raw)
    except FormulaError as e:
        store.add_trial(run_id, None, label, False, str(e))
        summary["tested"].append({"signal": label, "accepted": False, "reason": str(e)})
        return
    k, fam = key(spec), family(spec)
    if k in store.known_keys():
        summary["tested"].append({"signal": spec["name"], "accepted": False, "reason": "Ya se había probado."})
        return
    if fam in exhausted and parent_id is None:
        # Not evaluated, so it does not raise the threshold: the model has to explore another family.
        reason = f"Familia agotada ({fam}): ya se probó varias veces sin pasar. No se evalúa."
        store.add_trial(run_id, None, spec["name"], False, reason, fam, spec)
        summary["tested"].append({"signal": spec["name"], "accepted": False, "reason": reason, "family": fam})
        return
    try:
        v = validate_signal(spec, ctx, th)
    except (ValueError, ZeroDivisionError, OverflowError) as e:
        v = {"accepted": False, "reasons": [f"No se pudo evaluar: {str(e)[:120]}"]}
    reason = " ".join(v["reasons"]) or "Supera el umbral en walk-forward y en el año reservado."
    store.add_trial(run_id, k, spec["name"], v["accepted"], reason, fam, spec, v.get("metrics"))
    if v["accepted"]:
        store.add_signal(run_id, parent_id, spec, k, v["params"], v["metrics"], reason)
    summary["tested"].append({"signal": spec["name"], "accepted": v["accepted"], "reason": reason, "variationOf": parent_id, "family": fam})


def _strategy_returns(s: dict, opens, closes, traded, costs: Costs, days: int = 252) -> pd.Series:
    w = formula_class(s["spec"], "alloc")(**s["params"]).weights(closes)
    a = max(0, len(closes) - days - 1)
    eq = run_backtest(opens.iloc[a:], closes.iloc[a:], w.iloc[a:], costs, traded.iloc[a:]).equity
    return eq.pct_change().dropna()


def _allocate(store, opens, closes, traded, costs: Costs, summary: dict) -> None:
    active = store.signals(["active"])
    rets = pd.DataFrame({str(s["id"]): _strategy_returns(s, opens, closes, traded, costs) for s in active})
    alloc = mean_cvar(rets)
    store.set_allocation(alloc)
    summary["allocation"] = {next(s["label"] for s in active if str(s["id"]) == k): v for k, v in alloc.items()}


def sleeves(testing: list[dict], active: list[dict], allocation: dict | None) -> dict[str, float]:
    """Testing signals: 5 % each. Active: the Mean-CVaR shares of what is left; an active signal promoted since
    the last Friday keeps its 5 % until the next allocation."""
    out = {str(s["id"]): rules.TESTING_SHARE for s in testing}
    rest = 1 - rules.TESTING_SHARE * len(testing)
    allocated = {k: v for k, v in (allocation or {}).items() if k in {str(s["id"]) for s in active}}
    pending = [s for s in active if str(s["id"]) not in allocated]
    for s in pending:
        out[str(s["id"])] = rules.TESTING_SHARE
    rest -= rules.TESTING_SHARE * len(pending)
    total = sum(allocated.values())
    for k, v in allocated.items():
        out[k] = max(0.0, rest) * v / total if total else 0.0
    return out


def _prices_usd(closes_row: pd.Series, eurusd: float) -> dict[str, float]:
    return {s: to_usd(s, float(p), eurusd) for s, p in closes_row.items() if pd.notna(p)}


def _rebalance(store, run_id: int, today: str, closes, eurusd: pd.Series, settings: Settings, summary: dict) -> None:
    testing, active = store.signals(["testing"]), store.signals(["active"])
    share = sleeves(testing, active, store.allocation())
    weights = {}
    for s in testing + active:
        # Same sizing as its backtest: each symbol is 1/len(universe) of the sleeve; symbols it does not hold stay in cash.
        w = formula_class(s["spec"], "port")(**s["params"]).weights(closes).iloc[-1]
        weights[str(s["id"])] = {sym: float(v) for sym, v in w.items() if v > 0}
    target = target_weights(share, weights)
    acc = store.account(settings.starting_cash)
    prices = _prices_usd(closes.iloc[-1], float(eurusd.iloc[-1]))
    orders = make_orders(acc, target, prices)
    store.replace_pending(run_id, today, orders)
    eq = acc.equity(prices)
    store.record_equity(today, eq, acc.cash)
    summary["portfolio"] = {"equity": round(eq, 2), "cash": round(acc.cash, 2), "orders": len(orders),
                            "start": settings.starting_cash, "return": round(eq / store.starting_cash() - 1, 6)}


def _fill_pending(store, opens, closes, eurusd: pd.Series, settings: Settings, summary: dict) -> None:
    pending = store.pending_trades()
    if not pending:
        return
    acc = store.account(settings.starting_cash)
    filled = 0
    for t in pending:
        later = closes.index[closes.index.normalize() > pd.Timestamp(t["decidedDay"], tz="UTC")]
        if not len(later) or t["symbol"] not in opens.columns:
            continue  # no new bar yet (holiday): stays pending
        ts = later[0]
        o = opens.at[ts, t["symbol"]]
        if pd.isna(o):
            continue
        res = fill(acc, t, to_usd(t["symbol"], float(o), float(eurusd.at[ts])), settings.costs.slippage, settings.costs.commission)
        store.mark_trade(t["id"], _day(ts), res)
        filled += res is not None
    store.save_account(acc)
    summary["filled"] = filled


def _brief(s: dict) -> dict:
    return {"name": s["label"], "idea": s["spec"].get("idea"), "entry": s["spec"]["entry"], "exit": s["spec"].get("exit"),
            "params": s["params"], "grid": s["spec"].get("grid"), "live": s["live"],
            "walkForward": s["metrics"].get("walkForward"), "holdout": s["metrics"].get("holdout")}


def _public(summary: dict, store) -> dict:
    return {**summary, "lifecycle": {st: [s["label"] for s in store.signals([st])] for st in ("candidate", "testing", "active")}}
