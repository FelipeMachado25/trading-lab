-- Fase 2: simulated broker. Only paper money; there is no real-broker table or credential.
create table if not exists paper_accounts (
  id            bigserial primary key,
  starting_cash double precision not null,
  cash          double precision not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create unique index if not exists paper_accounts_one_active on paper_accounts (active) where active;

create table if not exists paper_orders (
  id            bigserial primary key,
  account_id    bigint not null references paper_accounts(id),
  symbol        text not null,
  side          text not null check (side in ('buy', 'sell')),
  type          text not null check (type in ('market', 'limit')),
  qty           double precision not null check (qty > 0),
  limit_price   double precision,
  status        text not null default 'pending' check (status in ('pending', 'filled', 'cancelled', 'rejected')),
  ref_bar_ts    timestamptz,           -- latest bar known when placed: fills only on later bars
  reason        text,
  source        text not null default 'manual',
  created_at    timestamptz not null default now(),
  closed_at     timestamptz
);
create index if not exists paper_orders_pending on paper_orders (account_id) where status = 'pending';

create table if not exists paper_fills (
  id             bigserial primary key,
  order_id       bigint not null unique references paper_orders(id),
  account_id     bigint not null references paper_accounts(id),
  symbol         text not null,
  side           text not null,
  qty            double precision not null,
  bar_ts         timestamptz not null,
  price_local    double precision not null,
  fx_usd         double precision not null,
  price_usd      double precision not null,
  commission_usd double precision not null,
  realized_pnl   double precision not null default 0,
  created_at     timestamptz not null default now()
);

create table if not exists paper_positions (
  account_id bigint not null references paper_accounts(id),
  symbol     text not null,
  qty        double precision not null,
  avg_cost   double precision not null,  -- USD per share, buy commissions included
  primary key (account_id, symbol)
);
