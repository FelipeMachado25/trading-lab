-- Fase 5: agent. Rate limiter shared by every serverless function, request log, 24 h cache and notes.

-- 30 reusable slots: a request takes the slot that has been free the longest, and a slot can only be
-- taken again 60 s after its last use. So no 60-second window can ever hold more than 30 requests.
create table if not exists agent_slots (
  slot    smallint primary key,
  used_at timestamptz not null default '-infinity'
);
insert into agent_slots (slot) select generate_series(1, 30) on conflict (slot) do nothing;

-- One row per HTTP call to NVIDIA (retries included): feeds the "today" counter.
create table if not exists agent_requests (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  provider text not null
);
create index if not exists agent_requests_at on agent_requests (at);

create table if not exists agent_cache (
  key        text primary key,
  value      jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists agent_notes (
  id         bigserial primary key,
  created_at timestamptz not null default now(),
  question   text not null,
  answer     text not null,
  symbol     text,
  sources    jsonb not null default '[]',
  provider   text not null,
  model      text not null,
  cached     boolean not null default false
);
create index if not exists agent_notes_created on agent_notes (created_at desc);
