import importlib.util
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import Clock, FakeProvider
from tradinglab.auth import sign
from tradinglab.cache import MarketCache, MemoryRepo

SPEC = importlib.util.spec_from_file_location("py_index", Path(__file__).resolve().parents[1] / "api" / "py" / "index.py")
index = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(index)


@pytest.fixture
def client(monkeypatch, spy_1d, utc):
    monkeypatch.setenv("PY_TOKEN_SECRET", "s3cret")
    monkeypatch.setenv("ALLOWED_GITHUB_LOGIN", "FelipeMachado25")
    cache = MarketCache(MemoryRepo(), FakeProvider(spy_1d), Clock(utc(2026, 11, 20, 22)))
    index.app.dependency_overrides[index.make_cache] = lambda: cache
    yield TestClient(index.app)
    index.app.dependency_overrides.clear()


def auth_header(login="FelipeMachado25", secret="s3cret"):
    return {"Authorization": "Bearer " + sign({"sub": login, "exp": int(time.time()) + 600}, secret)}


def test_requires_token(client):
    assert client.get("/api/py/bars?symbol=SPY").status_code == 401
    assert client.get("/api/py/bars?symbol=SPY", headers=auth_header(login="intruder")).status_code == 401
    assert client.get("/api/py/bars?symbol=SPY", headers=auth_header(secret="wrong")).status_code == 401
    assert client.get("/api/py/health").status_code == 200


def test_bars_payload_shape(client):
    r = client.get("/api/py/bars?symbol=spy&interval=1d", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert body["symbol"] == "SPY" and len(body["bars"]) == 79
    assert set(body["bars"][0]) == {"t", "o", "h", "l", "c", "v"}
    assert body["bars"][0]["t"] == "2026-08-03"
    times = [b["t"] for b in body["bars"]]
    assert times == sorted(times) and len(set(times)) == len(times)
    for k in ("sma20", "sma50", "sma200", "rsi14"):
        assert len(body["indicators"][k]) == 79
    assert body["indicators"]["sma200"][-1] is None  # not enough history in the fixture
    assert body["meta"]["stale"] is False


def test_rejects_bad_input(client):
    h = auth_header()
    assert client.get("/api/py/bars?symbol=SPY;drop", headers=h).status_code == 400
    assert client.get("/api/py/bars?symbol=SPY&interval=5m", headers=h).status_code == 422


def test_quotes(client):
    r = client.get("/api/py/quotes?symbols=SPY", headers=auth_header())
    q = r.json()["quotes"][0]
    assert q["symbol"] == "SPY" and q["last"] == pytest.approx(689.81, abs=0.01)
    assert q["change_pct"] == pytest.approx((689.809998 / 715.869995 - 1) * 100, abs=0.01)


def test_python_api_has_no_order_routes():
    paths = [getattr(r, "path", "") for r in index.app.routes]
    assert not [p for p in paths if any(w in p.lower() for w in ("order", "trade", "execute"))]


@pytest.fixture
def lab_client(monkeypatch):
    from datetime import timedelta

    from synthetic import universe
    from tradinglab.lab import MemoryLabStore

    monkeypatch.setenv("PY_TOKEN_SECRET", "s3cret")
    monkeypatch.setenv("ALLOWED_GITHUB_LOGIN", "FelipeMachado25")
    bars = universe(n_symbols=5, n_days=1300)
    repo = MemoryRepo()
    for s, b in bars.items():
        repo.upsert(s, "1d", b)
    now = bars["SPY"].index[-1].to_pydatetime() + timedelta(hours=22)
    cache = MarketCache(repo, FakeProvider(bars["SPY"], fail=True), Clock(now))  # run must not need the network
    store = MemoryLabStore()
    index.app.dependency_overrides[index.make_cache] = lambda: cache
    index.app.dependency_overrides[index.make_store] = lambda: store
    yield TestClient(index.app), store
    index.app.dependency_overrides.clear()


def test_lab_requires_token(lab_client):
    client, _ = lab_client
    assert client.post("/api/py/lab/run", json={"symbols": ["SPY"]}).status_code == 401
    assert client.post("/api/py/lab/prepare?symbol=SPY").status_code == 401


def test_lab_run_from_cache_only_and_stores_the_run(lab_client):
    client, store = lab_client
    r = client.post("/api/py/lab/run", json={"symbols": ["QQQ", "IWM", "AAPL", "MSFT", "ZZZZ"]}, headers=auth_header())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["id"] == 1 and body["symbols"] == 5
    saved = store.runs[0]
    assert len(saved["results"]) == 7 and saved["benchmark"]["name"] == "SPY"
    import json
    json.dumps(saved, allow_nan=False)  # storable as jsonb


def test_lab_rejects_bad_symbols(lab_client):
    client, _ = lab_client
    assert client.post("/api/py/lab/run", json={"symbols": ["SPY;drop"]}, headers=auth_header()).status_code == 400


def test_job_and_walkforward_endpoints_require_token(lab_client):
    client, _ = lab_client
    assert client.post("/api/py/jobs/daily", json={"symbols": ["SPY"]}).status_code == 401
    assert client.post("/api/py/lab/walkforward", json={"run_id": 1, "strategy": "SmaCross"}).status_code == 401


def test_walkforward_endpoint(lab_client):
    client, store = lab_client
    run = client.post("/api/py/lab/run", json={"symbols": ["QQQ", "IWM"]}, headers=auth_header()).json()
    r = client.post("/api/py/lab/walkforward", json={"run_id": run["id"], "strategy": "SmaCross"}, headers=auth_header())
    assert r.status_code == 200, r.text
    assert set(r.json()) >= {"adoptable", "testReturn", "spyTestReturn", "currentParams"}
    assert client.post("/api/py/lab/walkforward", json={"run_id": 99, "strategy": "SmaCross"}, headers=auth_header()).status_code == 404


def test_proposals_endpoint(lab_client):
    client, store = lab_client
    body = {"run_id": 1, "proposals": [{"name": "a", "entry": "close > sma(close, 20)", "params": {}}], "source": "manual"}
    assert client.post("/api/py/lab/proposals", json=body).status_code == 401
    run = client.post("/api/py/lab/run", json={"symbols": ["QQQ", "IWM"]}, headers=auth_header()).json()
    body["run_id"] = run["id"]
    r = client.post("/api/py/lab/proposals", json=body, headers=auth_header())
    assert r.status_code == 200, r.text
    assert r.json()["results"][0]["status"] in ("accepted", "rejected")
    assert client.post("/api/py/lab/proposals", json={**body, "source": "hacker"}, headers=auth_header()).status_code == 422
    assert client.post("/api/py/lab/proposals", json={**body, "proposals": [{}] * 21}, headers=auth_header()).status_code == 422
    assert client.post("/api/py/lab/proposals", json={**body, "run_id": 99}, headers=auth_header()).status_code == 404
