"""What the engine has learned from its own trials, condensed for the next prompt.

Without this the model proposed the same five families every day (RSI2, MACD, Bollinger, z-score, volatility
breakout) and none passed. The memory below gives it:
- families: every family tried, how often, how many passed and the best gap against SPY in walk-forward;
- exhausted families: tried EXHAUST_AFTER times or more without a single pass. Proposals of an exhausted family are
  rejected before evaluation (they do not raise the threshold), so the model has to explore elsewhere;
- near misses: the evaluated formulas that came closest to SPY, with their formula, to mutate;
- winners: accepted signals plus SEED_WINNERS, formulas known to pass the same filter (phase 6 examples)."""
from __future__ import annotations

import re

from tradinglab.formula import FUNCTIONS, tokenize

EXHAUST_AFTER = 4
NEAR_MISSES = 6

# Families that only differ by helpers are the same idea: lag/abs/min/max/cross_* do not define a family.
_NEUTRAL = {"lag", "abs", "min", "max", "cross_above", "cross_below"}
_ALIASES = {"bb_upper": "bollinger", "bb_lower": "bollinger", "macd_signal": "macd", "ema": "sma",
            "highest": "breakout", "lowest": "breakout"}
# Old trials (before family was stored) only have a label: best-effort guess from it.
_LABEL_HINTS = [("bb", "bollinger"), ("bollinger", "bollinger"), ("macd", "macd"), ("rsi", "rsi"), ("zscore", "zscore"),
                ("z_score", "zscore"), ("donchian", "breakout"), ("breakout", "breakout"), ("vol", "volatility"),
                ("momentum", "ret"), ("mom", "ret"), ("rank", "rank"), ("sma", "sma"), ("trend", "sma")]

SEED_WINNERS = [
    {"señal": "Tendencia clásica 50/200 (ejemplo de la fase 6, aceptada)",
     "entry": "sma(close, fast) > sma(close, slow) and rsi(close, 14) < 70", "exit": "sma(close, fast) < sma(close, slow)",
     "params": {"fast": 50, "slow": 200}, "porQuéFunciona": "está invertida casi siempre que el mercado sube y solo sale en tendencias bajistas largas"},
    {"señal": "Los más fuertes en tendencia (ejemplo de la fase 6, aceptada)",
     "entry": "rank(ret(close, mom)) > 0.6 and close > sma(close, slow)", "exit": None,
     "params": {"mom": 126, "slow": 200}, "porQuéFunciona": "rota hacia los activos que más suben del universo y evita los que están bajo su media de 200"},
]

LESSONS = [
    "SPY sube mucho en esta ventana: una señal que pasa poco tiempo invertida no puede ganarle en rentabilidad.",
    "Las reversiones a la media de corto plazo (RSI2, rebote en banda inferior, z-score negativo) llevan todas rechazadas: entran poco y tarde.",
    "Lo que pasa el filtro está invertido la mayor parte del tiempo y sale solo en caídas largas, o rota hacia los activos más fuertes con rank().",
]


def family(spec: dict) -> str:
    """Deterministic family of a formula: the set of indicators it uses, e.g. 'rank+ret+sma'."""
    names = set()
    for text in (spec.get("entry"), spec.get("exit")):
        if not text:
            continue
        for tok in tokenize(text):
            if tok in FUNCTIONS and tok not in _NEUTRAL:
                names.add(_ALIASES.get(tok, tok))
    return "+".join(sorted(names)) or "precio"


def family_from_label(label: str) -> str:
    words = set(re.split(r"[^a-z0-9]+", (label or "").lower()))
    found = sorted({fam for hint, fam in _LABEL_HINTS if any(w.startswith(hint) for w in words)})
    return "+".join(found) or "desconocida"


def _gap(t: dict) -> float | None:
    m = t.get("metrics") or {}
    wf, spy = (m.get("walkForward") or {}).get("totalReturn"), m.get("spyWalkForward")
    return None if wf is None or spy is None else float(wf) - float(spy)


def build_history(trials: list[dict], retired: list[dict], active: list[dict]) -> dict:
    """`trials`: evaluated trials, newest first, each {label, accepted, reason, family?, spec?, metrics?}."""
    fams: dict[str, dict] = {}
    for t in trials:
        f = t.get("family") or family_from_label(t.get("label", ""))
        s = fams.setdefault(f, {"probadas": 0, "aceptadas": 0, "mejorFrenteASpy": None})
        s["probadas"] += 1
        s["aceptadas"] += bool(t.get("accepted"))
        g = _gap(t)
        if g is not None and (s["mejorFrenteASpy"] is None or g > s["mejorFrenteASpy"]):
            s["mejorFrenteASpy"] = round(g, 4)
    # A family that holds a known winner is never exhausted: its variations are exactly what we want explored.
    protected = {family(w) for w in SEED_WINNERS} | {t.get("family") for t in trials if t.get("accepted")}
    exhausted = sorted(f for f, s in fams.items()
                       if f != "desconocida" and f not in protected and s["probadas"] >= EXHAUST_AFTER and not s["aceptadas"])
    near = sorted((t for t in trials if t.get("spec") and _gap(t) is not None and not t.get("accepted")), key=lambda t: -_gap(t))[:NEAR_MISSES]
    winners = [{"señal": t["label"], "entry": t["spec"]["entry"], "exit": t["spec"].get("exit"), "params": t["spec"].get("params")}
               for t in trials if t.get("accepted") and t.get("spec")][:6]
    return {
        "lecciones": LESSONS,
        "familias": fams,
        "familiasAgotadas": exhausted,
        "casiPasan": [{"señal": t["label"], "familia": t.get("family"), "entry": t["spec"]["entry"], "exit": t["spec"].get("exit"),
                       "params": t["spec"].get("params"), "walkForward": t["metrics"]["walkForward"].get("totalReturn"),
                       "spyWalkForward": t["metrics"].get("spyWalkForward"), "motivo": t.get("reason")} for t in near],
        "ganadoras": winners + SEED_WINNERS,
        "últimasProbadas": [{"señal": t["label"], "aceptada": t["accepted"], "motivo": t["reason"]} for t in trials[:10]],
        "retiradas": retired,
        "activas": active,
    }
