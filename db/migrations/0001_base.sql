-- Base: app-wide key/value settings (starting cash, fees, flags).
-- Market data, broker and lab tables arrive with their phases.
create table if not exists app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
