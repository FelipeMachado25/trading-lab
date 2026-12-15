"""Laboratory use cases. The tournament is split so no call comes near the time limit:
`prepare` downloads one symbol per call (the UI chains them and shows progress), `run` computes the
level-1 tournament from the cache alone, and `walkforward` validates one strategy per call."""
from __future__ import annotations

import json
from datetime import timedelta

import pandas as pd

from strategies import ALL, BY_NAME

from . import journal
from .backtest import align
from .cache import MarketCache
from .formula import formula_class
from .proposals import evaluate_proposals
from .service import LOOKBACK
from .tournament import BENCHMARK, YEARS, costs_from_env, run_tournament
from .registry import strategy_class
from .walkforward import walk_forward


def prepare(cache: MarketCache, symbol: str) -> dict:
    now = cache.clock()
    res = cache.get_bars(symbol, "1d", now - LOOKBACK["1d"], now)
    return {"symbol": symbol, "bars": len(res.bars), "source": res.source, "stale": res.stale, "error": res.error}


def _bars(cache: MarketCache, symbols: list[str]):
    now = cache.clock()
    start = now - LOOKBACK["1d"] - timedelta(days=5)
    return {s: b for s in symbols for b in [cache.repo.read(s, "1d", start, now)] if not b.empty}


MAX_FORMULAS_IN_TOURNAMENT = 10


def run(cache: MarketCache, store, symbols: list[str]) -> dict:
    syms = list(dict.fromkeys([BENCHMARK, *symbols]))
    strategies = [cls() for cls in ALL] + [formula_class(p["spec"], p["name"])() for p in store.accepted_proposals(MAX_FORMULAS_IN_TOURNAMENT)]
    payload = run_tournament(_bars(cache, syms), strategies=strategies, degradation=journal.summarize(store.latest_journal()))
    run_id = store.save_run(payload)
    best = next((r for r in payload["results"] if not r["disqualified"]), None)
    return {"id": run_id, "seconds": payload["seconds"], "symbols": len(payload["universe"]), "skipped": payload["skipped"],
            "best": best["name"] if best else None, "strategies": [r["name"] for r in payload["results"]]}


def _window(cache: MarketCache, payload: dict):
    bars = _bars(cache, payload["universe"])
    opens, closes, traded = align(bars)
    end = pd.Timestamp(payload["to"], tz="UTC")  # the run's own data: later bars never leak into it
    keep = (closes.index >= end - timedelta(days=365 * YEARS)) & (closes.index <= end)
    return opens[keep], closes[keep], traded[keep]


def _benchmark_wf(store, run_id: int, payload: dict, opens, closes, traded) -> dict:
    bench = payload["benchmark"].get("walkForward")
    if bench is None:
        b = BENCHMARK
        bench = walk_forward(BY_NAME["BuyAndHold"], opens[[b]], closes[[b]], traded[[b]], costs_from_env())
        store.set_benchmark_walkforward(run_id, bench)
        payload["benchmark"]["walkForward"] = bench
    return bench


def propose(cache: MarketCache, store, run_id: int, proposals: list, source: str) -> dict:
    """Level 4: evaluate proposals on the data of a stored run (same window as its tournament)."""
    payload = store.get_run(run_id)
    if payload is None:
        raise LookupError("run not found")
    opens, closes, traded = _window(cache, payload)
    _benchmark_wf(store, run_id, payload, opens, closes, traded)
    return evaluate_proposals((opens, closes, traded), payload, store, run_id, proposals, source)


def walkforward(cache: MarketCache, store, run_id: int, strategy: str) -> dict:
    """Level 2 for one strategy of a stored run. Adoption then requires beating SPY in the same test windows."""
    payload = store.get_run(run_id)
    if payload is None:
        raise LookupError("run not found")
    idx = next((i for i, r in enumerate(payload["results"]) if r["name"] == strategy), None)
    if idx is None:
        raise LookupError("strategy not in run")
    cls = strategy_class(payload["results"][idx])
    costs = costs_from_env()
    opens, closes, traded = _window(cache, payload)

    bench = _benchmark_wf(store, run_id, payload, opens, closes, traded)

    wf = walk_forward(cls, opens, closes, traded, costs)
    result = payload["results"][idx]
    result["walkForward"] = wf
    result["beatsBenchmarkWf"] = wf["metrics"]["totalReturn"] > bench["metrics"]["totalReturn"]
    result["adoptable"] = not result["disqualified"] and result["beatsBenchmarkWf"]
    store.update_result(run_id, idx, result)
    return {"strategy": strategy, "adoptable": result["adoptable"], "testReturn": wf["metrics"]["totalReturn"],
            "spyTestReturn": bench["metrics"]["totalReturn"], "currentParams": wf["currentParams"]}


def _dumps(x) -> str:
    return json.dumps(x, allow_nan=False, default=str)


class PgLabStore:
    def __init__(self, conn):
        self.conn = conn

    def save_run(self, payload: dict) -> int:
        row = self.conn.execute(
            "insert into runs (kind, universe, data_from, data_to, seconds, payload) values ('tournament', %s, %s, %s, %s, %s::jsonb)"
            " returning id",
            (payload["universe"], payload["from"], payload["to"], payload["seconds"], _dumps(payload)),
        ).fetchone()
        return int(row[0])

    def get_run(self, run_id: int) -> dict | None:
        row = self.conn.execute("select payload from runs where id = %s", (run_id,)).fetchone()
        return row[0] if row else None

    def update_result(self, run_id: int, index: int, result: dict) -> None:
        self.conn.execute("update runs set payload = jsonb_set(payload, %s, %s::jsonb) where id = %s",
                          (["results", str(index)], _dumps(result), run_id))

    def set_benchmark_walkforward(self, run_id: int, wf: dict) -> None:
        self.conn.execute("update runs set payload = jsonb_set(payload, '{benchmark,walkForward}', %s::jsonb) where id = %s",
                          (_dumps(wf), run_id))

    def tracked_runs(self) -> list[dict]:
        """The last run of each day (and any run with an adoption) from the past year."""
        rows = self.conn.execute(
            """select id, payload from runs r
                where kind = 'tournament' and created_at > now() - interval '365 days'
                  and (id in (select max(id) from runs where kind = 'tournament' group by (created_at at time zone 'UTC')::date)
                       or id in (select run_id from adoptions))
                order by id"""
        ).fetchall()
        return [{**p, "id": int(i)} for i, p in rows]

    def upsert_journal(self, rows: list[dict]) -> None:
        with self.conn.cursor() as cur:
            cur.executemany(
                "insert into journal (run_id, strategy, day, days, real_return, promised_return, degradation)"
                " values (%(run_id)s, %(strategy)s, %(day)s, %(days)s, %(real)s, %(promised)s, %(degradation)s)"
                " on conflict (run_id, strategy, day) do update set days = excluded.days, real_return = excluded.real_return,"
                " promised_return = excluded.promised_return, degradation = excluded.degradation, updated_at = now()",
                rows,
            )

    def save_proposal(self, rec: dict) -> tuple[int, str | None]:
        row = self.conn.execute(
            "insert into proposals (source, run_id, label, formula_key, spec, status, reasons, result)"
            " values (%s, %s, %s, %s, %s::jsonb, %s, %s::jsonb, %s::jsonb) returning id",
            (rec["source"], rec["runId"], rec["label"], rec["formulaKey"], _dumps(rec["spec"]), rec["status"],
             _dumps(rec["reasons"]), _dumps(rec["result"]) if rec["result"] is not None else None),
        ).fetchone()
        pid = int(row[0])
        name = None
        if rec["status"] == "accepted":
            name = f"F{pid}"
            self.conn.execute("update proposals set name = %s where id = %s", (name, pid))
        return pid, name

    def proposal_keys(self) -> dict[str, int]:
        rows = self.conn.execute("select formula_key, min(id) from proposals where formula_key is not null and status <> 'invalid' group by formula_key").fetchall()
        return {k: int(i) for k, i in rows}

    def accepted_proposals(self, limit: int) -> list[dict]:
        rows = self.conn.execute(
            "select name, spec from proposals where status = 'accepted' and retired_at is null order by id desc limit %s", (limit,)).fetchall()
        return [{"name": n, "spec": sp} for n, sp in rows]

    def latest_journal(self) -> list[dict]:
        rows = self.conn.execute(
            """select distinct on (run_id, strategy) run_id, strategy, days, degradation
                 from journal order by run_id, strategy, day desc"""
        ).fetchall()
        return [{"run_id": r[0], "strategy": r[1], "days": r[2], "degradation": r[3]} for r in rows]


class MemoryLabStore:
    def __init__(self):
        self.runs: list[dict] = []
        self.journal: dict[tuple, dict] = {}
        self.adopted: set[int] = set()
        self.proposals: list[dict] = []

    def save_run(self, payload: dict) -> int:
        self.runs.append(json.loads(_dumps(payload)))
        return len(self.runs)

    def get_run(self, run_id: int) -> dict | None:
        return json.loads(_dumps(self.runs[run_id - 1])) if 0 < run_id <= len(self.runs) else None

    def update_result(self, run_id: int, index: int, result: dict) -> None:
        self.runs[run_id - 1]["results"][index] = json.loads(_dumps(result))

    def set_benchmark_walkforward(self, run_id: int, wf: dict) -> None:
        self.runs[run_id - 1]["benchmark"]["walkForward"] = json.loads(_dumps(wf))

    def tracked_runs(self) -> list[dict]:
        return [{**p, "id": i + 1} for i, p in enumerate(self.runs)]

    def upsert_journal(self, rows: list[dict]) -> None:
        for r in rows:
            self.journal[(r["run_id"], r["strategy"], r["day"])] = dict(r)

    def save_proposal(self, rec: dict) -> tuple[int, str | None]:
        pid = len(self.proposals) + 1
        name = f"F{pid}" if rec["status"] == "accepted" else None
        self.proposals.append(json.loads(_dumps({**rec, "id": pid, "name": name})))
        return pid, name

    def proposal_keys(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for p in self.proposals:
            if p["formulaKey"] and p["status"] != "invalid":
                out.setdefault(p["formulaKey"], p["id"])
        return out

    def accepted_proposals(self, limit: int) -> list[dict]:
        return [{"name": p["name"], "spec": p["spec"]} for p in reversed(self.proposals) if p["status"] == "accepted"][:limit]

    def latest_journal(self) -> list[dict]:
        latest: dict[tuple, dict] = {}
        for (run_id, strat, day), r in sorted(self.journal.items(), key=lambda kv: kv[0][2]):
            latest[(run_id, strat)] = r
        return list(latest.values())


def daily_job(cache: MarketCache, store, symbols: list[str]) -> dict:
    """Section 7 job, data part: new daily bars for the universe, then the journal. Never runs the
    tournament nor calls the agent. Safe to repeat: bars and journal rows are upserts."""
    fetched = [prepare(cache, s) for s in symbols]
    j = journal.update_journal(store, cache.repo, cache.clock())
    return {"symbols": len(fetched), "errors": [f["symbol"] for f in fetched if f["error"]], "journal": j}
