-- Fase 3 · Laboratorio: cada ejecución del torneo y las estrategias adoptadas en simulación.

create table if not exists runs (
  id          bigserial primary key,
  kind        text not null default 'tournament',
  created_at  timestamptz not null default now(),
  universe    text[] not null,
  data_from   date not null,
  data_to     date not null,
  seconds     real not null,
  payload     jsonb not null   -- ranking, metrics in/out of sample, curves and trades
);
create index if not exists runs_created_idx on runs (created_at desc);

create table if not exists adoptions (
  id          bigserial primary key,
  run_id      bigint not null references runs(id),
  strategy    text not null,
  params      jsonb not null,
  promised    jsonb not null,   -- backtest metrics at adoption time (phase 4 compares them with reality)
  adopted_at  timestamptz not null default now(),
  retired_at  timestamptz
);
create unique index if not exists adoptions_one_active_per_strategy on adoptions (strategy) where retired_at is null;
