import { Pool, type PoolClient } from "@neondatabase/serverless";
import {
  FX_SYMBOL, asOf, currencyOf, estimateBuyUsd, loadConfig, processOrders, toUsd, validateOrder, valuation,
  type AccountState, type Bar, type OrderRequest, type PaperConfig, type PendingOrder,
} from "./core";

/** Runs `fn` in one transaction on a short-lived pool (serverless-friendly). */
export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
  const c = await pool.connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}

export interface AccountRow { id: number; starting_cash: number; cash: number; created_at: string }

/** Active account, locked for this transaction; created on first use. */
export async function activeAccount(c: PoolClient, cfg: PaperConfig): Promise<AccountRow> {
  const found = await c.query("select id, starting_cash, cash, created_at from paper_accounts where active for update");
  if (found.rows[0]) return norm(found.rows[0]);
  const made = await c.query(
    "insert into paper_accounts (starting_cash, cash) values ($1, $1) returning id, starting_cash, cash, created_at",
    [cfg.startingCash],
  );
  return norm(made.rows[0]);
}

function norm(r: Record<string, unknown>): AccountRow {
  return { id: Number(r.id), starting_cash: Number(r.starting_cash), cash: Number(r.cash), created_at: new Date(String(r.created_at)).toISOString() };
}

const iso = (v: unknown) => new Date(String(v)).toISOString();

async function loadState(c: PoolClient, acc: AccountRow): Promise<AccountState> {
  const rows = (await c.query("select symbol, qty, avg_cost from paper_positions where account_id = $1", [acc.id])).rows;
  return { cash: acc.cash, positions: Object.fromEntries(rows.map((r) => [r.symbol, { qty: Number(r.qty), avgCost: Number(r.avg_cost) }])) };
}

async function pendingOrders(c: PoolClient, accountId: number): Promise<PendingOrder[]> {
  const rows = (await c.query(
    "select id, symbol, side, type, qty, limit_price, created_at, ref_bar_ts from paper_orders where account_id = $1 and status = 'pending' order by created_at, id",
    [accountId],
  )).rows;
  return rows.map((r) => ({
    id: Number(r.id), symbol: r.symbol, side: r.side, type: r.type, qty: Number(r.qty),
    limitPrice: r.limit_price == null ? null : Number(r.limit_price),
    createdAt: iso(r.created_at), refBarTs: r.ref_bar_ts ? iso(r.ref_bar_ts) : null,
  }));
}

async function dailyBars(c: PoolClient, symbols: string[], since?: string): Promise<Record<string, Bar[]>> {
  if (!symbols.length) return {};
  const rows = (await c.query(
    "select symbol, ts, open, high, low, close from bars where interval = '1d' and symbol = any($1) and ($2::timestamptz is null or ts > $2) order by symbol, ts",
    [symbols, since ?? null],
  )).rows;
  const out: Record<string, Bar[]> = {};
  for (const r of rows) (out[r.symbol] ??= []).push({ ts: iso(r.ts), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close) });
  return out;
}

async function latestBars(c: PoolClient, symbols: string[]): Promise<Record<string, Bar>> {
  if (!symbols.length) return {};
  const rows = (await c.query(
    "select distinct on (symbol) symbol, ts, open, high, low, close from bars where interval = '1d' and symbol = any($1) order by symbol, ts desc",
    [symbols],
  )).rows;
  return Object.fromEntries(rows.map((r) => [r.symbol, { ts: iso(r.ts), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close) }]));
}

function lastUsdMap(latest: Record<string, Bar>, eurusd: number | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [s, b] of Object.entries(latest)) if (s !== FX_SYMBOL && eurusd) out[s] = toUsd(s, b.close, eurusd);
  return out;
}

/** Fills whatever pending orders now have bars. Returns how many filled / were rejected. */
export async function processPending(c: PoolClient, cfg = loadConfig()) {
  const acc = await activeAccount(c, cfg);
  const pending = await pendingOrders(c, acc.id);
  if (!pending.length) return { filled: 0, rejected: 0 };
  const oldestRef = pending.map((o) => o.refBarTs).filter(Boolean).sort()[0] ?? undefined;
  const bars = await dailyBars(c, [...new Set(pending.map((o) => o.symbol))], oldestRef);
  const fx = (await dailyBars(c, [FX_SYMBOL]))[FX_SYMBOL] ?? [];
  const res = processOrders(await loadState(c, acc), pending, bars, (ts) => asOf(fx, ts)?.close ?? null, cfg);

  for (const f of res.fills) {
    await c.query(
      `insert into paper_fills (order_id, account_id, symbol, side, qty, bar_ts, price_local, fx_usd, price_usd, commission_usd, realized_pnl)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [f.orderId, acc.id, f.symbol, f.side, f.qty, f.barTs, f.priceLocal, f.fxUsd, f.priceUsd, f.commissionUsd, f.realizedPnl],
    );
    await c.query("update paper_orders set status = 'filled', closed_at = now() where id = $1", [f.orderId]);
  }
  for (const r of res.rejected) {
    await c.query("update paper_orders set status = 'rejected', reason = $2, closed_at = now() where id = $1", [r.id, r.reason]);
  }
  if (res.fills.length) {
    await c.query("update paper_accounts set cash = $2 where id = $1", [acc.id, res.state.cash]);
    await c.query("delete from paper_positions where account_id = $1", [acc.id]);
    for (const [symbol, p] of Object.entries(res.state.positions)) {
      await c.query("insert into paper_positions (account_id, symbol, qty, avg_cost) values ($1,$2,$3,$4)", [acc.id, symbol, p.qty, p.avgCost]);
    }
  }
  return { filled: res.fills.length, rejected: res.rejected.length };
}

/** Validates and stores an order. Returns the order id, or an error message for the user. */
export async function placeOrder(c: PoolClient, req: OrderRequest, cfg = loadConfig()): Promise<{ id: number } | { error: string }> {
  const acc = await activeAccount(c, cfg);
  const state = await loadState(c, acc);
  const pending = await pendingOrders(c, acc.id);
  const latest = await latestBars(c, [...new Set([req.symbol, FX_SYMBOL, ...Object.keys(state.positions)])]);
  const eurusd = latest[FX_SYMBOL]?.close ?? null;
  const lastUsd = lastUsdMap(latest, eurusd);

  const ctxFor = (sym: string) => ({ lastPriceLocal: latest[sym]?.close ?? null, eurusd, lastUsd, reservedCash: 0, reservedQty: 0, pendingBuyUsdSameSymbol: 0 });
  let reservedCash = 0, pendingBuyUsdSameSymbol = 0, reservedQty = 0;
  for (const o of pending) {
    if (o.side === "buy") {
      const est = estimateBuyUsd(o, ctxFor(o.symbol), cfg);
      reservedCash += est;
      if (o.symbol === req.symbol) pendingBuyUsdSameSymbol += est;
    } else if (o.symbol === req.symbol) reservedQty += o.qty;
  }
  const err = validateOrder(state, req, { ...ctxFor(req.symbol), reservedCash, reservedQty, pendingBuyUsdSameSymbol }, cfg);
  if (err) return { error: err };

  const ins = await c.query(
    "insert into paper_orders (account_id, symbol, side, type, qty, limit_price, ref_bar_ts) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [acc.id, req.symbol, req.side, req.type, req.qty, req.type === "limit" ? req.limitPrice : null, latest[req.symbol]?.ts ?? null],
  );
  return { id: Number(ins.rows[0].id) };
}

export async function cancelOrder(c: PoolClient, id: number, cfg = loadConfig()) {
  const acc = await activeAccount(c, cfg);
  const r = await c.query(
    "update paper_orders set status = 'cancelled', reason = 'Cancelada por ti', closed_at = now() where id = $1 and account_id = $2 and status = 'pending'",
    [id, acc.id],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Retires the active account (history is kept) and opens a fresh one with the starting cash. */
export async function resetAccount(c: PoolClient, cfg = loadConfig()) {
  const acc = await activeAccount(c, cfg);
  await c.query("update paper_orders set status = 'cancelled', reason = 'Cuenta reiniciada', closed_at = now() where account_id = $1 and status = 'pending'", [acc.id]);
  await c.query("update paper_accounts set active = false where id = $1", [acc.id]);
  return activeAccount(c, cfg);
}

/** Everything the Cartera tab shows. */
export async function accountSummary(c: PoolClient, cfg = loadConfig()) {
  const acc = await activeAccount(c, cfg);
  const state = await loadState(c, acc);
  const orders = (await c.query(
    `select o.id, o.symbol, o.side, o.type, o.qty, o.limit_price, o.status, o.reason, o.created_at, o.closed_at,
            f.bar_ts, f.price_local, f.price_usd, f.commission_usd, f.realized_pnl
       from paper_orders o left join paper_fills f on f.order_id = o.id
      where o.account_id = $1 order by o.created_at desc, o.id desc limit 200`,
    [acc.id],
  )).rows.map((r) => ({
    id: Number(r.id), symbol: r.symbol, side: r.side, type: r.type, qty: Number(r.qty),
    limitPrice: r.limit_price == null ? null : Number(r.limit_price), status: r.status, reason: r.reason,
    createdAt: iso(r.created_at), closedAt: r.closed_at ? iso(r.closed_at) : null,
    fill: r.bar_ts ? { barTs: iso(r.bar_ts), priceLocal: Number(r.price_local), priceUsd: Number(r.price_usd), commissionUsd: Number(r.commission_usd), realizedPnl: Number(r.realized_pnl) } : null,
  }));
  const symbols = [...new Set([...Object.keys(state.positions), ...orders.filter((o) => o.status === "pending").map((o) => o.symbol)])];
  const latest = await latestBars(c, [...symbols, FX_SYMBOL]);
  const eurusd = latest[FX_SYMBOL]?.close ?? null;
  const val = valuation(state, lastUsdMap(latest, eurusd));
  const realized = orders.reduce((s, o) => s + (o.fill?.realizedPnl ?? 0), 0);
  return {
    account: { id: acc.id, startingCash: acc.starting_cash, createdAt: acc.created_at },
    config: cfg,
    valuation: val,
    realized,
    eurusd,
    orders,
    watchSymbols: [...symbols, FX_SYMBOL, "SPY"],
    currencies: Object.fromEntries(symbols.map((s) => [s, currencyOf(s)])),
  };
}

export async function accountCurve(c: PoolClient, cfg = loadConfig()) {
  const { equityCurve } = await import("./core");
  const acc = await activeAccount(c, cfg);
  const fills = (await c.query("select symbol, side, qty, bar_ts, price_usd, commission_usd from paper_fills where account_id = $1", [acc.id])).rows.map((r) => ({
    symbol: r.symbol, side: r.side, qty: Number(r.qty), barTs: iso(r.bar_ts), priceUsd: Number(r.price_usd), commissionUsd: Number(r.commission_usd),
  }));
  const since = new Date(Date.parse(acc.created_at) - 10 * 86_400_000).toISOString();
  const syms = [...new Set(fills.map((f) => f.symbol))];
  const bars = await dailyBars(c, [...syms, FX_SYMBOL, "SPY"], since);
  return equityCurve(acc.starting_cash, acc.created_at, fills, bars, bars[FX_SYMBOL] ?? [], bars.SPY ?? []);
}

/** Fills of one symbol, for chart markers. */
export async function symbolFills(c: PoolClient, symbol: string, cfg = loadConfig()) {
  const acc = await activeAccount(c, cfg);
  return (await c.query("select side, qty, bar_ts, price_local from paper_fills where account_id = $1 and symbol = $2 order by bar_ts", [acc.id, symbol])).rows.map((r) => ({
    side: r.side as "buy" | "sell", qty: Number(r.qty), t: iso(r.bar_ts).slice(0, 10), price: Number(r.price_local),
  }));
}
