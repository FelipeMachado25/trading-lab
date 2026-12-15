-- Fase 6: strategies proposed by the agent (or written by hand) and their verdicts.
create table if not exists proposals (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  source      text not null check (source in ('agent', 'manual')),
  run_id      bigint references runs(id),
  name        text unique,          -- strategy name in later tournaments (F<id>), only when accepted
  label       text not null,
  formula_key text,                 -- normalized formula + params: avoids testing a duplicate twice
  spec        jsonb not null,
  status      text not null check (status in ('accepted', 'rejected', 'invalid')),
  reasons     jsonb not null default '[]',
  result      jsonb,
  retired_at  timestamptz
);
create index if not exists proposals_created on proposals (created_at desc);
create index if not exists proposals_key on proposals (formula_key);
