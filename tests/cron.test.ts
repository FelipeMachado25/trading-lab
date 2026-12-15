import { describe, expect, it } from "vitest";
import { cronGate } from "@/lib/jobs/cron";

// Fase 4 · prueba 4: el job diario rechaza llamadas sin CRON_SECRET y no hace nada con TRADING_DAILY_JOB=off.
describe("job diario: CRON_SECRET y TRADING_DAILY_JOB", () => {
  const env = { CRON_SECRET: "s3cret-value" };

  it("rejects calls without the secret", () => {
    expect(cronGate(null, env)?.status).toBe(401);
    expect(cronGate("", env)?.status).toBe(401);
  });
  it("rejects a wrong or almost-right secret", () => {
    expect(cronGate("Bearer nope", env)?.status).toBe(401);
    expect(cronGate("Bearer s3cret-valu", env)?.status).toBe(401);
    expect(cronGate("s3cret-value", env)?.status).toBe(401);
  });
  it("fails closed when the secret is not configured", () => {
    expect(cronGate("Bearer anything", {})?.status).toBe(500);
    expect(cronGate("Bearer ", { CRON_SECRET: "" })?.status).toBe(500);
  });
  it("does nothing when switched off, even with the right secret", () => {
    for (const off of ["off", "OFF", " off "]) {
      expect(cronGate("Bearer s3cret-value", { ...env, TRADING_DAILY_JOB: off })).toEqual({ status: 200, body: { skipped: true, reason: "TRADING_DAILY_JOB=off" } });
    }
  });
  it("goes ahead with the right secret", () => {
    expect(cronGate("Bearer s3cret-value", env)).toBeNull();
    expect(cronGate("Bearer s3cret-value", { ...env, TRADING_DAILY_JOB: "on" })).toBeNull();
  });
  it("checks the secret before the off switch (no information without the secret)", () => {
    expect(cronGate(null, { ...env, TRADING_DAILY_JOB: "off" })?.status).toBe(401);
  });
});
