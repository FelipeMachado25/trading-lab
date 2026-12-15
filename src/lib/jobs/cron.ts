import { timingSafeEqual } from "node:crypto";

export type CronGate = { status: 401 | 500; body: { error: string } } | { status: 200; body: { skipped: true; reason: string } } | null;

/**
 * Spec section 7: the daily job only runs with the right CRON_SECRET (Vercel sends it as a Bearer token)
 * and does nothing when TRADING_DAILY_JOB=off. Returns the response to send, or null to go ahead.
 */
export function cronGate(authorization: string | null, env: { CRON_SECRET?: string; TRADING_DAILY_JOB?: string }): CronGate {
  const secret = env.CRON_SECRET;
  if (!secret) return { status: 500, body: { error: "CRON_SECRET is not set" } };
  const given = Buffer.from(authorization ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { status: 401, body: { error: "unauthorized" } };
  if ((env.TRADING_DAILY_JOB ?? "on").trim().toLowerCase() === "off") return { status: 200, body: { skipped: true, reason: "TRADING_DAILY_JOB=off" } };
  return null;
}
