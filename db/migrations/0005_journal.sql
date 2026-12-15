-- Fase 4 · Diario: cada estrategia de cada torneo seguida día a día tras el torneo.
-- promised = lo que prometía su backtest para esos días; real = lo que hizo en simulación.

create table if not exists journal (
  run_id           bigint not null references runs(id) on delete cascade,
  strategy         text not null,
  day              date not null,
  days             int not null,              -- trading days since the run
  real_return      double precision not null,
  promised_return  double precision not null,
  degradation      double precision not null, -- promised - real
  updated_at       timestamptz not null default now(),
  primary key (run_id, strategy, day)
);

-- Daily job bookkeeping: one row per day, so a second run the same day is visible (and harmless).
create table if not exists job_runs (
  id          bigserial primary key,
  job         text not null,
  day         date not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  ok          boolean,
  summary     jsonb
);
create index if not exists job_runs_day_idx on job_runs (job, day desc);
