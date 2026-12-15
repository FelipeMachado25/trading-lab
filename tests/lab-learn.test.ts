import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GLOSSARY, STRATEGY_GUIDES, explainVerdict } from "@/lib/lab/learn";
import type { Segments, StrategyResult } from "@/lib/lab/types";

const m = (cagr: number, total: number) => ({ totalReturn: total, cagr, sharpe: 1, maxDrawdown: 0.1, winRate: 0.5, profitFactor: 1.5, trades: 30 });
const seg = (isCagr: number, oosCagr: number, oosTotal: number): Segments => ({ full: m(0.1, 0.5), inSample: m(isCagr, 0.4), outOfSample: m(oosCagr, oosTotal) });
const bench = seg(0.1, 0.1, 0.228);
const base: StrategyResult = {
  rank: 1, name: "BollingerReversion", label: "Bollinger", description: "", params: {}, metrics: seg(0.07, 0.06, 0.088),
  score: 66, disqualified: [], beatsBenchmarkOos: false, adoptable: false, seconds: 0.1,
};

describe("explicaciones del laboratorio", () => {
  it("every Python strategy has a guide, and every guide a Python strategy", () => {
    const py = readFileSync(path.resolve(__dirname, "../strategies/builtin.py"), "utf8");
    const names = [...py.matchAll(/^\s+name = "(\w+)"/gm)].map((x) => x[1]);
    expect(names).toHaveLength(7);
    expect(Object.keys(STRATEGY_GUIDES).sort()).toEqual([...names].sort());
    for (const g of Object.values(STRATEGY_GUIDES)) for (const v of Object.values(g)) expect(v.length).toBeGreaterThan(40);
  });

  it("explains not beating SPY with the real numbers", () => {
    expect(explainVerdict(base, bench)).toEqual([
      "Con datos nuevos (fuera de muestra) ganó un 8,8 %, mientras que SPY sin hacer nada ganó un 22,8 %. Si no gana a simplemente comprar SPY, no compensa.",
    ]);
  });

  it("explains a drawdown disqualification in dollars, and that beating SPY is not enough", () => {
    const r = { ...base, beatsBenchmarkOos: true, metrics: seg(0.5, 0.45, 0.39), disqualified: [{ code: "max_drawdown" as const, value: 0.371, limit: 0.2 }] };
    const lines = explainVerdict(r, bench);
    expect(lines[0]).toContain("perder un 37,1 %");
    expect(lines[0]).toContain("62.900 $");
    expect(lines[1]).toContain("sí ganó a SPY (39,0 % frente a 22,8 %)");
  });

  it("explains too few trades", () => {
    const r = { ...base, disqualified: [{ code: "few_trades" as const, value: 5, limit: 20 }] };
    expect(explainVerdict(r, bench)[0]).toMatch(/^Solo hizo 5 operaciones/);
  });

  it("flags a big in-sample vs out-of-sample gap", () => {
    const r = { ...base, metrics: seg(0.3, 0.05, 0.088) };
    expect(explainVerdict(r, bench).at(-1)).toContain("30,0 % frente a 5,0 %");
  });

  it("says when it can be adopted", () => {
    const r = { ...base, beatsBenchmarkOos: true, adoptable: true, metrics: seg(0.12, 0.11, 0.3) };
    expect(explainVerdict(r, bench)[0]).toMatch(/^Pasa los filtros/);
  });

  it("uses the walk-forward test windows once they exist", () => {
    const wf = { windows: [], metrics: m(0.04, 0.15), currentParams: {}, testDays: 600 };
    const lines = explainVerdict({ ...base, walkForward: wf, beatsBenchmarkWf: false }, bench, { totalReturn: 0.62 });
    expect(lines[0]).toBe("En las ventanas de prueba del walk-forward (datos que no usó para elegir sus parámetros) ganó un 15,0 %, mientras que SPY sin hacer nada ganó un 62,0 %. Si no gana a simplemente comprar SPY, no compensa.");
  });

  it("explains a degradation penalty", () => {
    const lines = explainVerdict({ ...base, penalty: 6, degradation: { runs: 2, avgDegradation: 0.03, penalty: 6 } }, bench);
    expect(lines.at(-1)).toBe("Pierde 6 puntos porque en torneos anteriores rindió de media un 3,0 % peor de lo que prometía (degradación).");
  });

  it("glossary covers every ranking column", () => {
    for (const k of ["score", "cagr", "sharpe", "maxDrawdown", "winRate", "profitFactor", "trades", "outOfSample", "walkForward", "degradation", "benchmark"]) {
      expect(GLOSSARY[k]?.long.length).toBeGreaterThan(60);
    }
  });
});
