"""Phase 6: strategies proposed by the agent (or written by the user) are compiled from the closed formula
language, run through the same tournament window and walk-forward as the built-in seven, and kept only
when they pass the acceptance threshold. Every proposal is recorded with its verdict and reasons."""
from __future__ import annotations

import json
import os

import pandas as pd

from .formula import FormulaError, formula_class, key, validate
from .tournament import costs_from_env, evaluate_strategy
from .walkforward import walk_forward

DEFAULT_MAX = 5
SOURCES = ("agent", "manual")


def max_from_env(env=os.environ) -> int:
    try:
        return max(1, min(20, int(env.get("AGENT_MAX_PROPOSALS", DEFAULT_MAX))))
    except ValueError:
        return DEFAULT_MAX


def thresholds_from_env(env=os.environ) -> dict:
    def num(name, default):
        try:
            return float(env.get(name, default))
        except ValueError:
            return default
    return {"minScore": num("PROPOSAL_MIN_SCORE", 50.0), "minWfSharpe": num("PROPOSAL_MIN_WF_SHARPE", 0.5)}


def _pct(x: float) -> str:
    return f"{'+' if x >= 0 else '−'}{abs(x) * 100:.1f} %".replace(".", ",")


def _num1(x: float) -> str:
    return f"{x:.1f}".replace(".", ",")


def _num(x: float) -> str:
    return f"{x:.2f}".replace(".", ",")


def acceptance(result: dict, wf: dict, spy_wf_total: float, th: dict) -> list[str]:
    """Reasons it is NOT accepted (empty list = accepted)."""
    reasons = []
    for d in result["disqualified"]:
        reasons.append(f"Descalificada: caída máxima del {_num1(abs(d['value']) * 100)} % (límite {d['limit'] * 100:.0f} %)."
                       if d["code"] == "max_drawdown" else f"Descalificada: solo {d['value']} operaciones en 5 años (mínimo {d['limit']}).")
    wf_total = wf["metrics"]["totalReturn"]
    if wf_total <= spy_wf_total:
        reasons.append(f"No gana a SPY en las ventanas de prueba del walk-forward ({_pct(wf_total)} frente a {_pct(spy_wf_total)}).")
    if result["score"] < th["minScore"]:
        reasons.append(f"Puntuación {_num(result['score'])} por debajo del umbral de {th['minScore']:g}.")
    if wf["metrics"]["sharpe"] < th["minWfSharpe"]:
        reasons.append(f"Sharpe en walk-forward {_num(wf['metrics']['sharpe'])} por debajo del mínimo de {_num(th['minWfSharpe'])}.")
    return reasons


def _raw_for_storage(raw) -> dict:
    try:
        text = json.dumps(raw, default=str)
    except (TypeError, ValueError):
        return {"unreadable": True}
    if len(text) > 4000 or not isinstance(raw, dict):
        return {"name": str(raw.get("name"))[:60] if isinstance(raw, dict) else None, "truncated": True}
    return raw


def evaluate_proposals(window, payload: dict, store, run_id: int, proposals: list, source: str,
                       max_n: int | None = None, thresholds: dict | None = None) -> dict:
    """`window`: (opens, closes, traded) of the run's own data. Evaluates at most `max_n` proposals."""
    if source not in SOURCES:
        raise ValueError("bad source")
    max_n = max_n or max_from_env()
    th = thresholds or thresholds_from_env()
    batch, ignored = proposals[:max_n], max(0, len(proposals) - max_n)
    opens, closes, traded = window
    costs = costs_from_env()
    split_ts = pd.Timestamp(payload["splitDate"], tz="UTC")
    bench_oos = payload["benchmark"]["metrics"]["outOfSample"]["totalReturn"]
    spy_wf = payload["benchmark"]["walkForward"]["metrics"]["totalReturn"]
    seen = store.proposal_keys()

    out = []
    for raw in batch:
        label = str(raw.get("name") or "(sin nombre)")[:60] if isinstance(raw, dict) else "(sin nombre)"
        rec = {"source": source, "runId": run_id, "label": label, "status": "invalid", "reasons": [], "spec": _raw_for_storage(raw),
               "formulaKey": None, "result": None}
        try:
            spec = validate(raw)
            rec.update(label=spec["name"], spec=spec, formulaKey=key(spec))
            if rec["formulaKey"] in seen:
                rec["reasons"] = [f"Ya se probó esta misma fórmula con estos parámetros (propuesta #{seen[rec['formulaKey']]})."]
            else:
                cls = formula_class(spec, "candidate")
                r = evaluate_strategy(cls(), opens, closes, traded, costs, split_ts, bench_oos)
                wf = walk_forward(cls, opens, closes, traded, costs)
                rec["reasons"] = acceptance(r, wf, spy_wf, th)
                rec["status"] = "rejected" if rec["reasons"] else "accepted"
                rec["result"] = {
                    "score": r["score"], "full": r["metrics"]["full"], "outOfSample": r["metrics"]["outOfSample"],
                    "disqualified": r["disqualified"], "walkForward": wf["metrics"], "currentParams": wf["currentParams"],
                    "spyWalkForward": spy_wf, "spyOutOfSample": bench_oos,
                }
        except FormulaError as e:
            rec["reasons"] = [str(e)]
        except (ValueError, ZeroDivisionError, OverflowError) as e:  # numeric trouble while evaluating a valid formula
            rec["reasons"] = [f"No se pudo evaluar: {str(e)[:160]}"]
        rec["id"], rec["name"] = store.save_proposal(rec)
        if rec["formulaKey"] and rec["status"] != "invalid":
            seen[rec["formulaKey"]] = rec["id"]
        out.append(rec)
    return {"runId": run_id, "results": out, "ignored": ignored, "max": max_n, "thresholds": th}
