import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OPERATORS, buildProposalMessages, maxProposals, parseProposals, thresholds } from "@/lib/agent/proposals";
import { parseParams } from "@/components/trading/ProposalsPanel";

const py = readFileSync(path.resolve(__dirname, "../tradinglab/formula.py"), "utf8");
const pyFunctions = [...py.matchAll(/^\s+"(\w+)": Op\(/gm)].map((m) => m[1]);

describe("fase 6 · propuestas del agente (parte de Node)", () => {
  it("the prompt lists exactly the operators the Python compiler accepts", () => {
    expect(pyFunctions).toHaveLength(19);
    expect(OPERATORS.map(([sig]) => sig.split("(")[0]).sort()).toEqual([...pyFunctions].sort());
    const sys = buildProposalMessages(3, {}, [])[0].content;
    for (const f of pyFunctions) expect(sys).toContain(`${f}(`);
    expect(sys).toContain("Answer ONLY with JSON");
    expect(sys).toContain("propose 3 NEW daily trading strategies");
  });

  it("prueba 3: never returns more proposals than the maximum, even if the model sends more", () => {
    const seven = { proposals: Array.from({ length: 7 }, (_, i) => ({ name: `p${i}`, entry: "close > 0" })) };
    expect(parseProposals(JSON.stringify(seven), 5)).toHaveLength(5);
    expect(parseProposals(JSON.stringify(seven), 2).map((p) => p.name)).toEqual(["p0", "p1"]);
    expect(maxProposals({})).toBe(5);
    expect(maxProposals({ AGENT_MAX_PROPOSALS: "3" })).toBe(3);
    expect(maxProposals({ AGENT_MAX_PROPOSALS: "500" })).toBe(20);
    expect(maxProposals({ AGENT_MAX_PROPOSALS: "x" })).toBe(5);
  });

  it("reads JSON wrapped in reasoning, fences or prose, and fails clearly otherwise", () => {
    const text = '<think>pienso</think>\nAquí van:\n```json\n{"proposals": [{"name": "a", "entry": "close > 1"}, 3, null]}\n```\nSuerte.';
    expect(parseProposals(text, 5)).toEqual([{ name: "a", entry: "close > 1" }]);
    expect(parseProposals('[{"name": "b"}]', 5)).toEqual([{ name: "b" }]);
    expect(() => parseProposals("no tengo ideas", 5)).toThrow("valid JSON");
    expect(() => parseProposals('{"proposals": []}', 5)).toThrow("returned no proposals");
  });

  it("past verdicts are fed back so the agent learns from the reasons", () => {
    const user = buildProposalMessages(2, { lastTournament: { x: 1 } }, [{ label: "Mala", entry: "close < 1", status: "rejected", reasons: ["No gana a SPY."] }])[1].content;
    expect(user).toContain("- Mala [rejected] entry: close < 1 · reason: No gana a SPY.");
    expect(user).toContain('"lastTournament"');
  });

  it("thresholds come from the same env vars as Python", () => {
    expect(thresholds({})).toEqual({ minScore: 50, minWfSharpe: 0.5 });
    expect(thresholds({ PROPOSAL_MIN_SCORE: "60", PROPOSAL_MIN_WF_SHARPE: "0.8" })).toEqual({ minScore: 60, minWfSharpe: 0.8 });
    expect(readFileSync(path.resolve(__dirname, "../tradinglab/proposals.py"), "utf8")).toContain('"PROPOSAL_MIN_SCORE", 50.0');
  });

  it("manual parameters parse from name=value text", () => {
    expect(parseParams("fast=20, slow=100")).toEqual({ fast: 20, slow: 100 });
    expect(parseParams("k=1,5")).toEqual(expect.stringContaining("I don't understand"));
    expect(parseParams("k=1.5; n=10")).toEqual({ k: 1.5, n: 10 });
    expect(parseParams("")).toEqual({});
    expect(parseParams("Fast=2")).toEqual(expect.stringContaining("I don't understand"));
  });
});
