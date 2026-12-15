import { sql } from "@/lib/db";

/** Read side of the discovery engine (phase 7) for the Agent tab, plus the GitHub Actions button. */

export type SignalStatus = "candidate" | "testing" | "active" | "retired";
export interface SignalRow {
  id: number; label: string; status: SignalStatus; reason: string | null; parentId: number | null; statusAt: string; createdAt: string;
  spec: { idea?: string; entry: string; exit?: string | null };
  params: Record<string, number>;
  metrics: {
    walkForward?: { totalReturn: number; sharpe: number; maxDrawdown: number }; spyWalkForward?: number;
    holdout?: { totalReturn: number; maxDrawdown: number }; spyHoldout?: number; ic?: { ic: number | null; rankIc: number | null };
    score?: number;
  };
  live: { start?: string; days?: number; ret?: number; spyRet?: number; degradation?: number; drawdown?: number };
}
export interface DiscoveryRun {
  id: number; startedAt: string; finishedAt: string | null; trigger: string; day: string; ok: boolean | null; requests: number;
  summary: { tested?: { signal: string; accepted: boolean; reason: string }[]; events?: { signal: string; from: string; to: string; reason: string }[];
    ai?: string; portfolio?: { equity: number; cash: number; return: number }; allocation?: Record<string, number>; error?: string };
  note: string | null;
}
export interface DiscoveryOverview {
  lastRun: DiscoveryRun | null;
  runs: Pick<DiscoveryRun, "id" | "startedAt" | "trigger" | "day" | "ok" | "requests">[];
  signals: SignalRow[];
  counters: { tested: number; accepted: number; retired: number; active: number; testing: number };
  agentCurve: { day: string; equity: number }[];
  spyCurve: { day: string; close: number }[];
  startingCash: number | null;
}

const iso = (v: unknown) => (v == null ? null : new Date(String(v)).toISOString());

export async function discoveryOverview(): Promise<DiscoveryOverview> {
  const q = sql();
  const [runs, signals, counters, curve, port] = await Promise.all([
    q.query(`select id, started_at, finished_at, trigger, day::text as day, ok, requests, summary, note from discovery_runs order by id desc limit 12`),
    q.query(`select id, label, status, reason, parent_id, status_at, created_at, spec, params, metrics, live from signals
              where status <> 'retired' or status_at > now() - interval '120 days' order by status_at desc limit 80`),
    q.query(`select (select count(*)::int from signal_trials where formula_key is not null) as tested,
                    (select count(*)::int from signals) as accepted,
                    (select count(*)::int from signals where status = 'retired') as retired,
                    (select count(*)::int from signals where status = 'active') as active,
                    (select count(*)::int from signals where status = 'testing') as testing`),
    q.query(`select day::text as day, equity from agent_equity order by day`),
    q.query(`select starting_cash from agent_portfolio where id = 1`),
  ]) as [Record<string, unknown>[], Record<string, unknown>[], Record<string, number>[], { day: string; equity: number }[], { starting_cash: number }[]];

  const agentCurve = curve.map((r) => ({ day: r.day, equity: Number(r.equity) }));
  const spyCurve = agentCurve.length
    ? ((await q.query(`select ts::date::text as day, close from bars where symbol = 'SPY' and interval = '1d' and ts >= $1::date order by ts`, [agentCurve[0].day])) as { day: string; close: number }[])
      .map((r) => ({ day: r.day, close: Number(r.close) }))
    : [];
  const toRun = (r: Record<string, unknown>): DiscoveryRun => ({
    id: Number(r.id), startedAt: iso(r.started_at)!, finishedAt: iso(r.finished_at), trigger: String(r.trigger), day: String(r.day),
    ok: r.ok as boolean | null, requests: Number(r.requests), summary: (r.summary ?? {}) as DiscoveryRun["summary"], note: (r.note as string | null) ?? null,
  });
  return {
    lastRun: runs[0] ? toRun(runs[0]) : null,
    runs: runs.map(toRun).map(({ id, startedAt, trigger, day, ok, requests }) => ({ id, startedAt, trigger, day, ok, requests })),
    signals: signals.map((r) => ({
      id: Number(r.id), label: String(r.label), status: r.status as SignalStatus, reason: (r.reason as string | null) ?? null,
      parentId: r.parent_id == null ? null : Number(r.parent_id), statusAt: iso(r.status_at)!, createdAt: iso(r.created_at)!,
      spec: r.spec as SignalRow["spec"], params: (r.params ?? {}) as SignalRow["params"], metrics: (r.metrics ?? {}) as SignalRow["metrics"], live: (r.live ?? {}) as SignalRow["live"],
    })),
    counters: counters[0] as DiscoveryOverview["counters"],
    agentCurve, spyCurve,
    startingCash: port[0] ? Number(port[0].starting_cash) : null,
  };
}

// GitHub Actions dispatch lives in lib/jobs: the daily cron uses it too and must not depend on the agent.
export { dispatchDiscovery, githubConfig, lastWorkflowRun, type GithubConfig, type WorkflowStatus } from "@/lib/jobs/discoveryDispatch";
