import { dayKey } from '@flappy/core';
import type { Verifier } from '../auth.js';
import { ApiError, many, one, json, toIso, type Ctx } from './common.js';
import { rebuildPlayerLeaderboards } from './leaderboard.js';
import { grantRewards } from './rewards.js';
import { refreshAiProfile } from './brain.js';

const PRIVATE_TABLES: Array<[string, string]> = [
  ['profiles', 'id'],
  ['player_statistics', 'player_id'],
  ['daily_streaks', 'player_id'],
  ['player_inventory', 'player_id'],
  ['player_achievements', 'player_id'],
  ['player_missions', 'player_id'],
  ['game_sessions', 'player_id'],
  ['game_results', 'player_id'],
  ['level_progress', 'player_id'],
  ['reward_ledger', 'player_id'],
  ['leaderboard_snapshots', 'player_id'],
  ['ai_player_profiles', 'player_id'],
];

/** GDPR-style export of everything we store about the player. */
export async function exportData(ctx: Ctx, userId: string) {
  const out: Record<string, unknown> = { exportedAt: ctx.now().toISOString(), playerId: userId };
  for (const [table, col] of PRIVATE_TABLES) {
    out[table] = await many(ctx.db, `select * from public.${table} where ${col} = $1`, [userId]);
  }
  return out;
}

/** Permanently delete the account and all game data. */
export async function deleteAccount(ctx: Ctx, userId: string) {
  await ctx.db.tx(async (q) => {
    // All private tables cascade from profiles.
    await q.query('delete from public.profiles where id = $1', [userId]);
    await q.query('delete from public.admin_users where user_id = $1', [userId]);
  });
  let authDeleted = false;
  if (ctx.deleteAuthUser) authDeleted = await ctx.deleteAuthUser(userId).catch(() => false);
  return { ok: true, authUserDeleted: authDeleted };
}

/**
 * Merge a guest (anonymous) player's progress into the signed-in account.
 * Requires proof of BOTH identities: the account's JWT (request auth) and a valid guest JWT.
 * A guest can be merged exactly once (merged_guests primary key), and the guest is deleted afterwards.
 */
export async function mergeGuest(ctx: Ctx, accountId: string, guestToken: string, verify: Verifier) {
  let guest;
  try {
    guest = await verify(guestToken);
  } catch {
    throw new ApiError(401, 'invalid_guest_token', 'Guest session is invalid or expired');
  }
  if (!guest.isAnonymous) throw new ApiError(400, 'not_guest', 'Only guest progress can be merged');
  if (guest.id === accountId) throw new ApiError(400, 'same_account', 'This guest is already your account');
  const summary = await ctx.db.tx(async (q) => {
    const done = await one(q, 'select 1 from public.merged_guests where guest_id = $1', [guest.id]);
    if (done) throw new ApiError(409, 'already_merged', 'This guest progress was already merged');
    const g = await one<{ coins: number; xp: number }>(q, 'select coins, xp from public.profiles where id = $1 for update', [guest.id]);
    if (!g) throw new ApiError(404, 'guest_not_found', 'No guest progress found');
    const acc = await one(q, 'select 1 from public.profiles where id = $1 for update', [accountId]);
    if (!acc) throw new ApiError(404, 'not_found', 'Account profile not found');
    const gs = await one<Record<string, unknown>>(q, 'select * from public.player_statistics where player_id = $1', [guest.id]);
    const as = await one<Record<string, unknown>>(q, 'select * from public.player_statistics where player_id = $1 for update', [accountId]);
    const bestByMode: Record<string, number> = { ...((as?.best_by_mode as Record<string, number>) ?? {}) };
    for (const [m, v] of Object.entries((gs?.best_by_mode as Record<string, number>) ?? {})) bestByMode[m] = Math.max(bestByMode[m] ?? 0, Number(v));
    const n = (r: Record<string, unknown> | null, k: string) => Number(r?.[k] ?? 0);
    await q.query(
      `update public.player_statistics set games_total = $2, pipes_total = $3, total_score = $4, coins_collected_total = $5,
         coins_earned_total = $6, best_score = $7, best_by_mode = $8::jsonb, total_duration_ms = $9, longest_run_ms = $10,
         total_flaps = $11, daily_completed_total = $12, daily_perfect_total = $13,
         last_played_at = greatest(last_played_at, $14::timestamptz)
       where player_id = $1`,
      [
        accountId,
        n(as, 'games_total') + n(gs, 'games_total'),
        n(as, 'pipes_total') + n(gs, 'pipes_total'),
        n(as, 'total_score') + n(gs, 'total_score'),
        n(as, 'coins_collected_total') + n(gs, 'coins_collected_total'),
        n(as, 'coins_earned_total'),
        Math.max(n(as, 'best_score'), n(gs, 'best_score')),
        json(bestByMode),
        n(as, 'total_duration_ms') + n(gs, 'total_duration_ms'),
        Math.max(n(as, 'longest_run_ms'), n(gs, 'longest_run_ms')),
        n(as, 'total_flaps') + n(gs, 'total_flaps'),
        n(as, 'daily_completed_total') + n(gs, 'daily_completed_total'),
        n(as, 'daily_perfect_total') + n(gs, 'daily_perfect_total'),
        toIso(gs?.last_played_at) ?? '1970-01-01T00:00:00Z',
      ],
    );
    await q.query(
      `update public.daily_streaks a set best_streak = greatest(a.best_streak, g.best_streak)
       from public.daily_streaks g where a.player_id = $1 and g.player_id = $2`,
      [accountId, guest.id],
    );
    await q.query(
      `insert into public.player_inventory (player_id, item_type, item_id, source)
       select $1, item_type, item_id, 'merge' from public.player_inventory where player_id = $2 on conflict do nothing`,
      [accountId, guest.id],
    );
    await q.query(
      `insert into public.player_achievements (player_id, achievement_id, unlocked_at)
       select $1, achievement_id, unlocked_at from public.player_achievements where player_id = $2 on conflict do nothing`,
      [accountId, guest.id],
    );
    await q.query(
      `insert into public.level_progress (player_id, level, best_points, best_score, stars, attempts, cleared_at, beat_rival_at, updated_at)
       select $1, level, best_points, best_score, stars, attempts, cleared_at, beat_rival_at, updated_at from public.level_progress where player_id = $2
       on conflict (player_id, level) do update set
         best_points = greatest(level_progress.best_points, excluded.best_points),
         best_score = greatest(level_progress.best_score, excluded.best_score),
         stars = greatest(level_progress.stars, excluded.stars),
         attempts = level_progress.attempts + excluded.attempts,
         cleared_at = coalesce(level_progress.cleared_at, excluded.cleared_at),
         beat_rival_at = coalesce(level_progress.beat_rival_at, excluded.beat_rival_at)`,
      [accountId, guest.id],
    );
    // Move run history so analytics and the AI brain see it.
    await q.query('update public.game_sessions set player_id = $1 where player_id = $2', [accountId, guest.id]);
    await q.query('update public.game_results set player_id = $1 where player_id = $2', [accountId, guest.id]);
    await q.query('insert into public.merged_guests (guest_id, into_player_id, summary) values ($1,$2,$3::jsonb)', [
      guest.id,
      accountId,
      json({ coins: Number(g.coins), xp: Number(g.xp), games: n(gs, 'games_total') }),
    ]);
    // The guest's balance already includes its level-up and achievement rewards, so pre-mark those
    // levels as paid on the account; only levels beyond both players' progress pay out again.
    const guestLevel = await one<{ level: number }>(q, 'select level from public.profiles where id = $1', [guest.id]);
    for (let l = 2; l <= (guestLevel?.level ?? 1); l++) {
      await q.query(
        `insert into public.reward_ledger (player_id, source_type, source_key, coins, xp, day_key) values ($1,'level',$2,0,0,$3) on conflict do nothing`,
        [accountId, String(l), dayKey(ctx.now())],
      );
    }
    // Guest balance is transferred through the ledger (unique key per guest => exactly once).
    const settled = await grantRewards(q, accountId, ctx.now(), [
      { type: 'merge', key: guest.id, coins: Number(g.coins), xp: Number(g.xp), label: 'Guest progress merged' },
    ]);
    await q.query('delete from public.profiles where id = $1', [guest.id]);
    await rebuildPlayerLeaderboards(q, accountId);
    return { coins: Number(g.coins), xp: Number(g.xp), games: n(gs, 'games_total'), balance: settled.balance, day: dayKey(ctx.now()) };
  });
  if (ctx.deleteAuthUser) await ctx.deleteAuthUser(guest.id).catch(() => false);
  await refreshAiProfile(ctx, accountId).catch(() => undefined);
  return { ok: true, merged: summary };
}
