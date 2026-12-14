-- Story levels ("The Great Sky Race"), Versus AI mode, lives and level progress.

-- New modes
alter table public.game_config drop constraint if exists game_config_mode_check;
alter table public.game_config add constraint game_config_mode_check
  check (mode in ('classic','adaptive','hardcore','coin_rush','survival','daily','story','versus'));
alter table public.game_sessions drop constraint if exists game_sessions_mode_check;
alter table public.game_sessions add constraint game_sessions_mode_check
  check (mode in ('classic','adaptive','hardcore','coin_rush','survival','daily','story','versus'));

insert into public.game_config (mode, overrides) values ('story', '{}'::jsonb), ('versus', '{}'::jsonb)
on conflict (mode) do nothing;

-- Which story level a session / result belongs to, and the duel outcome against the AI rival.
alter table public.game_sessions add column if not exists level smallint check (level between 1 and 50);
alter table public.game_results add column if not exists level smallint check (level between 1 and 50);
alter table public.game_results add column if not exists lives_lost smallint not null default 0 check (lives_lost >= 0);
alter table public.game_results add column if not exists outcome jsonb;

-- One-time level rewards go through the same exactly-once ledger.
alter table public.reward_ledger drop constraint if exists reward_ledger_source_type_check;
alter table public.reward_ledger add constraint reward_ledger_source_type_check
  check (source_type in ('run','streak','level','achievement','mission','daily_finish','purchase','merge','admin','level_clear'));

-- Best result per story level. Written only by the API after a verified run.
create table if not exists public.level_progress (
  player_id     uuid not null references public.profiles(id) on delete cascade,
  level         smallint not null check (level between 1 and 50),
  best_points   integer not null default 0 check (best_points >= 0),
  best_score    integer not null default 0 check (best_score >= 0),
  stars         smallint not null default 0 check (stars between 0 and 3),
  attempts      integer not null default 0 check (attempts >= 0),
  cleared_at    timestamptz,
  beat_rival_at timestamptz,
  updated_at    timestamptz not null default now(),
  primary key (player_id, level)
);

alter table public.level_progress enable row level security;
grant select on public.level_progress to authenticated;
drop policy if exists own_read on public.level_progress;
create policy own_read on public.level_progress for select to authenticated using (player_id = (select auth.uid()));
