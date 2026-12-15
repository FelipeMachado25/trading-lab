"""Entry point of the GitHub Actions workflow: python -m tradinglab.discovery [--trigger manual]"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone


def load_env_file(path: str = ".env.local", env=os.environ) -> None:
    """Running at home (npm run discovery): take settings from .env.local without overriding real env vars."""
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf8"):
        m = re.match(r"""^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(["']?)(.*?)\2\s*$""", line)
        if m and m.group(1) not in env:
            env[m.group(1)] = m.group(3)


def main(argv: list[str], env=os.environ) -> int:
    if env.get("DISCOVERY_ENABLED", "on").strip().lower() == "off":
        print("DISCOVERY_ENABLED=off: the engine does nothing.")
        return 0
    trigger = "manual" if "manual" in argv else "daily" if "daily" in argv else "schedule"
    url = env.get("DATABASE_URL_DISCOVERY") or env.get("DATABASE_URL")
    if not url:
        print("Falta DATABASE_URL_DISCOVERY.", file=sys.stderr)
        return 2

    import psycopg

    from tradinglab.db import PgRepo

    from .engine import Settings, run
    from .llm import TAKE_SLOT_SQL, client_from_env
    from .store import PgStore

    settings = Settings.from_env(env)
    with psycopg.connect(url, connect_timeout=15, autocommit=True) as conn:
        repo = PgRepo(conn)
        now = datetime.now(timezone.utc)

        def load(symbols):
            return {s: b for s in symbols for b in [repo.read(s, "1d", now - timedelta(days=365 * 6), now)] if not b.empty}

        llm = client_from_env(env, lambda: conn.execute(TAKE_SLOT_SQL, ("discovery",)).fetchone() is not None)
        out = run(PgStore(conn), load, llm, settings, trigger)
    print(json.dumps({k: out[k] for k in ("runId", "day", "skipped", "events", "tested", "ai", "portfolio") if k in out}, ensure_ascii=False, indent=1, default=str))
    return 0


if __name__ == "__main__":
    load_env_file()
    sys.exit(main(sys.argv[1:]))
