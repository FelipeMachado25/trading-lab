import type { PoolClient } from "@neondatabase/serverless";

// Mirror of tradinglab/journal.py (tests/lab-journal.test.ts keeps them in sync).
export const MIN_DAYS_FOR_PENALTY = 5;
export const MAX_PENALTY = 20;
export const PENALTY_PER_UNIT = 200;

export function penalty(avgDegradation: number | null | undefined): number {
  if (avgDegradation == null || avgDegradation <= 0) return 0;
  return Math.round(Math.min(MAX_PENALTY, avgDegradation * PENALTY_PER_UNIT) * 10) / 10;
}

export interface JournalPoint { day: string; days: number; real: number; promised: number; degradation: number }
export interface JournalEntry extends JournalPoint { strategy: string; label: string; adopted: boolean }
export interface JournalRun { id: number; createdAt: string; to: string; entries: JournalEntry[] }
export interface StrategyDegradation { strategy: string; label: string; runs: number; avgDegradation: number; penalty: number; trend: number[] }
export interface JournalOverview {
  strategies: StrategyDegradation[];
  runs: JournalRun[];
  lastJob: { day: string; ok: boolean | null; finishedAt: string | null; summary: unknown } | null;
}

// Dates are selected as text (::text): the driver would otherwise turn them into local-midnight Dates.
const day = (d: unknown) => String(d).slice(0, 10);

export async function journalOverview(c: PoolClient): Promise<JournalOverview> {
  const latest = (await c.query(
    `select distinct on (j.run_id, j.strategy) j.run_id, j.strategy, j.day::text as day, j.days, j.real_return, j.promised_return, j.degradation,
            r.created_at, r.data_to::text as data_to,
            (select x->>'label' from jsonb_array_elements(r.payload->'results') x where x->>'name' = j.strategy) as label,
            exists (select 1 from adoptions a where a.run_id = j.run_id and a.strategy = j.strategy and a.retired_at is null) as adopted
       from journal j join runs r on r.id = j.run_id
      order by j.run_id, j.strategy, j.day desc`,
  )).rows;

  const runs = new Map<number, JournalRun>();
  const byStrategy = new Map<string, { label: string; rows: { runId: number; degradation: number }[] }>();
  for (const r of latest) {
    const id = Number(r.run_id);
    if (!runs.has(id)) runs.set(id, { id, createdAt: new Date(r.created_at).toISOString(), to: day(r.data_to), entries: [] });
    const entry: JournalEntry = {
      strategy: r.strategy, label: r.label ?? r.strategy, adopted: r.adopted, day: day(r.day), days: Number(r.days),
      real: Number(r.real_return), promised: Number(r.promised_return), degradation: Number(r.degradation),
    };
    runs.get(id)!.entries.push(entry);
    if (entry.days >= MIN_DAYS_FOR_PENALTY) {
      const s = byStrategy.get(r.strategy) ?? { label: entry.label, rows: [] };
      s.rows.push({ runId: id, degradation: entry.degradation });
      byStrategy.set(r.strategy, s);
    }
  }
  const strategies = [...byStrategy.entries()].map(([strategy, s]) => {
    const avg = s.rows.reduce((a, b) => a + b.degradation, 0) / s.rows.length;
    return { strategy, label: s.label, runs: s.rows.length, avgDegradation: avg, penalty: penalty(avg), trend: s.rows.sort((a, b) => a.runId - b.runId).map((x) => x.degradation) };
  }).sort((a, b) => b.avgDegradation - a.avgDegradation);

  const job = (await c.query("select day::text as day, ok, finished_at, summary from job_runs where job = 'daily' order by id desc limit 1")).rows[0];
  return {
    strategies,
    runs: [...runs.values()].sort((a, b) => b.id - a.id).map((r) => ({ ...r, entries: r.entries.sort((a, b) => a.degradation - b.degradation) })),
    lastJob: job ? { day: day(job.day), ok: job.ok, finishedAt: job.finished_at ? new Date(job.finished_at).toISOString() : null, summary: job.summary } : null,
  };
}

export async function journalSeries(c: PoolClient, runId: number, strategy: string): Promise<JournalPoint[]> {
  const rows = (await c.query(
    "select day::text as day, days, real_return, promised_return, degradation from journal where run_id = $1 and strategy = $2 order by day",
    [runId, strategy],
  )).rows;
  return rows.map((r) => ({ day: day(r.day), days: Number(r.days), real: Number(r.real_return), promised: Number(r.promised_return), degradation: Number(r.degradation) }));
}
