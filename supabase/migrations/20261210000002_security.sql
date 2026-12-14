-- Flappy Evolution - Row Level Security & privileges
--
-- Model:
--  * The API server connects with a privileged database role and performs every
--    write that touches coins, XP, scores, inventory, missions or leaderboards
--    inside validated transactions.
--  * Browser clients (anon / authenticated roles via the Supabase anon key) can
--    only READ their own private rows, read the public catalog, and read the
--    public leaderboard view, which exposes approved fields only.
--  * Clients can update ONLY display_name and settings on their own profile.

-- Start from zero privileges for client roles.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'achievements','bird_skins','themes','trails','missions','game_config','profiles','player_statistics',
    'daily_streaks','player_inventory','player_achievements','game_sessions','game_results','reward_ledger',
    'player_missions','leaderboard_snapshots','ai_player_profiles','admin_users','admin_audit_log','merged_guests'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- RLS is enabled (not forced): the table owner used by the API server bypasses it.
-- (Non-forced RLS does not apply to the owning role; Supabase's service_role also bypasses RLS.)

-- ---------------------------------------------------------------------------
-- Public catalog: readable by everyone (active rows only)
-- ---------------------------------------------------------------------------
grant select on public.achievements, public.bird_skins, public.themes, public.trails, public.missions, public.game_config
  to anon, authenticated;

drop policy if exists catalog_read on public.achievements;
create policy catalog_read on public.achievements for select to anon, authenticated using (active);
drop policy if exists catalog_read on public.bird_skins;
create policy catalog_read on public.bird_skins for select to anon, authenticated using (active);
drop policy if exists catalog_read on public.themes;
create policy catalog_read on public.themes for select to anon, authenticated using (active);
drop policy if exists catalog_read on public.trails;
create policy catalog_read on public.trails for select to anon, authenticated using (active);
drop policy if exists catalog_read on public.missions;
create policy catalog_read on public.missions for select to anon, authenticated using (active);
drop policy if exists catalog_read on public.game_config;
create policy catalog_read on public.game_config for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Private player data: owner can read
-- ---------------------------------------------------------------------------
grant select on public.profiles, public.player_statistics, public.daily_streaks, public.player_inventory,
  public.player_achievements, public.game_sessions, public.game_results, public.reward_ledger,
  public.player_missions, public.ai_player_profiles, public.leaderboard_snapshots
  to authenticated;

drop policy if exists own_read on public.profiles;
create policy own_read on public.profiles for select to authenticated using (id = (select auth.uid()));
drop policy if exists own_read on public.player_statistics;
create policy own_read on public.player_statistics for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.daily_streaks;
create policy own_read on public.daily_streaks for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.player_inventory;
create policy own_read on public.player_inventory for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.player_achievements;
create policy own_read on public.player_achievements for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.game_sessions;
create policy own_read on public.game_sessions for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.game_results;
create policy own_read on public.game_results for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.reward_ledger;
create policy own_read on public.reward_ledger for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.player_missions;
create policy own_read on public.player_missions for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.ai_player_profiles;
create policy own_read on public.ai_player_profiles for select to authenticated using (player_id = (select auth.uid()));
drop policy if exists own_read on public.leaderboard_snapshots;
create policy own_read on public.leaderboard_snapshots for select to authenticated using (player_id = (select auth.uid()));

-- Only cosmetic profile fields are client-editable. Coins, XP, level, selections are server-only.
grant update (display_name, settings) on public.profiles to authenticated;
drop policy if exists own_update on public.profiles;
create policy own_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Admin tables: no client access at all (admin UI goes through the API server).
-- (No policies on admin_users, admin_audit_log, merged_guests => deny all for client roles.)

-- ---------------------------------------------------------------------------
-- Public leaderboard view: approved fields only (no user ids, no emails)
-- ---------------------------------------------------------------------------
drop view if exists public.public_leaderboard;
create view public.public_leaderboard as
select
  l.board,
  l.mode,
  l.period_key,
  row_number() over (partition by l.board, l.mode, l.period_key order by l.best_score desc, l.achieved_at asc, l.player_id) as rank,
  p.display_name,
  p.avatar_id,
  l.best_score,
  l.achieved_at
from public.leaderboard_snapshots l
join public.profiles p on p.id = l.player_id;

grant select on public.public_leaderboard to anon, authenticated;
