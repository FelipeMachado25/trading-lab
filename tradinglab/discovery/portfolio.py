"""The agent's own simulated account (spec section 13). Same rules as the user's paper broker: decisions at a
close, fills at the next bar's open, commission and slippage, long only, no leverage. Values in USD;
euro symbols are converted with the EURUSD=X close. The user's account is never read or written here."""
from __future__ import annotations

import math
from dataclasses import dataclass, field

EUR_SUFFIXES = (".MC", ".PA", ".DE", ".AS", ".MI", ".BR", ".LS", ".HE", ".VI", ".IR")
FX_SYMBOL = "EURUSD=X"
MIN_TRADE_USD = 25.0


def is_eur(symbol: str) -> bool:
    return symbol.upper().endswith(EUR_SUFFIXES)


def to_usd(symbol: str, price: float, eurusd: float) -> float:
    return price * eurusd if is_eur(symbol) else price


@dataclass
class Account:
    cash: float
    positions: dict[str, dict] = field(default_factory=dict)  # symbol -> {"qty", "avgCost"} (USD)

    def equity(self, prices_usd: dict[str, float]) -> float:
        return self.cash + sum(p["qty"] * prices_usd.get(s, p["avgCost"]) for s, p in self.positions.items())


def target_weights(sleeves: dict, strategy_weights: dict) -> dict[str, float]:
    """`sleeves`: signal id -> share of capital. `strategy_weights`: signal id -> {symbol: weight within its sleeve}."""
    out: dict[str, float] = {}
    for sid, share in sleeves.items():
        for sym, w in (strategy_weights.get(sid) or {}).items():
            if w > 0:
                out[sym] = out.get(sym, 0.0) + share * w
    total = sum(out.values())
    if total > 1:  # never leverage
        out = {k: v / total for k, v in out.items()}
    return out


def _floor4(x: float) -> float:
    return math.floor(x * 10_000) / 10_000


def make_orders(acc: Account, target: dict[str, float], prices_usd: dict[str, float], min_trade_usd: float = MIN_TRADE_USD) -> list[dict]:
    """Orders that move the account towards `target` weights at these prices. Sells first, then buys."""
    eq = acc.equity(prices_usd)
    sells, buys = [], []
    for sym in sorted(set(target) | set(acc.positions)):
        price = prices_usd.get(sym)
        if not price or price <= 0:
            continue
        have = acc.positions.get(sym, {}).get("qty", 0.0)
        want = eq * target.get(sym, 0.0) / price
        diff = want - have
        if abs(diff) * price < min_trade_usd and not (target.get(sym, 0.0) == 0 and have > 0):
            continue
        qty = _floor4(min(abs(diff), have)) if diff < 0 else _floor4(diff)
        if qty <= 0:
            continue
        (sells if diff < 0 else buys).append({"symbol": sym, "side": "sell" if diff < 0 else "buy", "qty": qty})
    return sells + buys


def fill(acc: Account, order: dict, open_usd: float, slippage: float, commission: float) -> dict | None:
    """Fills one order at the next open. Buys shrink to the cash available; sells to the shares held."""
    sym, side = order["symbol"], order["side"]
    if side == "sell":
        pos = acc.positions.get(sym)
        qty = _floor4(min(order["qty"], pos["qty"] if pos else 0.0))
        if qty <= 0:
            return None
        price = open_usd * (1 - slippage)
        acc.cash += qty * price - commission
        pos["qty"] = _floor4(pos["qty"] - qty)
        if pos["qty"] <= 0:
            del acc.positions[sym]
    else:
        price = open_usd * (1 + slippage)
        qty = _floor4(min(order["qty"], max(0.0, acc.cash - commission) / price))
        if qty <= 0:
            return None
        pos = acc.positions.setdefault(sym, {"qty": 0.0, "avgCost": 0.0})
        cost = pos["qty"] * pos["avgCost"] + qty * price + commission
        pos["qty"] = _floor4(pos["qty"] + qty)
        pos["avgCost"] = cost / pos["qty"]
        acc.cash -= qty * price + commission
    return {"symbol": sym, "side": side, "qty": qty, "priceUsd": price, "commission": commission}
