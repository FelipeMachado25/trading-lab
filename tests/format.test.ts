import { describe, expect, it } from "vitest";
import { formatAge, staleNotice, type DataMeta } from "@/lib/trading/format";
import { normalizeSymbol } from "@/lib/trading/symbols";

const now = new Date("2026-11-20T22:00:00Z");

describe("formatAge", () => {
  it("speaks in minutes, hours and days", () => {
    expect(formatAge("2026-11-20T21:59:50Z", now)).toBe("hace un momento");
    expect(formatAge("2026-11-20T21:55:00Z", now)).toBe("hace 5 min");
    expect(formatAge("2026-11-20T19:00:00Z", now)).toBe("hace 3 h");
    expect(formatAge("2026-11-17T22:00:00Z", now)).toBe("hace 3 días");
    expect(formatAge(null, now)).toBeNull();
  });
});

describe("staleNotice (fase 1 · prueba 3, lado interfaz)", () => {
  const base: DataMeta = { source: "cache", stale: false, last_bar: "2026-11-20T00:00:00+00:00", checked_at: "2026-11-20T21:58:00Z" };

  it("says nothing when data is fresh", () => {
    expect(staleNotice(base, now)).toBeNull();
  });

  it("shows the cache's age when the provider is unreachable", () => {
    const msg = staleNotice({ ...base, source: "cache-stale", stale: true, last_bar: "2026-10-15T00:00:00+00:00", checked_at: "2026-10-15T22:00:00Z" }, now);
    expect(msg).toContain("Sin conexión");
    expect(msg).toContain("15 oct");
    expect(msg).toContain("hace 36 días");
  });

  it("handles an empty cache while offline", () => {
    expect(staleNotice({ ...base, stale: true, source: "cache-stale", last_bar: null, checked_at: null }, now)).toMatch(/sin datos/);
  });
});

describe("normalizeSymbol", () => {
  it("accepts tickers and rejects junk", () => {
    expect(normalizeSymbol(" san.mc ")).toBe("SAN.MC");
    expect(normalizeSymbol("^GSPC")).toBeNull();
    expect(normalizeSymbol("SPY;drop")).toBeNull();
    expect(normalizeSymbol(42)).toBeNull();
  });
});
