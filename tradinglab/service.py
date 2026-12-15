"""Use cases behind the HTTP API, independent of FastAPI and of the storage backend."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .cache import MarketCache
from .indicators import clean, rsi, sma

LOOKBACK = {"1d": timedelta(days=365 * 5 + 10), "1h": timedelta(days=59)}


def bars_payload(cache: MarketCache, symbol: str, interval: str) -> dict:
    now = cache.clock()
    res = cache.get_bars(symbol, interval, now - LOOKBACK[interval], now)
    df = res.bars
    closes = df["close"].tolist()
    if interval == "1d":
        times: list = [ts.strftime("%Y-%m-%d") for ts in df.index]
    else:
        times = [int(ts.timestamp()) for ts in df.index]
    return {
        "symbol": symbol,
        "interval": interval,
        "bars": [
            {"t": t, "o": round(r.open, 4), "h": round(r.high, 4), "l": round(r.low, 4), "c": round(r.close, 4), "v": int(r.volume)}
            for t, r in zip(times, df.itertuples())
        ],
        "indicators": {
            "sma20": clean(sma(closes, 20)),
            "sma50": clean(sma(closes, 50)),
            "sma200": clean(sma(closes, 200)),
            "rsi14": clean(rsi(closes, 14), 2),
        },
        "meta": _meta(res),
    }


def quotes_payload(cache: MarketCache, symbols: list[str]) -> list[dict]:
    now = cache.clock()
    out = []
    for s in symbols:
        res = cache.get_bars(s, "1d", now - timedelta(days=12), now)
        closes = res.bars["close"].tolist()
        last = closes[-1] if closes else None
        prev = closes[-2] if len(closes) > 1 else None
        out.append({
            "symbol": s,
            "last": round(last, 4) if last is not None else None,
            "change_pct": round((last / prev - 1) * 100, 2) if last and prev else None,
            **_meta(res),
        })
    return out


def _meta(res) -> dict:
    iso = lambda d: d.astimezone(timezone.utc).isoformat() if isinstance(d, datetime) else None
    return {
        "source": res.source,
        "stale": res.stale,
        "last_bar": iso(res.last_bar),
        "checked_at": iso(res.checked_at),
        "error": res.error,
    }
