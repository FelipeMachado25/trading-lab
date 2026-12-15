import { sql } from "@/lib/db";

export interface ProposalRow {
  id: number; createdAt: string; source: "agent" | "manual"; runId: number | null; name: string | null; label: string;
  spec: { name?: string; idea?: string; entry?: string; exit?: string | null; params?: Record<string, number>; grid?: Record<string, number[]> };
  status: "accepted" | "rejected" | "invalid"; reasons: string[];
  result: null | {
    score: number; full: { totalReturn: number; maxDrawdown: number; sharpe: number; trades: number };
    walkForward: { totalReturn: number; sharpe: number; maxDrawdown: number }; spyWalkForward: number; currentParams: Record<string, number>;
  };
  retiredAt: string | null;
}

export async function listProposals(limit = 60): Promise<ProposalRow[]> {
  const rows = (await sql().query(
    `select id, created_at, source, run_id, name, label, spec, status, reasons, result, retired_at
       from proposals order by id desc limit $1`, [limit],
  )) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id), createdAt: new Date(String(r.created_at)).toISOString(), source: r.source as ProposalRow["source"],
    runId: r.run_id == null ? null : Number(r.run_id), name: (r.name as string | null) ?? null, label: String(r.label),
    spec: (r.spec ?? {}) as ProposalRow["spec"], status: r.status as ProposalRow["status"], reasons: (r.reasons as string[]) ?? [],
    result: (r.result as ProposalRow["result"]) ?? null, retiredAt: r.retired_at ? new Date(String(r.retired_at)).toISOString() : null,
  }));
}

/** Accepted strategies stop entering new tournaments. The record (and old runs) stay. */
export async function retireProposal(id: number): Promise<boolean> {
  const rows = (await sql().query(
    `update proposals set retired_at = now() where id = $1 and status = 'accepted' and retired_at is null returning id`, [id],
  )) as unknown[];
  return rows.length === 1;
}

export async function latestRunId(): Promise<number | null> {
  const rows = (await sql().query(`select max(id) as id from runs where kind = 'tournament'`)) as { id: number | null }[];
  return rows[0]?.id == null ? null : Number(rows[0].id);
}
