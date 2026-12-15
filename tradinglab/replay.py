"""Strategy replay: four strategies, $100,000 each, over the discovery engine's walk-forward window.

Historical replay · not live trading · past results don't predict future ones.

- The window is exactly the one the discovery engine uses to judge a signal (the stitched walk-forward test windows of
  its validation context), so the numbers match the Discovery tab.
- Prices are daily bars from yfinance with auto_adjust=True: adjusted for splits and dividends, i.e. total return,
  the same for SPY and for every strategy.
- Decisions use data up to a close; orders fill at the next bar's open with the app's costs (fee per order + slippage).
- Signals (c) and (d) are replayed exactly as the engine validated them: walk-forward re-picks their parameters from the
  grid every 6 months. Those strategies hold cash when their rules say "out" (that is part of the rule).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import timedelta

import numpy as np
import pandas as pd

from tradinglab.backtest import Costs, _floor4, align, run_backtest
from tradinglab.discovery.engine import DEFAULT_UNIVERSE
from tradinglab.discovery.portfolio import FX_SYMBOL
from tradinglab.discovery.validate import build_context
from tradinglab.formula import formula_class, validate
from tradinglab.tournament import BENCHMARK, YEARS
from tradinglab.walkforward import windows

START_CASH = 100_000.0
COSTS = Costs(START_CASH, 0.0005, 1.10)  # the engine's validation costs: €1 fee at 1.10 USD/EUR + 0.05% slippage
WATCHLIST = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "ASML"]  # USD tickers only
LABEL = "Historical replay · not live trading · past results don't predict future ones"

# Data day of discovery run 49511674557 (2026-12-15): the run that accepted (c) and measured (d).
AS_OF = "2026-12-15"

# Exact specs as stored in signal_trials for discovery run 15 (trials #63 and #64): entry, exit, params and grid.
# The engine reported walk-forward +64.06% (accepted) and +54.39% (rejected) vs SPY +58.12% for this window.
SIGNALS: dict[str, dict] = {
    "Zscore_Momentum_Alta": {
        "name": "Zscore_Momentum_Alta",
        "entry": "close > sma(close, lento) and zscore(close, corto) > 0",
        "exit": "close < sma(close, lento)",
        "params": {"corto": 20, "lento": 200},
        "grid": {"corto": [10, 20, 30], "lento": [150, 200, 250]},
    },
    "Ret_Momentum_Filtro_Tendencia": {
        "name": "Ret_Momentum_Filtro_Tendencia",
        "entry": "ret(close, mom) > 0 and close > sma(close, lenta)",
        "exit": "close < sma(close, lenta)",
        "params": {"mom": 63, "lenta": 100},
        "grid": {"mom": [30, 63, 90], "lenta": [80, 100, 120]},
    },
}
ENGINE_WF = {"accepted": 0.640633, "nearMiss": 0.543933, "spy": 0.581206}  # signal_trials.metrics of run 15


@dataclass
class Sim:
    """A replayed strategy: equity at each close and every fill (date, symbol, signed qty, fill price)."""
    equity: pd.Series
    fills: list[tuple[pd.Timestamp, str, float, float]] = field(default_factory=list)
    params: list[dict] = field(default_factory=list)
    exposure: pd.Series | None = None  # set when positions don't carry over (walk-forward restarts each window in cash)


# --- data and window ---------------------------------------------------------------------------------------

def engine_frames(load_bars, as_of: str = AS_OF, universe: list[str] | None = None):
    """The same frames the discovery engine builds on `as_of`: union calendar, last 5 years, symbols with ≥ 260 bars."""
    uni = list(universe or DEFAULT_UNIVERSE)
    if BENCHMARK not in uni:
        uni.insert(0, BENCHMARK)
    bars = load_bars(uni + [FX_SYMBOL], as_of)
    bars.pop(FX_SYMBOL, None)
    bars = {s: b for s, b in bars.items() if len(b) >= 260}
    opens, closes, traded = align(bars)
    keep = closes.index >= closes.index[-1] - timedelta(days=365 * YEARS)
    return opens[keep], closes[keep], traded[keep]


def replay_window(opens, closes, traded) -> tuple[int, int, object]:
    """Rows [first, last] of the stitched walk-forward test windows inside the engine's pre-holdout data.
    `first` is the last training close (the curve's starting point, like walk_forward's stitched equity)."""
    ctx = build_context(opens, closes, traded, COSTS)
    wins = windows(ctx.cut)
    return wins[0].test_start - 1, wins[-1].test_end - 1, ctx


# --- simulators ----------------------------------------------------------------------------------------------

def rebalance_sim(opens: pd.DataFrame, closes: pd.DataFrame, traded: pd.DataFrame, rebalance_rows: set[int],
                  target: dict[str, float], costs: Costs = COSTS) -> Sim:
    """Fully invested, fixed target weights. At each row in `rebalance_rows` the decision is taken at that close and
    filled at the next open: sells first, then buys, each with slippage and the fee. Cash left is only the rounding
    to 0.0001 units and the fees. Row 0 must be a rebalance row (the starting point, all cash)."""
    syms = list(target)
    O, C = opens[syms].to_numpy(float), closes[syms].to_numpy(float)
    can = traded[syms].to_numpy(bool) & np.isfinite(O)
    w = np.array([target[s] for s in syms])
    cash, units = costs.capital, np.zeros(len(syms))
    eq = np.empty(len(closes))
    eq[0] = cash
    fills, pending = [], 0 in rebalance_rows
    for t in range(1, len(closes)):
        if pending and can[t].all():
            px = O[t]
            value = cash + float(units @ px)
            # Leave room for one fee per symbol and the buy slippage, so the buys always fit.
            budget = max(0.0, value - costs.commission * len(syms))
            desired = np.array([_floor4(budget * w[i] / (px[i] * (1 + costs.slippage))) for i in range(len(syms))])
            for i in sorted(range(len(syms)), key=lambda i: desired[i] - units[i]):  # sells first
                q = desired[i] - units[i]
                if abs(q) < 1e-9:
                    continue
                price = px[i] * (1 - costs.slippage) if q < 0 else px[i] * (1 + costs.slippage)
                if q > 0:
                    q = min(q, _floor4((cash - costs.commission) / price))
                    if q <= 0:
                        continue
                cash -= q * price + costs.commission
                units[i] += q
                fills.append((closes.index[t], syms[i], q, price))
            pending = False
        eq[t] = cash + float(units @ np.where(np.isfinite(C[t]), C[t], 0.0))
        if t in rebalance_rows:
            pending = True
    return Sim(pd.Series(eq, index=closes.index), fills)


def month_ends(index: pd.DatetimeIndex) -> set[int]:
    """Rows that are the last bar of a calendar month (decide at that close, fill at the next month's first open)."""
    ym = index.year * 12 + index.month
    return {i for i in range(len(index) - 1) if ym[i] != ym[i + 1]}


def windowed_sim(ctx, first: int, last: int, run_window, costs: Costs = COSTS) -> Sim:
    """The engine's walk-forward method for any strategy: every 6-month test window starts flat at the last training
    close with the equity carried over, trades through the window, and the windows are stitched. Positions do not
    carry across windows (the engine's own convention, also for its SPY benchmark).
    `run_window(o, c, t, win, capital) -> (equity Series from row test_start-1, fills, chosen params or None)`."""
    o, c, t = ctx.dev()
    curve, expo, fills, chosen, equity = [pd.Series([costs.capital], index=[c.index[first]])], [pd.Series([0.0], index=[c.index[first]])], [], [], costs.capital
    for win in windows(len(c)):
        eq, window_fills, params = run_window(o, c, t, win, equity)
        curve.append(eq.iloc[1:])
        equity = float(eq.iloc[-1])
        fills += window_fills
        expo.append(exposure(Sim(eq, window_fills), c).iloc[1:])
        if params is not None:
            chosen.append({"from": c.index[win.test_start].strftime("%Y-%m-%d"), "params": params})
    keep = lambda x: x[(x.index >= c.index[first]) & (x.index <= c.index[last])]  # noqa: E731
    return Sim(keep(pd.concat(curve)), fills, chosen, keep(pd.concat(expo)))


def _signed(res) -> list:
    return [(f.ts, f.symbol, f.qty if f.side == "buy" else -f.qty, f.price) for f in res.fills]


def signal_window(spec: dict, costs: Costs = COSTS):
    """A discovery signal, exactly as walk_forward() validates it: pick the grid combo with the best training score."""
    from tradinglab.backtest import metrics, score

    cls = formula_class(validate(spec), "replay")
    combos = cls.combos()
    cache: dict = {}

    def run_window(o, c, t, win, capital):
        if "w" not in cache:
            cache["w"] = [cls(**p).weights(c) for p in combos]
        weights = cache["w"]

        def run(w, a, b, cap):
            return run_backtest(o.iloc[a:b], c.iloc[a:b], w.iloc[a:b], Costs(cap, costs.slippage, costs.commission), t.iloc[a:b])
        scored = [(score(metrics(r.equity, r.trades)), -i, i) for i, w in enumerate(weights) for r in [run(w, win.train_start, win.train_end, costs.capital)]]
        _, _, i = max(scored)
        res = run(weights[i], win.test_start - 1, win.test_end, capital)
        return res.equity, _signed(res), combos[i]
    return run_window


def buy_and_hold_window(symbol: str = BENCHMARK, costs: Costs = COSTS):
    """SPY exactly like the engine's benchmark: walk_forward(BuyAndHold) on SPY alone."""
    def run_window(o, c, t, win, capital):
        a, b = win.test_start - 1, win.test_end
        w = pd.DataFrame(1.0, index=c.index[a:b], columns=[symbol])
        res = run_backtest(o[[symbol]].iloc[a:b], c[[symbol]].iloc[a:b], w, Costs(capital, costs.slippage, costs.commission), t[[symbol]].iloc[a:b])
        return res.equity, _signed(res), None
    return run_window


def equal_weight_window(symbols: list[str], costs: Costs = COSTS):
    """Equal weights, fully invested, rebalanced at every month end inside each window."""
    def run_window(o, c, t, win, capital):
        a, b = win.test_start - 1, win.test_end
        cs = c[symbols].iloc[a:b]
        sim = rebalance_sim(o[symbols].iloc[a:b], cs, t[symbols].iloc[a:b], {0} | month_ends(cs.index),
                            {s: 1 / len(symbols) for s in symbols}, Costs(capital, costs.slippage, costs.commission))
        return sim.equity, sim.fills, None
    return run_window


# --- metrics -------------------------------------------------------------------------------------------------

def exposure(sim: Sim, closes: pd.DataFrame) -> pd.Series:
    """Share of equity in positions at each close, rebuilt from the fills."""
    idx = sim.equity.index
    units = pd.DataFrame(0.0, index=idx, columns=sorted({f[1] for f in sim.fills}))
    for ts, sym, q, _ in sim.fills:
        units.loc[units.index >= ts, sym] += q
    if units.empty:
        return pd.Series(0.0, index=idx)
    value = (units * closes.reindex(index=idx, columns=units.columns).ffill()).sum(axis=1)
    return (value / sim.equity).clip(lower=0)


def stats(sim: Sim, grid: pd.DatetimeIndex, closes: pd.DataFrame, costs: Costs = COSTS) -> dict:
    """Metrics on a common date grid (SPY's trading days in the window), so every strategy is measured alike."""
    e = sim.equity.reindex(grid, method="ffill").dropna()
    r = e.pct_change().dropna()
    total = float(e.iloc[-1] / e.iloc[0] - 1)
    years = (e.index[-1] - e.index[0]).days / 365.25
    vol = float(r.std(ddof=1) * math.sqrt(252))
    fees = costs.commission * len(sim.fills)
    slip = sum(abs(q) * p * costs.slippage / (1 + math.copysign(costs.slippage, q)) for _, _, q, p in sim.fills)
    return {
        "start": round(float(e.iloc[0]), 2), "end": round(float(e.iloc[-1]), 2),
        "totalReturn": round(total, 6), "cagr": round((1 + total) ** (1 / years) - 1, 6),
        "maxDrawdown": round(float((1 - e / e.cummax()).max()), 6), "volatility": round(vol, 6),
        "sharpe": round(float(r.mean() / r.std(ddof=1) * math.sqrt(252)), 4) if r.std(ddof=1) > 0 else 0.0,
        "timeInvested": round(float((sim.exposure if sim.exposure is not None else exposure(sim, closes)).reindex(grid, method="ffill").dropna().mean()), 4),
        "trades": len(sim.fills), "fees": round(fees, 2), "slippage": round(slip, 2), "costs": round(fees + slip, 2),
    }


def insights(rows: list[dict], top_name: str, top_ret: float) -> list[str]:
    """Three plain-English takeaways, written by rules from the numbers (no model involved)."""
    spy = next(r for r in rows if r["key"] == "spy")
    m = spy["metrics"]
    pct = lambda x: f"{x * 100:+.1f}%"  # noqa: E731
    out = []
    winners = sorted((r for r in rows if r["key"] != "spy" and r["metrics"]["totalReturn"] > m["totalReturn"]),
                     key=lambda r: -r["metrics"]["totalReturn"])
    if winners:
        b = winners[0]
        out.append(f"{b['label']} beat SPY ({pct(b['metrics']['totalReturn'])} vs {pct(m['totalReturn'])}), "
                   f"with a max drawdown of {b['metrics']['maxDrawdown'] * 100:.1f}% vs SPY's {m['maxDrawdown'] * 100:.1f}%.")
    else:
        b = max((r for r in rows if r["key"] != "spy"), key=lambda r: r["metrics"]["totalReturn"])
        out.append(f"Nothing beat SPY ({pct(m['totalReturn'])}). The closest was {b['label']} at {pct(b['metrics']['totalReturn'])}, "
                   f"with a max drawdown of {b['metrics']['maxDrawdown'] * 100:.1f}% vs SPY's {m['maxDrawdown'] * 100:.1f}%.")
    c = max(rows, key=lambda r: r["metrics"]["costs"])
    out.append(f"Trading costs took ${c['metrics']['costs']:,.0f} from {c['label']} "
               f"({c['metrics']['trades']} orders, {c['metrics']['costs'] / START_CASH * 100:.1f}% of the starting $100,000); "
               f"buy & hold paid ${m['costs']:,.0f}.")
    out.append(f"Hindsight warning: the equal-weight watchlist was picked in 2026, knowing which stocks won. "
               f"{top_name} alone returned {pct(top_ret)} in this window, so that result includes survivorship bias.")
    return out


# --- data from the database ------------------------------------------------------------------------------------

def db_loader(repo):
    """`load_bars(symbols, as_of)` from the bars table (no network): 6 years back to the end of `as_of`."""
    def load(symbols, as_of):
        end = pd.Timestamp(as_of, tz="UTC") + pd.Timedelta(hours=23, minutes=59)
        out = {}
        for s in symbols:
            b = repo.read(s, "1d", end - pd.Timedelta(days=365 * 6), end.to_pydatetime())
            if not b.empty:
                out[s] = b
        return out
    return load


# --- the whole replay ------------------------------------------------------------------------------------------

def replay(load_bars, as_of: str = AS_OF, signals: dict[str, dict] | None = None) -> dict:
    """All four lines use the engine's walk-forward method (like for like with the Discovery tab). Plain continuous
    SPY buy & hold is reported separately as a footnote."""
    signals = SIGNALS if signals is None else signals
    opens, closes, traded = engine_frames(load_bars, as_of)
    first, last, ctx = replay_window(opens, closes, traded)
    o, c, t = ctx.dev()
    span = c.index[first:last + 1]
    grid = span[t[BENCHMARK].iloc[first:last + 1].to_numpy() | (span == span[0])]  # SPY's trading days in the window

    sims = {
        "spy": ("SPY buy & hold", "The benchmark: SPY bought at the start of each 6-month window (the engine's method).",
                windowed_sim(ctx, first, last, buy_and_hold_window())),
        "watchlist": ("Equal-weight watchlist", f"{', '.join(WATCHLIST)} at 1/{len(WATCHLIST)} each, rebalanced monthly.",
                      windowed_sim(ctx, first, last, equal_weight_window(WATCHLIST))),
    }
    for key, (name, spec) in zip(("accepted", "nearMiss"), signals.items()):
        what = "accepted by the discovery engine" if key == "accepted" else "rejected by the discovery engine (near miss)"
        sims[key] = (name, f"{what}: entry {spec['entry']}" + (f"; exit {spec['exit']}" if spec.get("exit") else ""),
                     windowed_sim(ctx, first, last, signal_window(spec)))

    rows = []
    for key, (label, desc, sim) in sims.items():
        e = sim.equity.reindex(grid, method="ffill").dropna()
        rows.append({
            "key": key, "label": label, "description": desc, "metrics": stats(sim, grid, c),
            "equity": [[d.strftime("%Y-%m-%d"), round(float(v), 2)] for d, v in e.items()],
            "drawdown": [[d.strftime("%Y-%m-%d"), round(float(v), 6)] for d, v in (e / e.cummax() - 1).items()],
            **({"params": sim.params} if sim.params else {}),
        })

    # Footnote: plain, continuous SPY buy & hold over the same dates (bought once at the first open, never re-entered).
    plain = rebalance_sim(o[[BENCHMARK]].iloc[first:last + 1], c[[BENCHMARK]].iloc[first:last + 1],
                          t[[BENCHMARK]].iloc[first:last + 1], {0}, {BENCHMARK: 1.0})
    plain_ret = float(plain.equity.reindex(grid, method="ffill").iloc[-1] / START_CASH - 1)
    moves = (c[WATCHLIST].loc[grid[-1]] / c[WATCHLIST].loc[grid[0]] - 1).drop(BENCHMARK).sort_values()
    top_name, top_ret = moves.index[-1], float(moves.iloc[-1])
    return {
        "label": LABEL, "asOf": as_of, "start": grid[0].strftime("%Y-%m-%d"), "end": grid[-1].strftime("%Y-%m-%d"),
        "capital": START_CASH, "costs": {"feePerOrder": COSTS.commission, "slippage": COSTS.slippage},
        "returns": "Total return: prices adjusted for splits and dividends (yfinance auto_adjust), the same for every strategy.",
        "method": "Every line uses the discovery engine's walk-forward method: it restarts every 6 months and skips the overnight gap at each boundary.",
        "plainSpy": round(plain_ret, 6),
        "footnote": f"Plain SPY buy & hold returned {plain_ret * 100:+.1f}%. The walk-forward method restarts every 6 months and skips overnight gaps at the boundaries.",
        "tableNote": f"Signals trade a {len(c.columns)}-symbol universe and hold cash when their rule is out. "
                     f"Watchlist picked today (hindsight: {top_name} {top_ret * 100:+.1f}% in this window).",
        "strategies": rows, "insights": insights(rows, top_name, top_ret),
    }
