import { NextResponse } from "next/server";
import { signPyToken } from "@/lib/auth/pyToken";
import { allowedLogins } from "@/lib/auth/mode";
import { cronGate } from "@/lib/jobs/cron";
import { accountSummary, processPending, withTx } from "@/lib/paper/repo";
import { dispatchDiscovery, githubConfig } from "@/lib/jobs/discoveryDispatch";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily job (Vercel cron, after the US close). In order: new daily bars and the journal (Python),
 * then pending simulated orders, then it starts the discovery engine on GitHub Actions (one workflow_dispatch:
 * the engine itself never runs here). It never runs the tournament nor calls the agent.
 * Running it twice the same day is harmless: bars and journal are upserts and filled orders stay filled.
 */
export async function GET(req: Request) {
  const gate = cronGate(req.headers.get("authorization"), { CRON_SECRET: process.env.CRON_SECRET, TRADING_DAILY_JOB: process.env.TRADING_DAILY_JOB });
  if (gate) return NextResponse.json(gate.body, { status: gate.status });

  const day = new Date().toISOString().slice(0, 10);
  const jobId = await withTx(async (c) => Number((await c.query("insert into job_runs (job, day) values ('daily', $1) returning id", [day])).rows[0].id));
  try {
    const symbols = await withTx(async (c) => {
      const wl = (await c.query("select symbol from watchlist")).rows.map((r) => r.symbol as string);
      const runs = (await c.query("select distinct unnest(universe) as s from runs where created_at > now() - interval '365 days'")).rows.map((r) => r.s as string);
      const acct = (await accountSummary(c)).watchSymbols;
      return [...new Set(["SPY", "EURUSD=X", ...wl, ...runs, ...acct])];
    });

    const secret = process.env.PY_TOKEN_SECRET;
    // Any allowed login works as the token's subject; in local mode it is "local".
    const login = allowedLogins()?.split(",")[0]?.trim();
    if (!secret || !login) throw new Error("PY_TOKEN_SECRET / ALLOWED_GITHUB_LOGIN missing");
    const token = signPyToken({ sub: login, exp: Math.floor(Date.now() / 1000) + 600 }, secret);
    // Always through the production domain: per-deployment URLs sit behind Vercel's deployment protection.
    const origin = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : new URL(req.url).origin;
    const r = await fetch(new URL("/api/py/jobs/daily", origin), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ symbols }),
      signal: AbortSignal.timeout(240_000),
    });
    if (!r.ok) throw new Error(`python job ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = await r.json();

    const orders = await withTx((c) => processPending(c));
    // Right after the bars are stored: GitHub's own schedule can start hours late. A failure here never fails the job.
    const gh = githubConfig();
    const discovery = process.env.DISCOVERY_DISPATCH === "off"
      ? { skipped: "DISCOVERY_DISPATCH=off" }
      : !gh.token || !gh.repo
        ? { skipped: "GitHub Actions not configured (run it at home with: npm run discovery)" }
        : await dispatchDiscovery(gh, fetch, "daily").catch((e) => ({ error: String(e), status: 0 }));
    const summary = { day, data, orders, discovery };
    await withTx((c) => c.query("update job_runs set finished_at = now(), ok = true, summary = $2::jsonb where id = $1", [jobId, JSON.stringify(summary)]));
    return NextResponse.json(summary);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await withTx((c) => c.query("update job_runs set finished_at = now(), ok = false, summary = $2::jsonb where id = $1", [jobId, JSON.stringify({ error: msg })])).catch(() => null);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
