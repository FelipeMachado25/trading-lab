-- Strips the heavy curves from a strategy/benchmark result (used when listing a run).
create or replace function light(x jsonb) returns jsonb language sql immutable as $$
  select (x - 'equity') || case when x ? 'walkForward' then jsonb_build_object('walkForward', (x->'walkForward') - 'equity') else '{}'::jsonb end
$$;
