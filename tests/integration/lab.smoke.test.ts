import { describe, expect, it } from "vitest";
import { activeAdoptions, adopt, latestRun, retire, runStrategy } from "@/lib/lab/repo";

// Laboratory storage on the Neon *development* branch, inside a transaction that is rolled back.
const url = process.env.DATABASE_URL;

const m = (r: number) => ({ totalReturn: r, cagr: r / 2, sharpe: 1, maxDrawdown: 0.1, winRate: 0.5, profitFactor: 1.4, trades: 25 });
const result = (name: string, beats: boolean) => ({
  rank: 1, name, label: name, description: "", params: { a: 1 }, metrics: { full: m(0.3), inSample: m(0.2), outOfSample: m(beats ? 0.2 : 0.01) },
  score: 55, disqualified: [], beatsBenchmarkOos: beats, adoptable: beats, seconds: 0.1,
  equity: [["2024-01-02", 1_000_000], ["2024-01-03", 1_001_000]], trades: [],
});

describe.skipIf(!url)("laboratorio sobre Neon (rama de desarrollo)", () => {
  it("stores a run, serves it light, adopts only what qualifies, retires", async () => {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
    const c = await pool.connect();
    try {
      await c.query("begin");
      const payload = {
        universe: ["SPY", "QQQ"], skipped: [], from: "2021-01-04", to: "2026-11-24", splitDate: "2025-04-01",
        costs: { capital: 1_000_000, slippage: 0.0005, commission: 1.1 },
        benchmark: { name: "SPY", label: "SPY", metrics: { full: m(0.5), inSample: m(0.3), outOfSample: m(0.1) }, equity: [["2024-01-02", 1_000_000]] },
        results: [result("ZZGood", true), result("ZZBad", false)], seconds: 0.2,
      };
      const ins = await c.query("insert into runs (universe, data_from, data_to, seconds, payload) values ($1,$2,$3,$4,$5::jsonb) returning id",
        [payload.universe, payload.from, payload.to, payload.seconds, JSON.stringify(payload)]);
      const id = Number(ins.rows[0].id);

      const run = await latestRun(c);
      expect(run?.id).toBe(id);
      expect(run?.results.map((r) => r.name)).toEqual(["ZZGood", "ZZBad"]);
      expect(run?.results[0]).not.toHaveProperty("equity");
      expect(run?.benchmark).not.toHaveProperty("equity");

      const detail = await runStrategy(c, id, "ZZGood");
      expect(detail?.result.equity).toHaveLength(2);
      expect(detail?.spy).toHaveLength(1);

      expect(await adopt(c, id, "ZZBad")).toHaveProperty("error");
      const ok = await adopt(c, id, "ZZGood");
      expect(ok).toHaveProperty("id");
      await adopt(c, id, "ZZGood"); // re-adopting replaces, never duplicates
      const active = (await activeAdoptions(c)).filter((a) => a.strategy === "ZZGood");
      expect(active).toHaveLength(1);
      expect(await retire(c, active[0].id)).toBe(true);
      expect((await activeAdoptions(c)).some((a) => a.strategy === "ZZGood")).toBe(false);
    } finally {
      await c.query("rollback");
      c.release();
      await pool.end();
    }
  });
});
