import { describe, expect, it } from "vitest";
import { journalOverview, journalSeries } from "@/lib/lab/journal";

// Journal queries on the Neon *development* branch, inside a transaction that is rolled back.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("diario sobre Neon (rama de desarrollo)", () => {
  it("summarises degradation per strategy and serves the day-by-day series", async () => {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10_000 });
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("delete from journal");
      const payload = { results: [{ name: "ZZA", label: "Estrategia A" }, { name: "ZZB", label: "Estrategia B" }] };
      const id = Number((await c.query("insert into runs (universe, data_from, data_to, seconds, payload) values ('{SPY}', '2026-01-02', '2026-11-10', 1, $1::jsonb) returning id", [JSON.stringify(payload)])).rows[0].id);
      const row = (s: string, day: string, days: number, real: number, prom: number) =>
        c.query("insert into journal (run_id, strategy, day, days, real_return, promised_return, degradation) values ($1,$2,$3,$4,$5,$6,$7)", [id, s, day, days, real, prom, prom - real]);
      for (let d = 1; d <= 6; d++) await row("ZZA", `2026-11-${String(10 + d).padStart(2, "0")}`, d, 0.001 * d, 0.004 * d);
      await row("ZZB", "2026-11-11", 1, 0.02, 0.001); // only 1 day: shown, but not counted for the penalty

      const o = await journalOverview(c);
      const run = o.runs.find((r) => r.id === id)!;
      expect(run.entries.map((e) => [e.strategy, e.days])).toEqual([["ZZB", 1], ["ZZA", 6]]);
      expect(run.entries.find((e) => e.strategy === "ZZA")!.degradation).toBeCloseTo(0.018, 9);
      const a = o.strategies.find((s) => s.strategy === "ZZA")!;
      expect(a).toMatchObject({ label: "Estrategia A", runs: 1, penalty: 3.6 });
      expect(o.strategies.some((s) => s.strategy === "ZZB")).toBe(false);

      const series = await journalSeries(c, id, "ZZA");
      expect(series.map((p) => p.days)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(series[0]).toMatchObject({ day: "2026-11-11", real: 0.001, promised: 0.004 });
    } finally {
      await c.query("rollback");
      c.release();
      await pool.end();
    }
  });
});
