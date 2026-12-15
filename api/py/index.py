"""Python API for Trading Lab (Vercel function): market data and the strategy laboratory.

Every route under /api/py requires a short-lived token minted by the Next.js app.
This module must never define order-sending routes: orders live in the simulated broker.
"""
from __future__ import annotations

import os
import re
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query  # noqa: E402

from tradinglab import auth, lab  # noqa: E402
from tradinglab.cache import MarketCache  # noqa: E402
from tradinglab.market_data import YFinanceProvider  # noqa: E402
from tradinglab.service import bars_payload, quotes_payload  # noqa: E402

SYMBOL = re.compile(r"^[A-Z0-9][A-Z0-9.\-^=]{0,14}$")

app = FastAPI(title="Trading Lab API", docs_url=None, redoc_url=None, openapi_url=None)


def require_token(authorization: str | None = Header(default=None)) -> None:
    token = authorization[7:] if authorization and authorization.startswith("Bearer ") else None
    if not auth.verify(token, os.environ.get("PY_TOKEN_SECRET"), auth.allowed_logins(os.environ)):
        raise HTTPException(status_code=401, detail="unauthorized")


def make_cache():
    """Overridden in tests."""
    from tradinglab.db import PgRepo, connect

    with connect() as conn:
        yield MarketCache(PgRepo(conn), YFinanceProvider(timeout=10))


def make_store():
    """Overridden in tests."""
    from tradinglab.db import connect

    with connect() as conn:
        yield lab.PgLabStore(conn)


def _symbol(s: str) -> str:
    s = s.strip().upper()
    if not SYMBOL.match(s):
        raise HTTPException(status_code=400, detail="invalid symbol")
    return s


@app.get("/api/py/health")
def health():
    return {"ok": True}


@app.get("/api/py/bars", dependencies=[Depends(require_token)])
def bars(symbol: str, interval: str = Query("1d", pattern="^(1d|1h)$"), cache: MarketCache = Depends(make_cache)):
    return bars_payload(cache, _symbol(symbol), interval)


@app.get("/api/py/quotes", dependencies=[Depends(require_token)])
def quotes(symbols: str, cache: MarketCache = Depends(make_cache)):
    syms = [_symbol(s) for s in symbols.split(",") if s.strip()][:25]
    return {"quotes": quotes_payload(cache, syms)}


@app.post("/api/py/lab/prepare", dependencies=[Depends(require_token)])
def lab_prepare(symbol: str, cache: MarketCache = Depends(make_cache)):
    """Step 1 of the tournament, one symbol per call: make sure 5 years of daily bars are cached."""
    return lab.prepare(cache, _symbol(symbol))


@app.post("/api/py/lab/run", dependencies=[Depends(require_token)])
def lab_run(symbols: list[str] = Body(..., embed=True), cache: MarketCache = Depends(make_cache), store=Depends(make_store)):
    """Step 2: run every strategy from the cache only (no network) and store the run."""
    syms = [_symbol(s) for s in symbols][:40]
    try:
        return lab.run(cache, store, syms)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.post("/api/py/lab/walkforward", dependencies=[Depends(require_token)])
def lab_walkforward(run_id: int = Body(...), strategy: str = Body(...), cache: MarketCache = Depends(make_cache), store=Depends(make_store)):
    """Step 3, one strategy per call: walk-forward validation of a stored run."""
    try:
        return lab.walkforward(cache, store, run_id, strategy)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.post("/api/py/lab/proposals", dependencies=[Depends(require_token)])
def lab_proposals(run_id: int = Body(...), proposals: list = Body(...), source: str = Body(...),
                  cache: MarketCache = Depends(make_cache), store=Depends(make_store)):
    """Phase 6: evaluate proposed formulas (at most AGENT_MAX_PROPOSALS per call) on a stored run's data."""
    if source not in ("agent", "manual") or len(proposals) > 20:
        raise HTTPException(status_code=422, detail="bad proposals")
    try:
        return lab.propose(cache, store, run_id, proposals, source)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.post("/api/py/jobs/daily", dependencies=[Depends(require_token)])
def jobs_daily(symbols: list[str] = Body(..., embed=True), cache: MarketCache = Depends(make_cache), store=Depends(make_store)):
    """Data part of the daily job (bars + journal). Called by the Next.js cron route, which checks CRON_SECRET."""
    syms = list(dict.fromkeys(_symbol(s) for s in symbols))[:60]
    return lab.daily_job(cache, store, syms)
