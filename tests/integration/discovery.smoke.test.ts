import { describe, expect, it } from "vitest";
import { discoveryOverview } from "@/lib/agent/discovery";

const url = process.env.DATABASE_URL;

describe.skipIf(!url)("motor de descubrimiento sobre Neon (rama de desarrollo)", () => {
  it("reads runs, lifecycle, counters and curves", async () => {
    const o = await discoveryOverview();
    expect(o.counters).toEqual(expect.objectContaining({ tested: expect.any(Number), accepted: expect.any(Number) }));
    if (o.lastRun) {
      expect(o.lastRun.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(o.agentCurve.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.day))).toBe(true);
    }
    console.log(JSON.stringify({ counters: o.counters, runs: o.runs.length, last: o.lastRun && { ok: o.lastRun.ok, requests: o.lastRun.requests, tested: o.lastRun.summary.tested?.length, note: o.lastRun.note?.slice(0, 160) }, curve: o.agentCurve, spy: o.spyCurve.length, cash: o.startingCash }));
  });
});
