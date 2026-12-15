import { sql } from "@/lib/db";
import { CACHE_HOURS, type AgentReply } from "./agent";
import { MAX_PER_MINUTE } from "./limiter";

/**
 * Takes the slot free the longest, if it was last used ≥ 60 s ago, and logs the request, in one statement.
 * FOR UPDATE SKIP LOCKED: concurrent callers never get the same slot, so 30 slots = at most 30 per minute.
 */
const TAKE = `
  with s as (
    update agent_slots set used_at = now()
     where slot = (select slot from agent_slots where used_at <= now() - interval '60 seconds'
                    order by used_at limit 1 for update skip locked)
    returning slot)
  insert into agent_requests (provider) select $1 from s returning id`;

export async function takeSlot(provider = "nvidia"): Promise<boolean> {
  const rows = (await sql().query(TAKE, [provider])) as unknown[];
  return rows.length === 1;
}

export async function usage(): Promise<{ lastMinute: number; today: number; limit: number }> {
  const [r] = (await sql().query(`
    select (select count(*)::int from agent_slots where used_at > now() - interval '60 seconds') as minute,
           (select count(*)::int from agent_requests
             where at >= date_trunc('day', now() at time zone 'Europe/Madrid') at time zone 'Europe/Madrid') as today`)) as { minute: number; today: number }[];
  return { lastMinute: r.minute, today: r.today, limit: MAX_PER_MINUTE };
}

export const pgCache = {
  async get(key: string): Promise<AgentReply | null> {
    const rows = (await sql().query(
      `select value from agent_cache where key = $1 and created_at > now() - make_interval(hours => $2)`, [key, CACHE_HOURS],
    )) as { value: AgentReply }[];
    return rows[0]?.value ?? null;
  },
  async set(key: string, value: AgentReply): Promise<void> {
    await sql().query(
      `insert into agent_cache (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value, created_at = now()`, [key, JSON.stringify(value)],
    );
    await sql().query(`delete from agent_cache where created_at < now() - interval '3 days'`);
  },
};

export async function saveNote(n: { question: string; symbol: string | null; reply: AgentReply }): Promise<void> {
  await sql().query(
    `insert into agent_notes (question, answer, symbol, sources, provider, model, cached) values ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
    [n.question, n.reply.answer, n.symbol, JSON.stringify(n.reply.sources), n.reply.provider, n.reply.model, n.reply.cached],
  );
}

export interface AgentNote { id: number; createdAt: string; question: string; answer: string; symbol: string | null; sources: AgentReply["sources"]; provider: string; model: string; cached: boolean }

export async function recentNotes(limit = 30): Promise<AgentNote[]> {
  const rows = (await sql().query(
    `select id, created_at, question, answer, symbol, sources, provider, model, cached from agent_notes order by created_at desc limit $1`, [limit],
  )) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id), createdAt: new Date(String(r.created_at)).toISOString(), question: String(r.question), answer: String(r.answer),
    symbol: (r.symbol as string | null) ?? null, sources: (r.sources as AgentReply["sources"]) ?? [], provider: String(r.provider), model: String(r.model), cached: Boolean(r.cached),
  }));
}
