import type { PoolClient } from "@neondatabase/serverless";
import { adoptionBlocker } from "./adopt";
import type { Adoption, RunSummary, StrategyResult } from "./types";

/** Latest tournament without the heavy curves and trades (those come per strategy). */
export async function latestRun(c: PoolClient): Promise<RunSummary | null> {
  const r = await c.query(
    `select id, created_at,
            payload - 'benchmark' - 'results' || jsonb_build_object('benchmark', light(payload->'benchmark')) as p,
            (select jsonb_agg(light(x) - 'trades' order by n) from jsonb_array_elements(payload->'results') with ordinality t(x, n)) as results
       from runs where kind = 'tournament' order by created_at desc limit 1`,
  );
  const row = r.rows[0];
  if (!row) return null;
  return { ...row.p, results: row.results, id: Number(row.id), createdAt: new Date(row.created_at).toISOString() };
}

/** One strategy of a run, with its equity curve, trades and the SPY curve to compare against. */
export async function runStrategy(c: PoolClient, runId: number, name: string) {
  const r = await c.query(
    `select (select x from jsonb_array_elements(payload->'results') x where x->>'name' = $2) as result,
            payload->'benchmark'->'equity' as spy,
            payload->'benchmark'->'walkForward'->'equity' as spy_wf
       from runs where id = $1`,
    [runId, name],
  );
  const row = r.rows[0];
  if (!row?.result) return null;
  return { result: row.result as StrategyResult, spy: row.spy as [string, number][], spyWf: (row.spy_wf ?? null) as [string, number][] | null };
}

export async function activeAdoptions(c: PoolClient): Promise<Adoption[]> {
  const r = await c.query("select id, run_id, strategy, params, adopted_at from adoptions where retired_at is null order by adopted_at");
  return r.rows.map((x) => ({ id: Number(x.id), runId: Number(x.run_id), strategy: x.strategy, params: x.params, adoptedAt: new Date(x.adopted_at).toISOString() }));
}

/** Adopts a strategy from a run, replacing an earlier adoption of the same strategy. */
export async function adopt(c: PoolClient, runId: number, name: string): Promise<{ id: number } | { error: string }> {
  const found = await runStrategy(c, runId, name);
  const blocker = adoptionBlocker(found?.result);
  if (blocker) return { error: blocker };
  const res = found!.result;
  await c.query("update adoptions set retired_at = now() where strategy = $1 and retired_at is null", [name]);
  const ins = await c.query(
    "insert into adoptions (run_id, strategy, params, promised) values ($1, $2, $3::jsonb, $4::jsonb) returning id",
    [runId, name, JSON.stringify(res.walkForward?.currentParams ?? res.params),
      JSON.stringify({ ...res.metrics, walkForward: res.walkForward ? { metrics: res.walkForward.metrics, testDays: res.walkForward.testDays } : null, score: res.score })],
  );
  return { id: Number(ins.rows[0].id) };
}

export async function retire(c: PoolClient, id: number): Promise<boolean> {
  const r = await c.query("update adoptions set retired_at = now() where id = $1 and retired_at is null", [id]);
  return (r.rowCount ?? 0) > 0;
}
