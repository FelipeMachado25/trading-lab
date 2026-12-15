"""Postgres (Neon) storage for bars and their coverage."""
from __future__ import annotations

import os
from contextlib import contextmanager

import pandas as pd

from .cache import Coverage
from .market_data import OHLCV, empty_bars


@contextmanager
def connect():
    import psycopg

    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set")
    with psycopg.connect(url, connect_timeout=10, autocommit=True) as conn:
        yield conn


class PgRepo:
    def __init__(self, conn):
        self.conn = conn

    def read(self, symbol, interval, start, end):
        lo = pd.Timestamp(start).tz_convert("UTC")
        if interval == "1d":
            lo = lo.normalize()
        rows = self.conn.execute(
            "select ts, open, high, low, close, volume from bars"
            " where symbol = %s and interval = %s and ts >= %s and ts <= %s order by ts",
            (symbol, interval, lo.to_pydatetime(), end),
        ).fetchall()
        if not rows:
            return empty_bars()
        df = pd.DataFrame(rows, columns=["ts", *OHLCV])
        df["ts"] = pd.to_datetime(df["ts"], utc=True)
        return df.set_index("ts").astype("float64")

    def upsert(self, symbol, interval, bars):
        data = [
            (symbol, interval, ts.to_pydatetime(), float(r.open), float(r.high), float(r.low), float(r.close), float(r.volume))
            for ts, r in bars.iterrows()
        ]
        with self.conn.cursor() as cur:
            cur.executemany(
                "insert into bars (symbol, interval, ts, open, high, low, close, volume) values (%s,%s,%s,%s,%s,%s,%s,%s)"
                " on conflict (symbol, interval, ts) do update set open = excluded.open, high = excluded.high,"
                " low = excluded.low, close = excluded.close, volume = excluded.volume, fetched_at = now()",
                data,
            )

    def coverage(self, symbol, interval):
        row = self.conn.execute(
            "select covered_from, covered_to, checked_at from bar_coverage where symbol = %s and interval = %s",
            (symbol, interval),
        ).fetchone()
        return Coverage(*row) if row else None

    def set_coverage(self, symbol, interval, cov):
        self.conn.execute(
            "insert into bar_coverage (symbol, interval, covered_from, covered_to, checked_at) values (%s,%s,%s,%s,%s)"
            " on conflict (symbol, interval) do update set covered_from = excluded.covered_from,"
            " covered_to = excluded.covered_to, checked_at = excluded.checked_at",
            (symbol, interval, cov.covered_from, cov.covered_to, cov.checked_at),
        )
