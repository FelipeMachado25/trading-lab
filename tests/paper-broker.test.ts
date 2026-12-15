import { describe, expect, it } from "vitest";
import {
  applyFill, currencyOf, equityCurve, findFill, loadConfig, newAccount, processOrders, validateOrder, valuation,
  type AccountState, type Bar, type PendingOrder, type ValidationContext,
} from "@/lib/paper/core";

// Hand-worked cases use a 10,000 $ account so the arithmetic stays readable.
const cfg = loadConfig({ PAPER_STARTING_CASH: "10000" });
const FX = 1.1; // USD per EUR -> commission 1 EUR = 1.10 USD
const fxAt = () => FX;

const bar = (ts: string, o: number, h: number, l: number, c: number): Bar => ({ ts: `${ts}T00:00:00.000Z`, open: o, high: h, low: l, close: c });
const BARS: Bar[] = [
  bar("2026-11-02", 148, 149, 147, 148.5), // reference bar when the order is placed
  bar("2026-11-03", 150, 152, 149, 151),
  bar("2026-11-04", 147, 148, 144.5, 146),
  bar("2026-11-05", 160, 161, 158, 159),
];
const order = (o: Partial<PendingOrder>): PendingOrder => ({
  id: 1, symbol: "AAPL", side: "buy", type: "market", qty: 10, limitPrice: null,
  createdAt: "2026-11-02T20:00:00Z", refBarTs: "2026-11-02T00:00:00.000Z", ...o,
});
const ctx = (c: Partial<ValidationContext> = {}): ValidationContext => ({
  lastPriceLocal: 150, eurusd: FX, lastUsd: {}, reservedCash: 0, reservedQty: 0, pendingBuyUsdSameSymbol: 0, ...c,
});

describe("fase 2 · prueba 1: cuenta inicial", () => {
  it("starts with 1,000,000 $ by default and nothing else", () => {
    const def = loadConfig({});
    expect(def).toEqual({ startingCash: 1_000_000, commissionEur: 1, slippage: 0.0005, maxPositionPct: 0.2 });
    expect(newAccount(def)).toEqual({ cash: 1_000_000, positions: {} });
  });
  it("is configurable", () => {
    expect(loadConfig({ PAPER_STARTING_CASH: "5000", PAPER_MAX_POSITION_PCT: "0.25" }).startingCash).toBe(5000);
    expect(loadConfig({ PAPER_STARTING_CASH: "abc" }).startingCash).toBe(1_000_000);
  });
});

describe("fase 2 · prueba 2: orden de mercado a la apertura de la siguiente vela", () => {
  it("fills at the next bar's open with slippage and a 1 EUR commission", () => {
    const res = processOrders(newAccount(cfg), [order({})], { AAPL: BARS }, fxAt, cfg);
    expect(res.rejected).toEqual([]);
    const f = res.fills[0];
    expect(f.barTs).toBe("2026-11-03T00:00:00.000Z"); // not the reference bar
    expect(f.priceUsd).toBeCloseTo(150.075, 6); // 150 * 1.0005
    expect(f.commissionUsd).toBeCloseTo(1.1, 6);
    expect(res.state.cash).toBeCloseTo(10_000 - 1500.75 - 1.1, 6); // 8498.15
    expect(res.state.positions.AAPL.qty).toBe(10);
    expect(res.state.positions.AAPL.avgCost).toBeCloseTo(150.185, 6); // (1500.75 + 1.10) / 10
  });

  it("never fills on the reference bar or earlier (no look-ahead)", () => {
    expect(findFill(order({ refBarTs: "2026-11-05T00:00:00.000Z" }), BARS, cfg)).toBeNull();
  });

  it("stays pending until the next bar exists", () => {
    const res = processOrders(newAccount(cfg), [order({})], { AAPL: BARS.slice(0, 1) }, fxAt, cfg);
    expect(res.fills).toEqual([]);
    expect(res.rejected).toEqual([]);
  });

  it("sells at the open minus slippage", () => {
    expect(findFill(order({ side: "sell" }), BARS, cfg)!.priceLocal).toBeCloseTo(149.925, 6);
  });

  it("converts EUR instruments with that day's EURUSD", () => {
    const res = processOrders(newAccount(cfg), [order({ symbol: "SAN.MC", qty: 100 })], { "SAN.MC": [bar("2026-11-02", 9, 9, 9, 9), bar("2026-11-03", 10, 10, 10, 10)] }, fxAt, cfg);
    expect(res.fills[0].priceLocal).toBeCloseTo(10.005, 6);
    expect(res.fills[0].priceUsd).toBeCloseTo(11.0055, 6);
    expect(currencyOf("SAN.MC")).toBe("EUR");
    expect(currencyOf("EURUSD=X")).toBeNull();
  });
});

describe("fase 2 · prueba 3: orden límite solo si el precio la toca", () => {
  it("buy limit waits for low <= limit and never pays more than the limit", () => {
    const hit = findFill(order({ type: "limit", limitPrice: 145 }), BARS, cfg)!;
    expect(hit.bar.ts).toBe("2026-11-04T00:00:00.000Z"); // 11-03 low 149 does not touch
    expect(hit.priceLocal).toBe(145);
  });
  it("buy limit gapping below fills at the better open", () => {
    const gap = [BARS[0], bar("2026-11-03", 143, 144, 142, 143.5)];
    expect(findFill(order({ type: "limit", limitPrice: 145 }), gap, cfg)!.priceLocal).toBe(143);
  });
  it("sell limit waits for high >= limit", () => {
    const hit = findFill(order({ side: "sell", type: "limit", limitPrice: 160.5 }), BARS, cfg)!;
    expect(hit.bar.ts).toBe("2026-11-05T00:00:00.000Z");
    expect(hit.priceLocal).toBe(160.5);
    const gap = [BARS[0], bar("2026-11-03", 162, 163, 161, 162)];
    expect(findFill(order({ side: "sell", type: "limit", limitPrice: 160 }), gap, cfg)!.priceLocal).toBe(162);
  });
  it("a limit never touched stays pending", () => {
    expect(findFill(order({ type: "limit", limitPrice: 100 }), BARS, cfg)).toBeNull();
  });
});

describe("fase 2 · prueba 4: sin efectivo no se compra y no se vende lo que no se tiene", () => {
  const poor: AccountState = { cash: 500, positions: {} };
  it("refuses a buy without enough cash", () => {
    expect(validateOrder(poor, { symbol: "AAPL", side: "buy", type: "market", qty: 10 }, ctx(), cfg)).toMatch(/Efectivo insuficiente/);
  });
  it("counts cash already reserved by pending buys", () => {
    const acc = newAccount(cfg);
    expect(validateOrder(acc, { symbol: "MSFT", side: "buy", type: "market", qty: 10 }, ctx({ reservedCash: 9000 }), cfg)).toMatch(/Efectivo insuficiente/);
  });
  it("refuses selling what you do not hold, or more than you hold", () => {
    expect(validateOrder(newAccount(cfg), { symbol: "AAPL", side: "sell", type: "market", qty: 1 }, ctx(), cfg)).toMatch(/No tienes suficientes/);
    const held: AccountState = { cash: 0, positions: { AAPL: { qty: 5, avgCost: 100 } } };
    expect(validateOrder(held, { symbol: "AAPL", side: "sell", type: "market", qty: 6 }, ctx(), cfg)).toMatch(/disponibles: 5/);
    expect(validateOrder(held, { symbol: "AAPL", side: "sell", type: "market", qty: 3 }, ctx({ reservedQty: 3 }), cfg)).toMatch(/disponibles: 2/);
    expect(validateOrder(held, { symbol: "AAPL", side: "sell", type: "market", qty: 5 }, ctx(), cfg)).toBeNull();
  });
  it("rejects at fill time when a gap leaves no cash", () => {
    const res = processOrders({ cash: 100, positions: {} }, [order({})], { AAPL: BARS }, fxAt, cfg);
    expect(res.fills).toEqual([]);
    expect(res.rejected[0].reason).toMatch(/Efectivo insuficiente/);
  });
  it("validates quantity: positive, at most 4 decimals", () => {
    const acc = newAccount(cfg);
    expect(validateOrder(acc, { symbol: "AAPL", side: "buy", type: "market", qty: 0 }, ctx(), cfg)).toMatch(/mayor que 0/);
    expect(validateOrder(acc, { symbol: "AAPL", side: "buy", type: "market", qty: 0.12345 }, ctx(), cfg)).toMatch(/4 decimales/);
    expect(validateOrder(acc, { symbol: "AAPL", side: "buy", type: "market", qty: 0.1234 }, ctx(), cfg)).toBeNull();
    expect(validateOrder(acc, { symbol: "EURUSD=X", side: "buy", type: "market", qty: 1 }, ctx(), cfg)).toMatch(/no se puede operar/);
    expect(validateOrder(acc, { symbol: "AAPL", side: "buy", type: "market", qty: 1 }, ctx({ lastPriceLocal: null }), cfg)).toMatch(/Sin precio/);
  });
});

describe("fase 2 · prueba 5: límite del 20 % por posición", () => {
  const acc = newAccount(cfg);
  it("allows up to 20 % of equity and refuses beyond", () => {
    // 13 * 150.075 + 1.10 = 1952.08 <= 2000 ; 14 -> 2102.15 > 2000
    expect(validateOrder(acc, { symbol: "AAPL", side: "buy", type: "market", qty: 13 }, ctx(), cfg)).toBeNull();
    expect(validateOrder(acc, { symbol: "AAPL", side: "buy", type: "market", qty: 14 }, ctx(), cfg)).toMatch(/límite del 20 %/);
  });
  it("counts what you already hold and what is pending", () => {
    const held: AccountState = { cash: 8500, positions: { AAPL: { qty: 10, avgCost: 150 } } }; // equity 10000
    expect(validateOrder(held, { symbol: "AAPL", side: "buy", type: "market", qty: 3 }, ctx({ lastUsd: { AAPL: 150 } }), cfg)).toBeNull();
    expect(validateOrder(held, { symbol: "AAPL", side: "buy", type: "market", qty: 4 }, ctx({ lastUsd: { AAPL: 150 } }), cfg)).toMatch(/límite/);
    expect(validateOrder(held, { symbol: "AAPL", side: "buy", type: "market", qty: 3 }, ctx({ lastUsd: { AAPL: 150 }, pendingBuyUsdSameSymbol: 100 }), cfg)).toMatch(/límite/);
  });
  it("sells are never capped", () => {
    const held: AccountState = { cash: 0, positions: { AAPL: { qty: 100, avgCost: 150 } } };
    expect(validateOrder(held, { symbol: "AAPL", side: "sell", type: "market", qty: 100 }, ctx({ lastUsd: { AAPL: 150 } }), cfg)).toBeNull();
  });
});

describe("fase 2 · prueba 6: P&L realizado y no realizado cuadran a mano", () => {
  it("buy 10 @ 150 open, sell 4 @ 160 open, mark at 155", () => {
    const pending = [order({ id: 1 }), order({ id: 2, side: "sell", qty: 4, refBarTs: "2026-11-04T00:00:00.000Z", createdAt: "2026-11-04T20:00:00Z" })];
    const res = processOrders(newAccount(cfg), pending, { AAPL: BARS }, fxAt, cfg);
    expect(res.fills.map((f) => f.orderId)).toEqual([1, 2]);
    // sell price 160 * 0.9995 = 159.92 ; realized = (159.92 - 150.185) * 4 - 1.10 = 37.84
    expect(res.fills[1].priceUsd).toBeCloseTo(159.92, 6);
    expect(res.fills[1].realizedPnl).toBeCloseTo(37.84, 6);
    // cash = 8498.15 + 4 * 159.92 - 1.10 = 9136.73
    expect(res.state.cash).toBeCloseTo(9136.73, 6);
    const v = valuation(res.state, { AAPL: 155 });
    // unrealized = 6 * (155 - 150.185) = 28.89 ; equity = 9136.73 + 930 = 10066.73
    expect(v.unrealized).toBeCloseTo(28.89, 6);
    expect(v.equity).toBeCloseTo(10_066.73, 6);
    expect(v.equity - cfg.startingCash).toBeCloseTo(37.84 + 28.89, 6);
  });

  it("selling everything closes the position", () => {
    let s = applyFill(newAccount(cfg), { symbol: "X", side: "buy", qty: 2, priceUsd: 10, commissionUsd: 1 });
    if ("error" in s) throw new Error(s.error);
    s = applyFill(s.state, { symbol: "X", side: "sell", qty: 2, priceUsd: 12, commissionUsd: 1 });
    if ("error" in s) throw new Error(s.error);
    expect(s.state.positions).toEqual({});
    expect(s.realizedPnl).toBeCloseTo((12 - 10.5) * 2 - 1, 9); // 2
    expect(s.state.cash).toBeCloseTo(10_000 - 21 + 23, 9);
  });

  it("equity curve vs SPY from the account's first day", () => {
    const spy = [bar("2026-11-02", 500, 500, 500, 500), bar("2026-11-03", 505, 505, 505, 505), bar("2026-11-05", 550, 550, 550, 550)];
    const curve = equityCurve(10_000, "2026-11-02T10:00:00Z",
      [{ symbol: "AAPL", side: "buy", qty: 10, barTs: "2026-11-03T00:00:00.000Z", priceUsd: 150, commissionUsd: 1 }],
      { AAPL: BARS }, [bar("2026-11-01", 1.1, 1.1, 1.1, 1.1)], spy);
    expect(curve).toEqual([
      { ts: spy[0].ts, equity: 10_000, spy: 10_000 },
      { ts: spy[1].ts, equity: 10_000 - 1501 + 1510, spy: 10_100 },
      { ts: spy[2].ts, equity: 10_000 - 1501 + 1590, spy: 11_000 },
    ]);
  });
});

describe("fase 2 · prueba 7: reiniciar", () => {
  it("a fresh account is back to 10,000 $ with no positions", () => {
    const res = processOrders(newAccount(cfg), [order({})], { AAPL: BARS }, fxAt, cfg);
    expect(Object.keys(res.state.positions)).toEqual(["AAPL"]);
    expect(newAccount(cfg)).toEqual({ cash: 10_000, positions: {} });
  });
});
