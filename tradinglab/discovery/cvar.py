"""Mean-CVaR allocation (the model of NVIDIA's Quantitative Portfolio Optimization blueprint), solved with
CVXPY on CPU. Rockafellar–Uryasev linear program:
    maximize  mean(R w) − λ · CVaR_α(−R w)
    s.t.      Σw = 1, 0 ≤ w ≤ cap
CVaR_α = VaR + 1/((1−α)T) Σ max(0, −r_t·w − VaR): the average of the worst (1−α) daily losses."""
from __future__ import annotations

import numpy as np
import pandas as pd

ALPHA = 0.95
RISK_AVERSION = 1.0


def mean_cvar(returns: pd.DataFrame, alpha: float = ALPHA, risk_aversion: float = RISK_AVERSION, cap: float | None = None) -> dict:
    """`returns`: daily returns, one column per strategy. Returns {column: weight}, weights summing to 1."""
    cols = list(returns.columns)
    if not cols:
        return {}
    if len(cols) == 1:
        return {cols[0]: 1.0}
    R = returns.dropna().to_numpy(float)
    if len(R) < 20:
        return {c: 1 / len(cols) for c in cols}
    cap = cap if cap is not None else (0.6 if len(cols) >= 2 else 1.0)
    cap = max(cap, 1 / len(cols))
    import cvxpy as cp

    T, n = R.shape
    w = cp.Variable(n)
    var = cp.Variable()
    u = cp.Variable(T)
    losses = -R @ w
    cvar = var + cp.sum(u) / ((1 - alpha) * T)
    prob = cp.Problem(cp.Maximize(R.mean(axis=0) @ w - risk_aversion * cvar),
                      [cp.sum(w) == 1, w >= 0, w <= cap, u >= 0, u >= losses - var])
    try:
        prob.solve(solver=cp.CLARABEL)
    except Exception:  # noqa: BLE001 - solver trouble: fall back to equal weights rather than stop the run
        return {c: 1 / len(cols) for c in cols}
    if w.value is None or prob.status not in ("optimal", "optimal_inaccurate"):
        return {c: 1 / len(cols) for c in cols}
    x = np.clip(np.asarray(w.value, float), 0, None)
    x = x / x.sum()
    return {c: round(float(v), 6) for c, v in zip(cols, x)}


def cvar_of(returns: pd.Series, alpha: float = ALPHA) -> float:
    """Historical CVaR of daily losses (positive number = average of the worst days' losses)."""
    losses = -returns.dropna().to_numpy(float)
    if not len(losses):
        return 0.0
    var = np.quantile(losses, alpha)
    tail = losses[losses >= var]
    return float(tail.mean()) if len(tail) else float(var)
