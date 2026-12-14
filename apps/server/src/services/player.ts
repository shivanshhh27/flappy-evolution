import { randomInt } from 'node:crypto';
import { levelProgress, nextDayReset, nextWeekReset } from '@flappy/core';
import type { AuthUser } from '../auth.js';
import type { Queryable } from '../db.js';
import { ApiError, json, many, one, toDay, toIso, type Ctx } from './common.js';

export interface ProfileRow {
  id: string;
  display_name: string;
  avatar_id: string;
  is_guest: boolean;
  xp: number;
  level: number;
  coins: number;
  selected_bird: string;
  selected_theme: string;
  selected_trail: string;
  settings: Record<string, unknown>;
  created_at: Date | string;
}

export const DEFAULT_SETTINGS = {
  musicVolume: 0.5,
  sfxVolume: 0.8,
  reducedMotion: false,
  aiCoach: true,
  showGhost: true,
  haptics: true,
  dayNightCycle: true,
};

const ensured = new Map<string, { at: number; anon: boolean }>();

/** Create the player's rows on first contact (idempotent). Also detects guest -> account linking. */
export async function ensurePlayer(ctx: Ctx, user: AuthUser): Promise<void> {
  const cached = ensured.get(user.id);
  // Skip the round trip only if nothing about the account changed (a guest that just signed up must be re-processed).
  if (cached && cached.anon === user.isAnonymous && Date.now() - cached.at < 60_000) return;
  await ctx.db.tx(async (q) => {
    const existing = await one<{ is_guest: boolean }>(q, 'select is_guest from public.profiles where id = $1 for update', [user.id]);
    if (existing) {
      if (existing.is_guest && !user.isAnonymous) {
        await q.query('update public.profiles set is_guest = false where id = $1', [user.id]);
      }
      await q.query('update public.profiles set last_seen_at = now() where id = $1', [user.id]);
      return;
    }
    const name = `Flyer${randomInt(1000, 9999)}`;
    await q.query(
      `insert into public.profiles (id, display_name, is_guest, settings) values ($1, $2, $3, $4::jsonb)
       on conflict (id) do nothing`,
      [user.id, name, user.isAnonymous, json(DEFAULT_SETTINGS)],
    );
    await q.query('insert into public.player_statistics (player_id) values ($1) on conflict do nothing', [user.id]);
    await q.query('insert into public.daily_streaks (player_id) values ($1) on conflict do nothing', [user.id]);
    await q.query('insert into public.ai_player_profiles (player_id) values ($1) on conflict do nothing', [user.id]);
    await grantEligibleCosmetics(q, user.id, 1, []);
  });
  // Development convenience: in the local sandbox (never with Supabase) listed emails become admins.
  if (ctx.env.localAuth && user.email && !user.isAnonymous && ctx.env.localAdminEmails?.includes(user.email.toLowerCase())) {
    await ctx.db.query(`insert into public.admin_users (user_id, role) values ($1, 'admin') on conflict do nothing`, [user.id]);
  }
  ensured.set(user.id, { at: Date.now(), anon: user.isAnonymous });
}

/** Grant every free cosmetic whose level / achievement requirement is now satisfied. Returns new unlocks. */
export async function grantEligibleCosmetics(
  q: Queryable,
  playerId: string,
  level: number,
  achievements: string[],
): Promise<Array<{ kind: string; id: string; name: string }>> {
  const rows = await many<{ kind: string; id: string; name: string }>(
    q,
    `with eligible as (
       select 'bird' as kind, id, name, required_level, required_achievement from public.bird_skins
         where active and price = 0 and required_level <= $2
         and (required_achievement is null or required_achievement = any($3::text[]))
       union all
       select 'theme' as kind, id, name, required_level, required_achievement from public.themes
         where active and price = 0 and required_level <= $2
         and (required_achievement is null or required_achievement = any($3::text[]))
       union all
       select 'trail' as kind, id, name, required_level, required_achievement from public.trails
         where active and price = 0 and required_level <= $2
         and (required_achievement is null or required_achievement = any($3::text[]))
     ), ins as (
       insert into public.player_inventory (player_id, item_type, item_id, source)
       select $1, e.kind, e.id,
         case when e.required_achievement is not null then 'achievement' when e.required_level = 1 then 'default' else 'level' end
       from eligible e
       on conflict do nothing
       returning item_type, item_id
     )
     select e.kind, e.id, e.name from ins join eligible e on e.kind = ins.item_type and e.id = ins.item_id`,
    [playerId, level, achievements],
  );
  return rows;
}

export async function getBundle(ctx: Ctx, userId: string) {
  const db = ctx.db;
  const profile = await one<ProfileRow>(db, 'select * from public.profiles where id = $1', [userId]);
  if (!profile) throw new ApiError(404, 'not_found', 'Profile not found');
  const [stats, streak, inventory, achievements, ai, admin] = await Promise.all([
    one<Record<string, unknown>>(db, 'select * from public.player_statistics where player_id = $1', [userId]),
    one<{ current_streak: number; best_streak: number; last_play_date: string | null }>(
      db,
      'select current_streak, best_streak, last_play_date::text as last_play_date from public.daily_streaks where player_id = $1',
      [userId],
    ),
    many<{ item_type: string; item_id: string; source: string; acquired_at: Date }>(
      db,
      'select item_type, item_id, source, acquired_at from public.player_inventory where player_id = $1 order by acquired_at',
      [userId],
    ),
    many<{ achievement_id: string; unlocked_at: Date }>(
      db,
      'select achievement_id, unlocked_at from public.player_achievements where player_id = $1',
      [userId],
    ),
    one<Record<string, unknown>>(
      db,
      'select skill, tier, difficulty, intensity, explanation, insights, runs_analysed, updated_at from public.ai_player_profiles where player_id = $1',
      [userId],
    ),
    one<{ role: string }>(db, 'select role from public.admin_users where user_id = $1', [userId]),
  ]);
  const now = ctx.now();
  const today = now.toISOString().slice(0, 10);
  const last = toDay(streak?.last_play_date);
  // A streak is only "alive" if the player played today or yesterday.
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const streakAlive = last === today || last === yesterday;
  const s = stats ?? {};
  const games = Number(s.games_total ?? 0);
  return {
    profile: {
      id: profile.id,
      displayName: profile.display_name,
      avatarId: profile.avatar_id,
      isGuest: profile.is_guest,
      xp: Number(profile.xp),
      level: profile.level,
      levelProgress: levelProgress(Number(profile.xp)),
      coins: Number(profile.coins),
      selected: { bird: profile.selected_bird, theme: profile.selected_theme, trail: profile.selected_trail },
      settings: { ...DEFAULT_SETTINGS, ...(profile.settings ?? {}) },
      createdAt: toIso(profile.created_at),
    },
    stats: {
      gamesTotal: games,
      pipesTotal: Number(s.pipes_total ?? 0),
      bestScore: Number(s.best_score ?? 0),
      bestByMode: (s.best_by_mode as Record<string, number>) ?? {},
      averageScore: games ? Math.round((Number(s.total_score ?? 0) / games) * 10) / 10 : 0,
      coinsCollectedTotal: Number(s.coins_collected_total ?? 0),
      coinsEarnedTotal: Number(s.coins_earned_total ?? 0),
      totalDurationMs: Number(s.total_duration_ms ?? 0),
      longestRunMs: Number(s.longest_run_ms ?? 0),
      totalFlaps: Number(s.total_flaps ?? 0),
      dailyCompletedTotal: Number(s.daily_completed_total ?? 0),
      dailyPerfectTotal: Number(s.daily_perfect_total ?? 0),
      lastPlayedAt: toIso(s.last_played_at),
    },
    streak: {
      current: streakAlive ? (streak?.current_streak ?? 0) : 0,
      best: streak?.best_streak ?? 0,
      lastPlayDate: last,
      playedToday: last === today,
    },
    inventory: inventory.map((i) => ({ kind: i.item_type, id: i.item_id, source: i.source, acquiredAt: toIso(i.acquired_at) })),
    achievements: achievements.map((a) => ({ id: a.achievement_id, unlockedAt: toIso(a.unlocked_at) })),
    ai: ai
      ? {
          skill: Number(ai.skill),
          tier: ai.tier,
          difficulty: ai.difficulty,
          intensity: Number(ai.intensity),
          explanation: ai.explanation,
          insights: ai.insights,
          runsAnalysed: Number(ai.runs_analysed),
          updatedAt: toIso(ai.updated_at),
        }
      : null,
    isAdmin: !!admin,
    adminRole: admin?.role ?? null,
    serverTime: now.toISOString(),
    resets: { daily: nextDayReset(now).toISOString(), weekly: nextWeekReset(now).toISOString() },
  };
}

const NAME_RE = /^[A-Za-z0-9 _.-]{2,20}$/;
const BLOCKED = ['admin', 'moderator', 'support', 'official'];

export async function updateProfile(
  ctx: Ctx,
  userId: string,
  patch: { displayName?: string; avatarId?: string; settings?: Record<string, unknown> },
) {
  return ctx.db.tx(async (q) => {
    if (patch.displayName !== undefined) {
      const name = patch.displayName.trim().replace(/\s+/g, ' ');
      if (!NAME_RE.test(name)) throw new ApiError(400, 'invalid_name', 'Names are 2-20 letters, numbers, spaces, _ . or -');
      if (BLOCKED.some((b) => name.toLowerCase().includes(b))) throw new ApiError(400, 'invalid_name', 'That name is reserved');
      await q.query('update public.profiles set display_name = $2 where id = $1', [userId, name]);
    }
    if (patch.avatarId !== undefined) {
      const owned = await one(q, `select 1 from public.player_inventory where player_id = $1 and item_type = 'bird' and item_id = $2`, [
        userId,
        patch.avatarId,
      ]);
      if (!owned) throw new ApiError(403, 'not_owned', 'You can only use birds you own as your avatar');
      await q.query('update public.profiles set avatar_id = $2 where id = $1', [userId, patch.avatarId]);
    }
    if (patch.settings !== undefined) {
      const clean: Record<string, unknown> = {};
      for (const [k, def] of Object.entries(DEFAULT_SETTINGS)) {
        const v = patch.settings[k];
        if (v === undefined) continue;
        if (typeof def === 'number' && typeof v === 'number' && Number.isFinite(v)) clean[k] = Math.min(1, Math.max(0, v));
        if (typeof def === 'boolean' && typeof v === 'boolean') clean[k] = v;
      }
      await q.query('update public.profiles set settings = settings || $2::jsonb where id = $1', [userId, json(clean)]);
    }
  });
}
