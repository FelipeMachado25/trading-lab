import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/paper/core";
import { accountSummary, activeAccount, placeOrder, processPending, resetAccount } from "@/lib/paper/repo";

// Full broker flow on the Neon *development* branch, inside a transaction that is rolled back.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("broker simulado sobre Neon (rama de desarrollo)", () => {
  it("place -> wait for next bar -> fill -> refuse oversell -> reset", async () => {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
    const c = await pool.connect();
    const cfg = loadConfig({});
    try {
      await c.query("begin");
      await resetAccount(c, cfg);
      const bar = (sym: string, day: string, o: number) =>
        c.query("insert into bars (symbol, interval, ts, open, high, low, close, volume) values ($1,'1d',$2,$3,$3,$3,$3,0) on conflict (symbol, interval, ts) do update set open = excluded.open, close = excluded.close", [sym, `${day}T00:00:00Z`, o]);
      await bar("ZZPAPER", "2020-01-02", 99);
      await bar("EURUSD=X", "2020-01-02", 1.1);

      const placed = await placeOrder(c, { symbol: "ZZPAPER", side: "buy", type: "market", qty: 10 }, cfg);
      expect(placed).toHaveProperty("id");
      expect(await processPending(c, cfg)).toEqual({ filled: 0, rejected: 0 });

      await bar("ZZPAPER", "2020-01-03", 100);
      expect(await processPending(c, cfg)).toEqual({ filled: 1, rejected: 0 });

      const acc = await activeAccount(c, cfg);
      expect(acc.cash).toBeCloseTo(1_000_000 - 10 * 100.05 - 1.1, 6);

      const over = await placeOrder(c, { symbol: "ZZPAPER", side: "sell", type: "market", qty: 11 }, cfg);
      expect(over).toEqual({ error: expect.stringMatching(/No tienes suficientes/) });

      const sum = await accountSummary(c, cfg);
      expect(sum.valuation.positions[0]).toMatchObject({ symbol: "ZZPAPER", qty: 10 });
      expect(sum.orders[0].fill?.priceUsd).toBeCloseTo(100.05, 6);

      // Fase 2 · prueba 7: reset back to the starting cash, no positions
      const fresh = await resetAccount(c, cfg);
      expect(fresh.cash).toBe(1_000_000);
      const after = await accountSummary(c, cfg);
      expect(after.valuation.positions).toEqual([]);
      expect(after.orders).toEqual([]);
    } finally {
      await c.query("rollback");
      c.release();
      await pool.end();
    }
  }, 60_000);
});
