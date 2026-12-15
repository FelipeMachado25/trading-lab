"""Backtest engine and metrics, with the same execution rules as the simulated broker.

- A target decided at the close of bar t is executed at the OPEN of bar t+1 (never the same bar).
- Slippage moves the fill price against us; a fixed commission is charged per order.
- Long only, no leverage: buys are capped by the cash available after the sells of that open.
- Quantities are fractional, rounded down to 4 decimals.
- A symbol only trades on bars where it really traded (holidays are carried, not traded).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

TRADING_DAYS = 252


@dataclass(frozen=True)
class Costs:
    capital: float = 1_000_000.0
    slippage: float = 0.0005
    commission: float = 1.10  # USD per order (1 EUR at ~1.10)


@dataclass
class Trade:
    symbol: str
    entry_ts: pd.Timestamp
    exit_ts: pd.Timestamp
    entry_price: float  # average cost per unit, commissions included
    exit_price: float
    qty: float  # largest size held during the trade
    pnl: float  # net of slippage and commissions
    open: bool = False  # still held at the end: valued at the last close

    def to_json(self) -> dict:
        return {
            "symbol": self.symbol, "entry": self.entry_ts.strftime("%Y-%m-%d"), "exit": self.exit_ts.strftime("%Y-%m-%d"),
            "entryPrice": round(self.entry_price, 4), "exitPrice": round(self.exit_price, 4), "qty": round(self.qty, 4),
            "pnl": round(self.pnl, 2), "open": self.open,
        }


@dataclass
class Fill:
    ts: pd.Timestamp
    symbol: str
    side: str
    qty: float
    price: float


@dataclass
class Result:
    equity: pd.Series
    trades: list[Trade] = field(default_factory=list)
    fills: list[Fill] = field(default_factory=list)


def _floor4(x: float) -> float:
    return math.floor(x * 10_000 + 1e-9) / 10_000


def align(bars: dict[str, pd.DataFrame]) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Union calendar across symbols. Prices are carried forward over holidays; `traded` marks real bars."""
    opens = pd.DataFrame({s: b["open"] for s, b in bars.items()}).sort_index()
    closes = pd.DataFrame({s: b["close"] for s, b in bars.items()}).sort_index()
    traded = opens.notna()
    return opens.ffill(), closes.ffill(), traded


def run_backtest(opens: pd.DataFrame, closes: pd.DataFrame, weights: pd.DataFrame, costs: Costs = Costs(),
                 traded: pd.DataFrame | None = None) -> Result:
    idx, syms = closes.index, list(closes.columns)
    O, C = opens[syms].to_numpy(float), closes[syms].to_numpy(float)
    W = weights.reindex(index=idx, columns=syms).fillna(0.0).to_numpy(float)
    can = (traded[syms].to_numpy(bool) if traded is not None else np.ones_like(O, bool)) & np.isfinite(O)
    T, N = O.shape

    cash, units, cur = costs.capital, np.zeros(N), np.zeros(N)
    equity = np.empty(T)
    equity[0] = cash
    lots: dict[int, dict] = {}
    trades: list[Trade] = []
    fills: list[Fill] = []

    for t in range(1, T):
        tgt = W[t - 1]  # decided at the previous close
        todo = np.where((np.abs(tgt - cur) > 1e-9) & can[t])[0]
        if todo.size:
            px = np.where(np.isfinite(O[t]), O[t], 0.0)
            eq_open = cash + float(units @ px)
            desired = {i: _floor4(eq_open * tgt[i] / O[t, i]) for i in todo}
            for i in sorted(todo, key=lambda i: desired[i] - units[i]):  # sells first, then buys
                q = desired[i] - units[i]
                if q < 0:
                    q = -q
                    price = O[t, i] * (1 - costs.slippage)
                    cash += q * price - costs.commission
                    lot = lots[i]
                    share = q / units[i]
                    lot["pnl"] += q * price - costs.commission - lot["cost"] * share
                    lot["cost"] *= 1 - share
                    units[i] = 0.0 if desired[i] < 1e-9 else desired[i]
                    fills.append(Fill(idx[t], syms[i], "sell", q, price))
                    if units[i] == 0.0:
                        trades.append(Trade(syms[i], lot["entry"], idx[t], lot["avg_in"], price, lot["max_qty"], lot["pnl"]))
                        del lots[i]
                elif q > 0:
                    price = O[t, i] * (1 + costs.slippage)
                    q = min(q, _floor4((cash - costs.commission) / price))
                    if q <= 0:
                        cur[i] = tgt[i]
                        continue
                    cash -= q * price + costs.commission
                    lot = lots.setdefault(i, {"entry": idx[t], "cost": 0.0, "pnl": 0.0, "max_qty": 0.0, "bought": 0.0, "paid": 0.0})
                    lot["cost"] += q * price + costs.commission
                    lot["bought"] += q
                    lot["paid"] += q * price + costs.commission
                    lot["avg_in"] = lot["paid"] / lot["bought"]
                    units[i] += q
                    lot["max_qty"] = max(lot["max_qty"], units[i])
                    fills.append(Fill(idx[t], syms[i], "buy", q, price))
                cur[i] = tgt[i]
        equity[t] = cash + float(units @ np.where(np.isfinite(C[t]), C[t], 0.0))

    for i, lot in lots.items():  # still open at the end: mark to the last close
        last = C[-1, i]
        trades.append(Trade(syms[i], lot["entry"], idx[-1], lot["avg_in"], last, lot["max_qty"],
                            lot["pnl"] + units[i] * last - lot["cost"], open=True))
    trades.sort(key=lambda tr: (tr.exit_ts, tr.symbol))
    return Result(pd.Series(equity, index=idx), trades, fills)


def metrics(equity: pd.Series, trades: list[Trade]) -> dict:
    e = equity.dropna()
    rets = e.pct_change().dropna()
    n = len(rets)
    total = float(e.iloc[-1] / e.iloc[0] - 1) if len(e) > 1 else 0.0
    cagr = float((1 + total) ** (TRADING_DAYS / n) - 1) if n > 0 and total > -1 else -1.0
    sd = float(rets.std(ddof=1)) if n > 1 else 0.0
    sharpe = float(rets.mean() / sd * math.sqrt(TRADING_DAYS)) if sd > 0 else 0.0
    max_dd = float((1 - e / e.cummax()).max()) if len(e) else 0.0
    pnls = [tr.pnl for tr in trades]
    wins = [p for p in pnls if p > 0]
    losses = [p for p in pnls if p < 0]
    win_rate = len(wins) / len(pnls) if pnls else 0.0
    pf = (sum(wins) / -sum(losses)) if losses else (None if wins else 0.0)  # None = no losing trades
    return {
        "totalReturn": round(total, 6), "cagr": round(cagr, 6), "sharpe": round(sharpe, 4), "maxDrawdown": round(max_dd, 6),
        "winRate": round(win_rate, 4), "profitFactor": None if pf is None else round(pf, 4), "trades": len(pnls),
    }


def segment(result: Result, start: pd.Timestamp | None, end: pd.Timestamp | None) -> dict:
    """Metrics restricted to [start, end): the equity in that window and the trades that closed in it."""
    e = result.equity
    if start is not None:
        e = e[e.index >= start]
    if end is not None:
        e = e[e.index < end]
    trs = [tr for tr in result.trades if (start is None or tr.exit_ts >= start) and (end is None or tr.exit_ts < end)]
    return metrics(e, trs)


MAX_DRAWDOWN = 0.20
MIN_TRADES = 20


def disqualification(m: dict) -> list[dict]:
    out = []
    if m["maxDrawdown"] > MAX_DRAWDOWN:
        out.append({"code": "max_drawdown", "value": m["maxDrawdown"], "limit": MAX_DRAWDOWN})
    if m["trades"] < MIN_TRADES:
        out.append({"code": "few_trades", "value": m["trades"], "limit": MIN_TRADES})
    return out


def _clip(x: float) -> float:
    return max(-1.0, min(1.0, x))


def score(m: dict) -> float:
    """Composite score 0-100: Sharpe 40 %, annual return 30 %, profit factor 15 %, win rate 15 %."""
    pf = 3.0 if m["profitFactor"] is None else m["profitFactor"]
    s = (0.40 * _clip(m["sharpe"] / 2) + 0.30 * _clip(m["cagr"] / 0.30)
         + 0.15 * _clip((pf - 1) / 2) + 0.15 * _clip((m["winRate"] - 0.5) * 2))
    return round((s + 1) * 50, 1)
