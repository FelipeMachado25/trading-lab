"""Storage of the discovery engine: Postgres (the real thing) and memory (tests), same interface."""
from __future__ import annotations

import copy
import json
from datetime import date

from .learning import build_history
from .portfolio import Account


def _dumps(x) -> str:
    return json.dumps(x, allow_nan=False, default=str)


class MemoryStore:
    def __init__(self):
        self.runs, self.sigs, self.events, self.trials, self.notes = [], [], [], [], []
        self.trades, self.equity = [], {}
        self.acc: dict | None = None
        self.alloc: dict | None = None
        self.today = "2000-01-01"

    def start_run(self, trigger, day):
        self.today = day
        self.runs.append({"id": len(self.runs) + 1, "trigger": trigger, "day": day, "ok": None})
        return len(self.runs)

    def has_ok_run(self, day):
        return any(r["day"] == day and r["ok"] for r in self.runs)

    def finish_run(self, run_id, ok, requests, summary, note):
        self.runs[run_id - 1].update(ok=ok, requests=requests, summary=json.loads(_dumps(summary)), note=note)

    def signals(self, statuses):
        return [copy.deepcopy(s) for s in self.sigs if s["status"] in statuses]

    def add_signal(self, run_id, parent_id, spec, key, params, metrics, reason):
        sid = len(self.sigs) + 1
        self.sigs.append({"id": sid, "runId": run_id, "parentId": parent_id, "label": spec["name"], "key": key, "spec": spec,
                          "params": params, "status": "candidate", "reason": reason, "metrics": json.loads(_dumps(metrics)),
                          "live": {}, "createdDay": self.today})
        self.events.append({"signal": sid, "run": run_id, "from": None, "to": "candidate", "reason": reason})
        return sid

    def set_status(self, sid, run_id, to, reason):
        s = self.sigs[sid - 1]
        self.events.append({"signal": sid, "run": run_id, "from": s["status"], "to": to, "reason": reason})
        s.update(status=to, reason=reason)

    def update_live(self, sid, live):
        self.sigs[sid - 1]["live"] = dict(live)

    def count_trials(self):
        """Only formulas that were actually evaluated: a typo cannot be "good by chance"."""
        return sum(1 for t in self.trials if t["key"])

    def add_trial(self, run_id, key, label, accepted, reason, family=None, spec=None, metrics=None):
        self.trials.append({"run": run_id, "key": key, "label": label, "accepted": accepted, "reason": reason,
                            "family": family, "spec": spec, "metrics": json.loads(_dumps(metrics)) if metrics else None})

    def known_keys(self):
        return {t["key"] for t in self.trials if t["key"]} | {s["key"] for s in self.sigs}

    def history(self):
        trials = [t for t in reversed(self.trials) if t["key"]][:300]
        return build_history(trials,
                             [{"signal": s["label"], "reason": s["reason"]} for s in self.sigs if s["status"] == "retired"][-10:],
                             [{"signal": s["label"], "entry": s["spec"]["entry"], "live": s["live"]} for s in self.sigs if s["status"] == "active"])

    def allocation(self):
        return self.alloc

    def set_allocation(self, alloc):
        self.alloc = dict(alloc)

    def account(self, starting_cash):
        if self.acc is None:
            self.acc = {"start": starting_cash, "cash": starting_cash, "positions": {}}
        return Account(self.acc["cash"], copy.deepcopy(self.acc["positions"]))

    def starting_cash(self):
        return self.acc["start"]

    def save_account(self, acc):
        self.acc.update(cash=acc.cash, positions=copy.deepcopy(acc.positions))

    def pending_trades(self):
        return [dict(t) for t in self.trades if t["status"] == "pending"]

    def mark_trade(self, tid, fill_day, res):
        t = self.trades[tid - 1]
        t.update(status="filled" if res else "cancelled", fillDay=fill_day, fill=res)

    def replace_pending(self, run_id, day, orders):
        for t in self.trades:
            if t["status"] == "pending":
                t["status"] = "cancelled"
        for o in orders:
            self.trades.append({"id": len(self.trades) + 1, "run": run_id, "decidedDay": day, "status": "pending", **o})

    def record_equity(self, day, equity, cash):
        self.equity[day] = (equity, cash)

    def add_note(self, question, answer, model):
        self.notes.append((question, answer, model))


class PgStore:
    """Only the engine's tables, plus agent_slots/agent_requests (limiter) and agent_notes (summary)."""

    def __init__(self, conn):
        self.c = conn

    def _one(self, q, args=()):
        return self.c.execute(q, args).fetchone()

    def start_run(self, trigger, day):
        return int(self._one("insert into discovery_runs (trigger, day) values (%s, %s) returning id", (trigger, day))[0])

    def has_ok_run(self, day):
        return self._one("select 1 from discovery_runs where day = %s and ok", (day,)) is not None

    def finish_run(self, run_id, ok, requests, summary, note):
        self.c.execute("update discovery_runs set finished_at = now(), ok = %s, requests = %s, summary = %s::jsonb, note = %s where id = %s",
                       (ok, requests, _dumps(summary), note, run_id))

    def signals(self, statuses):
        rows = self.c.execute(
            "select id, label, formula_key, spec, params, status, reason, metrics, live, (created_at at time zone 'UTC')::date, parent_id"
            " from signals where status = any(%s) order by id", (list(statuses),)).fetchall()
        return [{"id": int(r[0]), "label": r[1], "key": r[2], "spec": r[3], "params": r[4], "status": r[5], "reason": r[6],
                 "metrics": r[7], "live": r[8], "createdDay": r[9].isoformat() if isinstance(r[9], date) else str(r[9]), "parentId": r[10]} for r in rows]

    def add_signal(self, run_id, parent_id, spec, key, params, metrics, reason):
        sid = int(self._one(
            "insert into signals (run_id, parent_id, label, formula_key, spec, params, status, reason, metrics)"
            " values (%s, %s, %s, %s, %s::jsonb, %s::jsonb, 'candidate', %s, %s::jsonb) returning id",
            (run_id, parent_id, spec["name"], key, _dumps(spec), _dumps(params), reason, _dumps(metrics)))[0])
        self.c.execute("insert into signal_events (signal_id, run_id, from_status, to_status, reason) values (%s, %s, null, 'candidate', %s)",
                       (sid, run_id, reason))
        return sid

    def set_status(self, sid, run_id, to, reason):
        self.c.execute(
            "insert into signal_events (signal_id, run_id, from_status, to_status, reason) select id, %s, status, %s, %s from signals where id = %s",
            (run_id, to, reason, sid))
        self.c.execute("update signals set status = %s, reason = %s, status_at = now() where id = %s", (to, reason, sid))

    def update_live(self, sid, live):
        self.c.execute("update signals set live = %s::jsonb where id = %s", (_dumps(live), sid))

    def count_trials(self):
        return int(self._one("select count(*) from signal_trials where formula_key is not null")[0])

    def add_trial(self, run_id, key, label, accepted, reason, family=None, spec=None, metrics=None):
        self.c.execute("insert into signal_trials (run_id, formula_key, label, accepted, reason, family, spec, metrics)"
                       " values (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb)",
                       (run_id, key, label, accepted, reason, family, _dumps(spec) if spec else None, _dumps(metrics) if metrics else None))

    def known_keys(self):
        rows = self.c.execute("select formula_key from signal_trials where formula_key is not null union select formula_key from signals").fetchall()
        return {r[0] for r in rows}

    def history(self):
        trials = self.c.execute("select label, accepted, reason, family, spec, metrics from signal_trials"
                                " where formula_key is not null order by id desc limit 300").fetchall()
        retired = self.c.execute("select label, reason from signals where status = 'retired' order by status_at desc limit 10").fetchall()
        active = self.c.execute("select label, spec->>'entry', live from signals where status = 'active'").fetchall()
        return build_history([{"label": a, "accepted": b, "reason": c, "family": d, "spec": e, "metrics": f} for a, b, c, d, e, f in trials],
                             [{"signal": a, "reason": b} for a, b in retired],
                             [{"signal": a, "entry": b, "live": c} for a, b, c in active])

    def allocation(self):
        row = self._one("select allocation, allocated_at from agent_portfolio where id = 1")
        return row[0] if row and row[1] is not None else None

    def set_allocation(self, alloc):
        self.c.execute("update agent_portfolio set allocation = %s::jsonb, allocated_at = now() where id = 1", (_dumps(alloc),))

    def account(self, starting_cash):
        self.c.execute("insert into agent_portfolio (id, starting_cash, cash) values (1, %s, %s) on conflict (id) do nothing",
                       (starting_cash, starting_cash))
        cash = float(self._one("select cash from agent_portfolio where id = 1")[0])
        pos = {s: {"qty": float(q), "avgCost": float(a)} for s, q, a in self.c.execute("select symbol, qty, avg_cost from agent_positions").fetchall()}
        return Account(cash, pos)

    def starting_cash(self):
        return float(self._one("select starting_cash from agent_portfolio where id = 1")[0])

    def save_account(self, acc):
        self.c.execute("update agent_portfolio set cash = %s where id = 1", (acc.cash,))
        self.c.execute("delete from agent_positions")
        for s, p in acc.positions.items():
            self.c.execute("insert into agent_positions (symbol, qty, avg_cost) values (%s, %s, %s)", (s, p["qty"], p["avgCost"]))

    def pending_trades(self):
        rows = self.c.execute("select id, decided_day, symbol, side, qty from agent_trades where status = 'pending' order by side desc, id").fetchall()
        return [{"id": int(i), "decidedDay": d.isoformat(), "symbol": s, "side": sd, "qty": float(q)} for i, d, s, sd, q in rows]

    def mark_trade(self, tid, fill_day, res):
        if res is None:
            self.c.execute("update agent_trades set status = 'cancelled', fill_day = %s where id = %s", (fill_day, tid))
        else:
            self.c.execute("update agent_trades set status = 'filled', fill_day = %s, qty = %s, price_usd = %s, commission = %s where id = %s",
                           (fill_day, res["qty"], res["priceUsd"], res["commission"], tid))

    def replace_pending(self, run_id, day, orders):
        self.c.execute("update agent_trades set status = 'cancelled' where status = 'pending'")
        for o in orders:
            self.c.execute("insert into agent_trades (run_id, decided_day, symbol, side, qty) values (%s, %s, %s, %s, %s)",
                           (run_id, day, o["symbol"], o["side"], o["qty"]))

    def record_equity(self, day, equity, cash):
        self.c.execute("insert into agent_equity (day, equity, cash) values (%s, %s, %s)"
                       " on conflict (day) do update set equity = excluded.equity, cash = excluded.cash", (day, equity, cash))

    def add_note(self, question, answer, model):
        self.c.execute("insert into agent_notes (question, answer, provider, model) values (%s, %s, 'nvidia', %s)", (question, answer, model))
