-- Fase 7: discovery engine (GitHub Actions). Its own signals, lifecycle and simulated portfolio.
-- The user's paper account (paper_*) is never touched by the engine.

create table if not exists discovery_runs (
  id          bigserial primary key,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  trigger     text not null default 'schedule',   -- schedule | manual
  day         date not null,                      -- last market day of the data used
  ok          boolean,
  requests    integer not null default 0,         -- NVIDIA calls used in this run
  summary     jsonb not null default '{}',        -- per-step counts and notes
  note        text                                -- the agent's Spanish summary
);
create index if not exists discovery_runs_started on discovery_runs (started_at desc);

create table if not exists signals (
  id           bigserial primary key,
  created_at   timestamptz not null default now(),
  run_id       bigint references discovery_runs(id),
  parent_id    bigint references signals(id),     -- variation of an active signal ("Mejorar")
  label        text not null,
  formula_key  text not null,
  spec         jsonb not null,
  params       jsonb not null,                    -- chosen by walk-forward (never on the reserved period)
  status       text not null check (status in ('candidate', 'testing', 'active', 'retired')),
  reason       text,                              -- why it is in its current state
  metrics      jsonb not null default '{}',       -- validation: walk-forward, reserved period, IC, threshold
  live         jsonb not null default '{}',       -- live trial: start day, return vs SPY, degradation, drawdown
  status_at    timestamptz not null default now()
);
create index if not exists signals_status on signals (status);
create unique index if not exists signals_key on signals (formula_key);

create table if not exists signal_events (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  signal_id  bigint not null references signals(id),
  run_id     bigint references discovery_runs(id),
  from_status text,
  to_status  text not null,
  reason     text not null
);
create index if not exists signal_events_signal on signal_events (signal_id, at);

-- Every formula ever tested (accepted or not): the rising threshold depends on this count.
create table if not exists signal_trials (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  run_id      bigint references discovery_runs(id),
  formula_key text,
  label       text,
  accepted    boolean not null,
  reason      text
);

create table if not exists agent_portfolio (
  id            smallint primary key default 1 check (id = 1),
  starting_cash double precision not null,
  cash          double precision not null,
  created_at    timestamptz not null default now(),
  allocation    jsonb not null default '{}',       -- signal id -> share of capital (Mean-CVaR, Fridays)
  allocated_at  timestamptz
);

create table if not exists agent_positions (
  symbol   text primary key,
  qty      double precision not null,
  avg_cost double precision not null
);

-- Orders decided at a close; filled at the next bar's open by the following run.
create table if not exists agent_trades (
  id          bigserial primary key,
  run_id      bigint references discovery_runs(id),
  decided_day date not null,
  symbol      text not null,
  side        text not null check (side in ('buy', 'sell')),
  qty         double precision not null check (qty > 0),
  status      text not null default 'pending' check (status in ('pending', 'filled', 'cancelled')),
  fill_day    date,
  price_local double precision,
  price_usd   double precision,
  commission  double precision,
  created_at  timestamptz not null default now()
);
create index if not exists agent_trades_pending on agent_trades (status) where status = 'pending';

create table if not exists agent_equity (
  day    date primary key,
  equity double precision not null,
  cash   double precision not null
);
