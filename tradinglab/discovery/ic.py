"""IC and Rank IC (from the blueprint's evaluator): how well the signal anticipates the next day's return."""
from __future__ import annotations

import pandas as pd


def information_coefficients(signal: pd.DataFrame, closes: pd.DataFrame) -> dict:
    """Pooled over every (day, symbol): Pearson (IC) and Spearman (Rank IC) correlation between the signal
    at a close and the return from that close to the next one. None when there is not enough variation."""
    fwd = closes.shift(-1) / closes - 1
    s = signal.reindex_like(closes).astype(float).stack()
    r = fwd.stack()
    both = pd.concat([s, r], axis=1, keys=["s", "r"]).dropna()
    if len(both) < 30 or both["s"].nunique() < 2 or both["r"].std() == 0:
        return {"ic": None, "rankIc": None, "n": int(len(both))}
    ic = both["s"].corr(both["r"])
    rank_ic = both["s"].rank().corr(both["r"].rank())
    return {"ic": round(float(ic), 4), "rankIc": round(float(rank_ic), 4), "n": int(len(both))}
