"""Pure lifecycle and acceptance rules (spec section 13). No I/O: easy to test and to read."""
from __future__ import annotations

import math

HOLDOUT_DAYS = 252            # last 12 months: never used to choose parameters, only for the final acceptance test
MIN_TRIAL_DAYS = 20           # market days "en prueba" before it can be promoted
MAX_ACTIVE = 5
MAX_TESTING = 5
TESTING_SHARE = 0.05          # each signal on trial trades 5 % of the agent's capital
ACTIVE_MAX_DRAWDOWN = 0.15    # an active signal is retired beyond this live drawdown
DEGRADATION_LIMIT = 0.05      # promised − real since the trial began (5 points)
CANDIDATE_MAX_AGE_DAYS = 20   # a candidate that never found a free trial slot is dropped

BASE = {"minScore": 50.0, "minWfSharpe": 0.5, "minHoldoutExcess": 0.0}


def threshold(n_tested: int) -> dict:
    """Acceptance bar that rises with the number of signals ever tested: the more you try, the easier it is to
    find something good by chance, so each new acceptance must clear a higher bar (a simple multiple-testing guard).
    With 0 tested it equals BASE; with 100 tested the Sharpe bar is ~0.86 and the reserved-year excess ~+2.4 points."""
    k = math.log1p(max(0, n_tested) / 10)
    return {
        "minScore": round(BASE["minScore"] + 5 * k, 2),
        "minWfSharpe": round(BASE["minWfSharpe"] + 0.15 * k, 3),
        "minHoldoutExcess": round(BASE["minHoldoutExcess"] + 0.01 * k, 4),
        "tested": n_tested,
    }


def _n(x: float, d: int = 1) -> str:
    return f"{x:.{d}f}".replace(".", ",")


def _pct(x: float) -> str:
    return f"{'+' if x >= 0 else '−'}{_n(abs(x) * 100)} %"


def acceptance_reasons(dev: dict, wf: dict, spy_wf: float, hold: dict, spy_hold: float, th: dict) -> list[str]:
    """Empty list = accepted as candidate. `dev`/`wf` use only pre-holdout data; `hold` is the final exam."""
    out = []
    for d in dev["disqualified"]:
        out.append(f"Descalificada: caída máxima del {_n(abs(d['value']) * 100)} % (límite 20 %)."
                   if d["code"] == "max_drawdown" else f"Descalificada: solo {d['value']} operaciones (mínimo {d['limit']}).")
    if wf["metrics"]["totalReturn"] <= spy_wf:
        out.append(f"No gana a SPY en el walk-forward ({_pct(wf['metrics']['totalReturn'])} frente a {_pct(spy_wf)}).")
    if dev["score"] < th["minScore"]:
        out.append(f"Puntuación {_n(dev['score'])} por debajo de {_n(th['minScore'])}.")
    if wf["metrics"]["sharpe"] < th["minWfSharpe"]:
        out.append(f"Sharpe en walk-forward {_n(wf['metrics']['sharpe'], 2)} por debajo de {_n(th['minWfSharpe'], 2)}.")
    if hold["totalReturn"] - spy_hold <= th["minHoldoutExcess"]:
        out.append(f"En el año reservado no supera a SPY por el margen exigido ({_pct(hold['totalReturn'])} frente a {_pct(spy_hold)}; "
                   f"margen mínimo {_pct(th['minHoldoutExcess'])}).")
    if hold["maxDrawdown"] > 0.20:
        out.append(f"En el año reservado cae un {_n(hold['maxDrawdown'] * 100)} % (límite 20 %).")
    return out


def next_status(status: str, live: dict, n_active: int, age_days: int = 0) -> tuple[str, str] | None:
    """Lifecycle transition for one signal, or None to keep it. `live` holds the trial so far:
    days, ret, spyRet, degradation, drawdown. Candidates are handled by `promote_candidates`."""
    pct = _pct
    if status == "testing":
        if live.get("days", 0) < MIN_TRIAL_DAYS:
            return None
        if live["ret"] <= live["spyRet"]:
            return "retired", f"Tras {live['days']} días de prueba no supera a SPY ({pct(live['ret'])} frente a {pct(live['spyRet'])})."
        if live["degradation"] > DEGRADATION_LIMIT:
            return "retired", f"Tras {live['days']} días rinde {pct(live['degradation'])} peor de lo prometido (límite {pct(DEGRADATION_LIMIT)})."
        if n_active >= MAX_ACTIVE:
            return None  # earned it, but waits for a free active slot
        return "active", f"Superó la prueba: {live['days']} días, {pct(live['ret'])} frente a SPY {pct(live['spyRet'])}, degradación {pct(live['degradation'])}."
    if status == "active":
        if live.get("drawdown", 0) > ACTIVE_MAX_DRAWDOWN:
            return "retired", f"Caída en vivo del {pct(-live['drawdown'])[1:]} (límite {pct(ACTIVE_MAX_DRAWDOWN)[1:]})."
        if live.get("degradation", 0) > DEGRADATION_LIMIT:
            return "retired", f"Degradación de {pct(live['degradation'])} (límite {pct(DEGRADATION_LIMIT)})."
    return None


def promote_candidates(candidates: list[dict], n_testing: int, today_day: str) -> list[tuple[dict, str, str]]:
    """Candidates created before today move to testing while slots last; very old ones are dropped.
    `candidates` sorted by priority (best validation first). Returns (signal, new_status, reason)."""
    out = []
    free = MAX_TESTING - n_testing
    for c in candidates:
        if c["createdDay"] >= today_day:
            continue  # "pasa a en prueba al día siguiente"
        if free > 0:
            out.append((c, "testing", "Pasa a prueba con el 5 % del capital de la cartera del agente."))
            free -= 1
        elif c.get("ageDays", 0) > CANDIDATE_MAX_AGE_DAYS:
            out.append((c, "retired", f"No hubo hueco en prueba durante {CANDIDATE_MAX_AGE_DAYS} días."))
    return out
