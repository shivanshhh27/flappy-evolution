-- Flappy Evolution - core schema
-- All economy-affecting writes go through the API server (service connection).
-- Clients may only READ their own private rows (see the RLS migration).

-- gen_random_uuid() is built into Postgres 13+, no extension required.

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table if not exists public.achievements (
  id            text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name          text not null check (char_length(name) between 1 and 60),
  description   text not null default '',
  icon          text not null default 'star',
  metric        text not null check (metric in ('games_total','pipes_total','coins_collected_total','best_score','best_score_hardcore','longest_run_ms','streak_best','daily_completed_total','daily_perfect_total','level')),
  threshold     bigint not null check (threshold > 0),
  reward_coins  integer not null default 0 check (reward_coins between 0 and 10000),
  reward_xp     integer not null default 0 check (reward_xp between 0 and 10000),
  sort_order    integer not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.bird_skins (
  id                    text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name                  text not null check (char_length(name) between 1 and 40),
  description           text not null default '',
  rarity                text not null default 'common' check (rarity in ('common','rare','epic','legendary')),
  required_level        integer not null default 1 check (required_level between 1 and 100),
  price                 integer not null default 0 check (price between 0 and 100000),
  required_achievement  text references public.achievements(id) on update cascade,
  look                  jsonb not null default '{}'::jsonb,
  sort_order            integer not null default 0,
  active                boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table if not exists public.themes (
  id                    text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name                  text not null check (char_length(name) between 1 and 40),
  description           text not null default '',
  required_level        integer not null default 1 check (required_level between 1 and 100),
  price                 integer not null default 0 check (price between 0 and 100000),
  required_achievement  text references public.achievements(id) on update cascade,
  look                  jsonb not null default '{}'::jsonb,
  sort_order            integer not null default 0,
  active                boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table if not exists public.trails (
  id                    text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name                  text not null check (char_length(name) between 1 and 40),
  description           text not null default '',
  required_level        integer not null default 1 check (required_level between 1 and 100),
  price                 integer not null default 0 check (price between 0 and 100000),
  required_achievement  text references public.achievements(id) on update cascade,
  look                  jsonb not null default '{}'::jsonb,
  sort_order            integer not null default 0,
  active                boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table if not exists public.missions (
  id              text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  period          text not null check (period in ('daily','weekly')),
  metric          text not null check (metric in ('pipes','coins','runs','score_single','survive_single','daily_finish','days_played')),
  mode            text check (mode in ('classic','adaptive','hardcore','coin_rush','survival','daily')),
  title           text not null check (char_length(title) between 3 and 80),
  min_target      integer not null check (min_target >= 1),
  max_target      integer not null,
  base_coins      integer not null default 0 check (base_coins between 0 and 5000),
  coins_per_unit  numeric(8,3) not null default 0 check (coins_per_unit between 0 and 100),
  base_xp         integer not null default 0 check (base_xp between 0 and 5000),
  xp_per_unit     numeric(8,3) not null default 0 check (xp_per_unit between 0 and 100),
  weight          integer not null default 1 check (weight between 0 and 100),
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint missions_target_range check (max_target >= min_target and max_target <= 100000)
);

-- Per-mode configuration overrides, validated + fairness-tested by the server before saving.
create table if not exists public.game_config (
  mode        text primary key check (mode in ('classic','adaptive','hardcore','coin_rush','survival','daily')),
  overrides   jsonb not null default '{}'::jsonb,
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

-- ---------------------------------------------------------------------------
-- Players
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id              uuid primary key references auth.users(id) on delete cascade,
  display_name    text not null check (char_length(display_name) between 2 and 20 and display_name ~ '^[A-Za-z0-9 _.-]+$'),
  avatar_id       text not null default 'sunny' references public.bird_skins(id) on update cascade,
  is_guest        boolean not null default true,
  xp              bigint not null default 0 check (xp >= 0),
  level           integer not null default 1 check (level between 1 and 100),
  coins           bigint not null default 0 check (coins >= 0),
  selected_bird   text not null default 'sunny' references public.bird_skins(id) on update cascade,
  selected_theme  text not null default 'meadow' references public.themes(id) on update cascade,
  selected_trail  text not null default 'none' references public.trails(id) on update cascade,
  settings        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now()
);

create table if not exists public.player_statistics (
  player_id              uuid primary key references public.profiles(id) on delete cascade,
  games_total            integer not null default 0 check (games_total >= 0),
  pipes_total            bigint not null default 0 check (pipes_total >= 0),
  total_score            bigint not null default 0 check (total_score >= 0),
  coins_collected_total  bigint not null default 0 check (coins_collected_total >= 0),
  coins_earned_total     bigint not null default 0 check (coins_earned_total >= 0),
  best_score             integer not null default 0 check (best_score >= 0),
  best_by_mode           jsonb not null default '{}'::jsonb,
  total_duration_ms      bigint not null default 0 check (total_duration_ms >= 0),
  longest_run_ms         integer not null default 0 check (longest_run_ms >= 0),
  total_flaps            bigint not null default 0 check (total_flaps >= 0),
  daily_completed_total  integer not null default 0 check (daily_completed_total >= 0),
  daily_perfect_total    integer not null default 0 check (daily_perfect_total >= 0),
  last_played_at         timestamptz,
  updated_at             timestamptz not null default now()
);

create table if not exists public.daily_streaks (
  player_id       uuid primary key references public.profiles(id) on delete cascade,
  current_streak  integer not null default 0 check (current_streak >= 0),
  best_streak     integer not null default 0 check (best_streak >= 0),
  last_play_date  date,
  updated_at      timestamptz not null default now()
);

create table if not exists public.player_inventory (
  player_id    uuid not null references public.profiles(id) on delete cascade,
  item_type    text not null check (item_type in ('bird','theme','trail')),
  item_id      text not null check (item_id ~ '^[a-z0-9_]{2,40}$'),
  source       text not null check (source in ('default','level','achievement','purchase','merge','admin')),
  acquired_at  timestamptz not null default now(),
  primary key (player_id, item_type, item_id)
);

create table if not exists public.player_achievements (
  player_id       uuid not null references public.profiles(id) on delete cascade,
  achievement_id  text not null references public.achievements(id) on update cascade on delete cascade,
  unlocked_at     timestamptz not null default now(),
  primary key (player_id, achievement_id)
);

-- ---------------------------------------------------------------------------
-- Runs
-- ---------------------------------------------------------------------------
create table if not exists public.game_sessions (
  id               uuid primary key default gen_random_uuid(),
  player_id        uuid not null references public.profiles(id) on delete cascade,
  mode             text not null check (mode in ('classic','adaptive','hardcore','coin_rush','survival','daily')),
  seed             bigint not null check (seed between 0 and 4294967295),
  config           jsonb not null,
  difficulty       jsonb,
  daily_key        text,
  idempotency_key  text not null check (char_length(idempotency_key) between 8 and 64),
  status           text not null default 'started' check (status in ('started','completed','rejected','expired')),
  started_at       timestamptz not null default now(),
  completed_at     timestamptz,
  constraint game_sessions_idem unique (player_id, idempotency_key)
);
create index if not exists game_sessions_player_started_idx on public.game_sessions (player_id, started_at desc);

create table if not exists public.game_results (
  id                uuid primary key default gen_random_uuid(),
  session_id        uuid not null unique references public.game_sessions(id) on delete cascade,
  player_id         uuid not null references public.profiles(id) on delete cascade,
  mode              text not null,
  score             integer not null check (score >= 0),
  coins_collected   integer not null default 0 check (coins_collected >= 0),
  coin_value        integer not null default 0 check (coin_value >= 0),
  flaps             integer not null default 0 check (flaps >= 0),
  duration_ms       integer not null check (duration_ms >= 0),
  frames            integer not null check (frames >= 0),
  end_reason        text not null check (end_reason in ('pipe_top','pipe_bottom','ground','ceiling','finish','quit','timeout')),
  completed         boolean not null default false,
  death_pipe_index  integer,
  death_offset      integer,
  stars             smallint check (stars between 0 and 3),
  telemetry         jsonb not null default '{}'::jsonb,
  coins_awarded     integer not null default 0 check (coins_awarded >= 0),
  xp_awarded        integer not null default 0 check (xp_awarded >= 0),
  new_best          boolean not null default false,
  status            text not null default 'valid' check (status in ('valid','suspicious','rejected')),
  flags             text[] not null default '{}',
  coach_tip         text,
  pending_rewards   jsonb,
  response          jsonb,
  day_key           text not null,
  week_key          text not null,
  reviewed_by       uuid,
  reviewed_at       timestamptz,
  review_note       text,
  created_at        timestamptz not null default now()
);
create index if not exists game_results_player_created_idx on public.game_results (player_id, created_at desc);
create index if not exists game_results_mode_score_idx on public.game_results (mode, status, score desc);
create index if not exists game_results_suspicious_idx on public.game_results (created_at desc) where status = 'suspicious';

-- Every coin / XP grant is a ledger row with a unique source key => no duplicate rewards, ever.
create table if not exists public.reward_ledger (
  id           bigint generated always as identity primary key,
  player_id    uuid not null references public.profiles(id) on delete cascade,
  source_type  text not null check (source_type in ('run','streak','level','achievement','mission','daily_finish','purchase','merge','admin')),
  source_key   text not null,
  coins        integer not null default 0,
  xp           integer not null default 0,
  day_key      text not null,
  created_at   timestamptz not null default now(),
  constraint reward_ledger_unique unique (player_id, source_type, source_key)
);
create index if not exists reward_ledger_player_day_idx on public.reward_ledger (player_id, day_key, source_type);

-- ---------------------------------------------------------------------------
-- Missions
-- ---------------------------------------------------------------------------
create table if not exists public.player_missions (
  id            uuid primary key default gen_random_uuid(),
  player_id     uuid not null references public.profiles(id) on delete cascade,
  mission_id    text not null references public.missions(id) on update cascade on delete cascade,
  period        text not null check (period in ('daily','weekly')),
  period_key    text not null,
  title         text not null,
  target        integer not null check (target >= 1),
  progress      integer not null default 0 check (progress >= 0),
  reward_coins  integer not null check (reward_coins >= 0),
  reward_xp     integer not null check (reward_xp >= 0),
  completed_at  timestamptz,
  claimed_at    timestamptz,
  created_at    timestamptz not null default now(),
  constraint player_missions_unique unique (player_id, mission_id, period_key),
  constraint player_missions_claim_after_complete check (claimed_at is null or completed_at is not null)
);
create index if not exists player_missions_player_period_idx on public.player_missions (player_id, period_key);

-- ---------------------------------------------------------------------------
-- Leaderboards (materialised best-per-player per board/period)
-- ---------------------------------------------------------------------------
create table if not exists public.leaderboard_snapshots (
  board        text not null check (board in ('global','weekly','daily')),
  mode         text not null check (mode in ('classic','hardcore','coin_rush','survival','daily')),
  period_key   text not null,
  player_id    uuid not null references public.profiles(id) on delete cascade,
  best_score   integer not null check (best_score >= 0),
  achieved_at  timestamptz not null,
  result_id    uuid not null references public.game_results(id) on delete cascade,
  updated_at   timestamptz not null default now(),
  primary key (board, mode, period_key, player_id)
);
create index if not exists leaderboard_rank_idx
  on public.leaderboard_snapshots (board, mode, period_key, best_score desc, achieved_at asc, player_id);

-- ---------------------------------------------------------------------------
-- AI Game Brain
-- ---------------------------------------------------------------------------
create table if not exists public.ai_player_profiles (
  player_id      uuid primary key references public.profiles(id) on delete cascade,
  brain_version  integer not null default 1,
  skill          integer not null default 0 check (skill between 0 and 100),
  tier           text not null default 'Hatchling',
  analysis       jsonb not null default '{}'::jsonb,
  difficulty     jsonb not null default '{}'::jsonb,
  intensity      numeric(5,3) not null default 0.25,
  explanation    jsonb not null default '[]'::jsonb,
  insights       jsonb not null default '[]'::jsonb,
  runs_analysed  integer not null default 0,
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Admin & housekeeping
-- ---------------------------------------------------------------------------
create table if not exists public.admin_users (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  role        text not null default 'admin' check (role in ('admin','moderator')),
  granted_by  uuid,
  created_at  timestamptz not null default now()
);

create table if not exists public.admin_audit_log (
  id           bigint generated always as identity primary key,
  admin_id     uuid not null,
  action       text not null,
  target_type  text not null,
  target_id    text,
  before       jsonb,
  after        jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx on public.admin_audit_log (created_at desc);

create table if not exists public.merged_guests (
  guest_id        uuid primary key,
  into_player_id  uuid not null references public.profiles(id) on delete cascade,
  summary         jsonb not null default '{}'::jsonb,
  merged_at       timestamptz not null default now()
);

-- updated_at maintenance
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['achievements','bird_skins','themes','trails','missions','profiles','player_statistics','daily_streaks','ai_player_profiles'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;
