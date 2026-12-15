-- Fase 1: bar cache, what range each symbol/interval covers, and the watchlist.
create table if not exists bars (
  symbol     text not null,
  interval   text not null check (interval in ('1d', '1h')),
  ts         timestamptz not null,
  open       double precision not null,
  high       double precision not null,
  low        double precision not null,
  close      double precision not null,
  volume     double precision not null default 0,
  fetched_at timestamptz not null default now(),
  primary key (symbol, interval, ts)
);

create table if not exists bar_coverage (
  symbol       text not null,
  interval     text not null,
  covered_from timestamptz not null,
  covered_to   timestamptz not null,
  checked_at   timestamptz not null,
  primary key (symbol, interval)
);

create table if not exists watchlist (
  symbol   text primary key,
  position integer not null,
  added_at timestamptz not null default now()
);

insert into watchlist (symbol, position) values
  ('SPY', 1), ('QQQ', 2), ('IWM', 3), ('AAPL', 4), ('MSFT', 5),
  ('NVDA', 6), ('AMZN', 7), ('ASML', 8), ('SAN.MC', 9), ('ITX.MC', 10)
on conflict (symbol) do nothing;
