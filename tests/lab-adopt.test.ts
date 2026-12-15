import { describe, expect, it } from "vitest";
import { adoptionBlocker, describeDisqualification } from "@/lib/lab/adopt";
import type { StrategyResult } from "@/lib/lab/types";

const m = { totalReturn: 0.1, cagr: 0.05, sharpe: 1, maxDrawdown: 0.1, winRate: 0.5, profitFactor: 1.5, trades: 30 };
const base: StrategyResult = {
  rank: 1, name: "SmaCross", label: "Cruce de medias", description: "", params: { fast: 20, slow: 50 },
  metrics: { full: m, inSample: m, outOfSample: m }, score: 60, disqualified: [], beatsBenchmarkOos: true, adoptable: true, seconds: 0.1,
};

describe("adoptar en simulación (fase 3)", () => {
  it("allows a qualified strategy that beats SPY out of sample", () => {
    expect(adoptionBlocker(base)).toBeNull();
  });
  it("blocks one that does not beat SPY out of sample", () => {
    expect(adoptionBlocker({ ...base, beatsBenchmarkOos: false })).toMatch(/no supera a SPY/);
  });
  it("blocks a disqualified one and says why, in Spanish", () => {
    const msg = adoptionBlocker({ ...base, disqualified: [{ code: "max_drawdown", value: 0.345, limit: 0.2 }, { code: "few_trades", value: 12, limit: 20 }] });
    expect(msg).toBe("Cruce de medias está descalificada: caída máxima del 34,5 % (límite 20,0 %) y solo 12 operaciones (mínimo 20).");
  });
  it("blocks an unknown strategy", () => {
    expect(adoptionBlocker(undefined)).toMatch(/no está/);
  });
  it("describes each disqualification", () => {
    expect(describeDisqualification({ code: "few_trades", value: 3, limit: 20 })).toBe("solo 3 operaciones (mínimo 20)");
  });
});
