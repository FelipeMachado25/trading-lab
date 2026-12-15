import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_PENALTY, MIN_DAYS_FOR_PENALTY, PENALTY_PER_UNIT, penalty } from "@/lib/lab/journal";

describe("degradación: Node y Python usan las mismas reglas", () => {
  it("constants match tradinglab/journal.py", () => {
    const py = readFileSync(path.resolve(__dirname, "../tradinglab/journal.py"), "utf8");
    const val = (name: string) => Number(py.match(new RegExp(`^${name} = ([\\d.]+)`, "m"))?.[1]);
    expect(val("MIN_DAYS_FOR_PENALTY")).toBe(MIN_DAYS_FOR_PENALTY);
    expect(val("MAX_PENALTY")).toBe(MAX_PENALTY);
    expect(val("PENALTY_PER_UNIT")).toBe(PENALTY_PER_UNIT);
  });
  it("same penalty as the Python test cases", () => {
    expect(penalty(null)).toBe(0);
    expect(penalty(-0.05)).toBe(0);
    expect(penalty(0.05)).toBe(10);
    expect(penalty(0.03)).toBe(6);
    expect(penalty(0.5)).toBe(MAX_PENALTY);
  });
});
