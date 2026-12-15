import type { PoolClient } from "@neondatabase/serverless";
import { journalOverview } from "@/lib/lab/journal";
import { activeAdoptions, latestRun } from "@/lib/lab/repo";

/**
 * Spec section 9, inputs: a short JSON summary of recent prices, indicators, metrics and journal.
 * Read-only: it only runs SELECTs.
 */

export interface DailyBar { day: string; close: number; high: number; low: number }

const r4 = (x: number | null) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10_000) / 10_000);
const r2 = (x: number | null) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

function sma(closes: number[], n: number): number | null {
  if (closes.length < n) return null;
  return closes.slice(-n).reduce((a, b) => a + b, 0) / n;
}

/** Wilder's RSI, same definition as the Python indicators. */
export function rsi(closes: number[], n = 14): number | null {
  if (closes.length <= n) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    gain += Math.max(d, 0);
    loss += Math.max(-d, 0);
  }
  gain /= n;
  loss /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

const change = (closes: number[], back: number) =>
  closes.length > back ? closes.at(-1)! / closes[closes.length - 1 - back] - 1 : null;

/** Bars must be in date order (oldest first). */
export function summarizeBars(symbol: string, bars: DailyBar[]) {
  if (!bars.length) return { symbol, available: false };
  const closes = bars.map((b) => b.close);
  const year = bars.slice(-252);
  const last = closes.at(-1)!;
  const s20 = sma(closes, 20), s50 = sma(closes, 50), s200 = sma(closes, 200);
  const rets = closes.slice(-21).map((c, i, a) => (i ? c / a[i - 1] - 1 : 0)).slice(1);
  const vol = rets.length > 1 ? Math.sqrt(rets.reduce((a, x) => a + x * x, 0) / rets.length) * Math.sqrt(252) : null;
  return {
    symbol, available: true, lastDay: bars.at(-1)!.day, lastClose: r2(last),
    change: { d1: r4(change(closes, 1)), w1: r4(change(closes, 5)), m1: r4(change(closes, 21)), m3: r4(change(closes, 63)), y1: r4(change(closes, 252)) },
    sma20: r2(s20), sma50: r2(s50), sma200: r2(s200),
    priceVsSma200: s200 ? r4(last / s200 - 1) : null,
    rsi14: r2(rsi(closes)),
    high52w: r2(Math.max(...year.map((b) => b.high))), low52w: r2(Math.min(...year.map((b) => b.low))),
    annualizedVol1m: r4(vol),
    last10Closes: closes.slice(-10).map((c) => r2(c)),
  };
}

export async function buildContext(c: PoolClient, symbol: string | null) {
  const out: Record<string, unknown> = { asOf: new Date().toISOString().slice(0, 10), currency: "USD; los valores europeos (.MC, .PA…) cotizan en EUR" };

  if (symbol) {
    const rows = (await c.query(
      "select ts::date::text as day, close, high, low from (select * from bars where symbol = $1 and interval = '1d' order by ts desc limit 300) b order by ts",
      [symbol],
    )).rows;
    out.symbol = summarizeBars(symbol, rows.map((r) => ({ day: r.day, close: Number(r.close), high: Number(r.high), low: Number(r.low) })));
  }

  const run = await latestRun(c);
  if (run) {
    const pct = (x: number | undefined | null) => (x == null ? null : r4(x));
    out.lastTournament = {
      date: run.createdAt.slice(0, 10), universe: run.universe, data: `${run.from} → ${run.to}`,
      spy: { oosTotalReturn: pct(run.benchmark.metrics.outOfSample.totalReturn), walkForwardTotalReturn: pct(run.benchmark.walkForward?.metrics.totalReturn) },
      strategies: run.results.map((s) => ({
        rank: s.rank, name: s.label, score: r2(s.score), penalty: s.penalty || 0,
        cagrFull: pct(s.metrics.full.cagr), sharpe: r2(s.metrics.full.sharpe), maxDrawdown: pct(s.metrics.full.maxDrawdown),
        trades: s.metrics.full.trades, oosTotalReturn: pct(s.metrics.outOfSample.totalReturn),
        walkForwardTotalReturn: pct(s.walkForward?.metrics.totalReturn),
        disqualified: s.disqualified.map((d) => `${d.code} (${r4(d.value)} vs límite ${d.limit})`),
        adoptable: s.adoptable,
      })),
    };
    out.adopted = (await activeAdoptions(c)).map((a) => ({ strategy: a.strategy, params: a.params, since: a.adoptedAt.slice(0, 10) }));
  }

  const j = await journalOverview(c);
  out.journal = {
    lastJob: j.lastJob,
    degradationByStrategy: j.strategies.map((s) => ({ strategy: s.label, runs: s.runs, avgDegradation: r4(s.avgDegradation), penalty: s.penalty })),
  };

  const acc = (await c.query("select id, starting_cash, cash from paper_accounts where active")).rows[0];
  if (acc) {
    const pos = (await c.query(
      `select p.symbol, p.qty, p.avg_cost,
              (select close from bars b where b.symbol = p.symbol and b.interval = '1d' order by ts desc limit 1) as last_close
         from paper_positions p where p.account_id = $1 and p.qty > 0 order by p.symbol`,
      [acc.id],
    )).rows;
    out.paperPortfolio = {
      startingCash: Number(acc.starting_cash), cash: r2(Number(acc.cash)),
      positions: pos.map((p) => ({ symbol: p.symbol, qty: Number(p.qty), avgCostUsd: r2(Number(p.avg_cost)), lastCloseLocal: p.last_close == null ? null : r2(Number(p.last_close)) })),
    };
  }
  return out;
}
