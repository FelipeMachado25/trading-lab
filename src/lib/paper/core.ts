/**
 * Simulated broker core: pure functions, no I/O. Paper money only.
 *
 * Accounting: average cost. A buy's commission goes into the cost basis; a sell's commission
 * reduces realized P&L. So equity - starting cash = realized + unrealized, always.
 * Amounts are in USD (account currency). EUR instruments convert at that day's EURUSD.
 */

export interface PaperConfig {
  startingCash: number;
  commissionUsd: number; // fixed fee per order, in USD (same as the backtests)
  slippage: number; // 0.0005 = 0.05 %
  maxPositionPct: number; // 0.2 = 20 % of equity per symbol
}

export function loadConfig(env: Record<string, string | undefined> = process.env): PaperConfig {
  const num = (v: string | undefined, d: number) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    startingCash: num(env.PAPER_STARTING_CASH, 1_000_000),
    // PAPER_COMMISSION_USD wins; the older PAPER_COMMISSION_EUR is converted at 1.10, like the backtests.
    commissionUsd: num(env.PAPER_COMMISSION_USD, Math.round(num(env.PAPER_COMMISSION_EUR, 1) * 110) / 100),
    slippage: num(env.PAPER_SLIPPAGE, 0.0005),
    maxPositionPct: num(env.PAPER_MAX_POSITION_PCT, 0.2),
  };
}

export type Side = "buy" | "sell";
export type OrderType = "market" | "limit";
export interface Position { qty: number; avgCost: number }
export interface AccountState { cash: number; positions: Record<string, Position> }
export interface OrderRequest { symbol: string; side: Side; type: OrderType; qty: number; limitPrice?: number | null }
export interface PendingOrder extends OrderRequest { id: number; createdAt: string; refBarTs: string | null }
export interface Bar { ts: string; open: number; high: number; low: number; close: number }
export interface Fill {
  orderId: number; symbol: string; side: Side; qty: number; barTs: string;
  priceLocal: number; fxUsd: number; priceUsd: number; commissionUsd: number; realizedPnl: number;
}

export const EUR_SUFFIXES = [".MC", ".PA", ".DE", ".AS", ".MI", ".BR", ".LS", ".HE", ".VI", ".IR"];
export const FX_SYMBOL = "EURUSD=X";

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const EPS = 1e-9;

export function currencyOf(symbol: string): "USD" | "EUR" | null {
  if (symbol.includes("=") || symbol.startsWith("^")) return null;
  const dot = symbol.lastIndexOf(".");
  if (dot < 0) return "USD";
  return EUR_SUFFIXES.includes(symbol.slice(dot)) ? "EUR" : null;
}

/** Local price -> USD. `eurusd` is USD per 1 EUR. */
export function toUsd(symbol: string, priceLocal: number, eurusd: number): number {
  return currencyOf(symbol) === "EUR" ? priceLocal * eurusd : priceLocal;
}

export function newAccount(cfg: PaperConfig): AccountState {
  return { cash: cfg.startingCash, positions: {} };
}

export interface ValidationContext {
  lastPriceLocal: number | null; // latest close of the symbol
  eurusd: number | null; // latest EURUSD
  lastUsd: Record<string, number>; // latest USD price of every held symbol
  reservedCash: number; // estimated cost of other pending buys
  reservedQty: number; // qty of this symbol in other pending sells
  pendingBuyUsdSameSymbol: number; // estimated cost of pending buys of this symbol
}

export function estimateBuyUsd(req: OrderRequest, ctx: ValidationContext, cfg: PaperConfig): number {
  const local = req.type === "limit" ? Number(req.limitPrice) : (ctx.lastPriceLocal ?? 0) * (1 + cfg.slippage);
  const fx = ctx.eurusd ?? 0;
  return req.qty * toUsd(req.symbol, local, fx) + cfg.commissionUsd;
}

/** Returns a message in Spanish when the order must be refused, or null when it can be placed. */
export function validateOrder(state: AccountState, req: OrderRequest, ctx: ValidationContext, cfg: PaperConfig): string | null {
  if (!Number.isFinite(req.qty) || req.qty <= 0) return "Quantity must be greater than 0.";
  if (Math.abs(r4(req.qty) - req.qty) > EPS) return "Quantity allows at most 4 decimals.";
  if (req.side !== "buy" && req.side !== "sell") return "You can only buy or sell.";
  if (req.type === "limit" && !(Number(req.limitPrice) > 0)) return "Enter a limit price greater than 0.";
  if (req.type !== "market" && req.type !== "limit") return "Invalid order type.";
  if (!currencyOf(req.symbol)) return `${req.symbol} can't be traded in the simulation.`;
  if (!ctx.lastPriceLocal || !ctx.eurusd) return `No recent price for ${req.symbol}. Press Refresh and try again.`;

  if (req.side === "sell") {
    const available = (state.positions[req.symbol]?.qty ?? 0) - ctx.reservedQty;
    if (req.qty > available + EPS) return `You don't hold enough ${req.symbol} to sell (available: ${r4(Math.max(available, 0))}).`;
    return null;
  }

  const est = estimateBuyUsd(req, ctx, cfg);
  const freeCash = state.cash - ctx.reservedCash;
  if (est > freeCash + EPS) return `Not enough cash: you need $${est.toFixed(2)} and have $${Math.max(freeCash, 0).toFixed(2)} free.`;

  const equity = state.cash + Object.entries(state.positions).reduce((s, [sym, p]) => s + p.qty * (ctx.lastUsd[sym] ?? p.avgCost), 0);
  const held = (state.positions[req.symbol]?.qty ?? 0) * (ctx.lastUsd[req.symbol] ?? 0);
  const after = held + ctx.pendingBuyUsdSameSymbol + est;
  const cap = cfg.maxPositionPct * equity;
  if (after > cap + EPS) {
    return `Over the ${Math.round(cfg.maxPositionPct * 100)}% per-position limit: max $${cap.toFixed(2)} in ${req.symbol} (it would be $${after.toFixed(2)}).`;
  }
  return null;
}

/** First bar (strictly after the order's reference bar) where the order fills, and the local fill price. */
export function findFill(order: PendingOrder, bars: Bar[], cfg: PaperConfig): { bar: Bar; priceLocal: number } | null {
  const ref = order.refBarTs ? Date.parse(order.refBarTs) : -Infinity;
  for (const bar of bars) {
    if (Date.parse(bar.ts) <= ref) continue;
    if (order.type === "market") {
      const p = order.side === "buy" ? bar.open * (1 + cfg.slippage) : bar.open * (1 - cfg.slippage);
      return { bar, priceLocal: p };
    }
    const lim = Number(order.limitPrice);
    if (order.side === "buy" && bar.low <= lim + EPS) return { bar, priceLocal: Math.min(bar.open, lim) };
    if (order.side === "sell" && bar.high >= lim - EPS) return { bar, priceLocal: Math.max(bar.open, lim) };
  }
  return null;
}

export function applyFill(
  state: AccountState,
  f: { symbol: string; side: Side; qty: number; priceUsd: number; commissionUsd: number },
): { state: AccountState; realizedPnl: number } | { error: string } {
  const positions = { ...state.positions };
  const pos = positions[f.symbol];
  if (f.side === "buy") {
    const cost = f.qty * f.priceUsd + f.commissionUsd;
    if (cost > state.cash + EPS) return { error: "Not enough cash when filling the order." };
    const qty = r4((pos?.qty ?? 0) + f.qty);
    const basis = (pos ? pos.qty * pos.avgCost : 0) + f.qty * f.priceUsd + f.commissionUsd;
    positions[f.symbol] = { qty, avgCost: basis / qty };
    return { state: { cash: state.cash - cost, positions }, realizedPnl: 0 };
  }
  if (!pos || f.qty > pos.qty + EPS) return { error: "Not enough shares when filling the sale." };
  const realizedPnl = (f.priceUsd - pos.avgCost) * f.qty - f.commissionUsd;
  const left = r4(pos.qty - f.qty);
  if (left <= EPS) delete positions[f.symbol];
  else positions[f.symbol] = { qty: left, avgCost: pos.avgCost };
  return { state: { cash: state.cash + f.qty * f.priceUsd - f.commissionUsd, positions }, realizedPnl };
}

/**
 * Fills pending orders in bar-time order. Orders whose bars have not arrived stay pending;
 * orders that can no longer be honoured (no cash, nothing to sell) are rejected with a reason.
 */
export function processOrders(
  start: AccountState,
  pending: PendingOrder[],
  barsBySymbol: Record<string, Bar[]>,
  eurusdAt: (ts: string) => number | null,
  cfg: PaperConfig,
): { state: AccountState; fills: Fill[]; rejected: { id: number; reason: string }[] } {
  const candidates = pending
    .map((o) => ({ o, hit: findFill(o, barsBySymbol[o.symbol] ?? [], cfg) }))
    .filter((c): c is { o: PendingOrder; hit: { bar: Bar; priceLocal: number } } => c.hit !== null)
    .sort((a, b) => Date.parse(a.hit.bar.ts) - Date.parse(b.hit.bar.ts) || Date.parse(a.o.createdAt) - Date.parse(b.o.createdAt) || a.o.id - b.o.id);

  let state = start;
  const fills: Fill[] = [];
  const rejected: { id: number; reason: string }[] = [];
  for (const { o, hit } of candidates) {
    const fx = eurusdAt(hit.bar.ts);
    if (!fx) continue; // no FX for that day yet: try again later
    const priceUsd = toUsd(o.symbol, hit.priceLocal, fx);
    const commissionUsd = cfg.commissionUsd;
    const res = applyFill(state, { symbol: o.symbol, side: o.side, qty: o.qty, priceUsd, commissionUsd });
    if ("error" in res) {
      rejected.push({ id: o.id, reason: res.error });
      continue;
    }
    state = res.state;
    fills.push({ orderId: o.id, symbol: o.symbol, side: o.side, qty: o.qty, barTs: hit.bar.ts, priceLocal: hit.priceLocal, fxUsd: fx, priceUsd, commissionUsd, realizedPnl: res.realizedPnl });
  }
  return { state, fills, rejected };
}

export interface Valuation {
  cash: number;
  positionsValue: number;
  equity: number;
  unrealized: number;
  positions: { symbol: string; qty: number; avgCost: number; last: number | null; value: number; unrealized: number }[];
}

export function valuation(state: AccountState, lastUsd: Record<string, number>): Valuation {
  const positions = Object.entries(state.positions)
    .map(([symbol, p]) => {
      const last = lastUsd[symbol] ?? null;
      const value = p.qty * (last ?? p.avgCost);
      return { symbol, qty: p.qty, avgCost: p.avgCost, last, value, unrealized: value - p.qty * p.avgCost };
    })
    .sort((a, b) => b.value - a.value);
  const positionsValue = positions.reduce((s, p) => s + p.value, 0);
  return { cash: state.cash, positionsValue, equity: state.cash + positionsValue, unrealized: positions.reduce((s, p) => s + p.unrealized, 0), positions };
}

/** Value of a series at `ts` or the last one before it (series sorted by ts). */
export function asOf<T extends { ts: string }>(series: T[], ts: string): T | null {
  const t = Date.parse(ts);
  let lo = 0, hi = series.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (Date.parse(series[mid].ts) <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best >= 0 ? series[best] : null;
}

/** Daily account value vs. holding SPY with the same starting cash, from the account's first day. */
export function equityCurve(
  startingCash: number,
  startTs: string,
  fills: Pick<Fill, "symbol" | "side" | "qty" | "barTs" | "priceUsd" | "commissionUsd">[],
  closes: Record<string, Bar[]>,
  fx: Bar[],
  spy: Bar[],
): { ts: string; equity: number; spy: number }[] {
  const days = spy.filter((b) => Date.parse(b.ts) >= Date.parse(startTs.slice(0, 10)));
  if (!days.length) return [];
  const base = days[0].close;
  const sorted = [...fills].sort((a, b) => Date.parse(a.barTs) - Date.parse(b.barTs));
  let cash = startingCash;
  const qty: Record<string, number> = {};
  let i = 0;
  return days.map((d) => {
    while (i < sorted.length && Date.parse(sorted[i].barTs) <= Date.parse(d.ts)) {
      const f = sorted[i++];
      const sign = f.side === "buy" ? 1 : -1;
      cash -= sign * f.qty * f.priceUsd + f.commissionUsd;
      qty[f.symbol] = (qty[f.symbol] ?? 0) + sign * f.qty;
    }
    const rate = asOf(fx, d.ts)?.close ?? 1;
    const value = Object.entries(qty).reduce((s, [sym, q]) => {
      const c = asOf(closes[sym] ?? [], d.ts)?.close;
      return s + (c == null ? 0 : q * toUsd(sym, c, rate));
    }, 0);
    return { ts: d.ts, equity: r4(cash + value), spy: r4((startingCash * d.close) / base) };
  });
}
