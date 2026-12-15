-- Phase 7 learning: what each trial was (family, formula, metrics) so the engine can learn from it.
alter table signal_trials add column if not exists family  text;
alter table signal_trials add column if not exists spec    jsonb;
alter table signal_trials add column if not exists metrics jsonb;
create index if not exists signal_trials_family_idx on signal_trials (family);
