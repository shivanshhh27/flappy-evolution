/**
 * Reward settlement. Every coin/XP grant is written to reward_ledger with a unique
 * (player, source_type, source_key) - a duplicate grant is a no-op at the database level.
 * Level-ups, achievements and cosmetic unlocks cascade from the same transaction.
 */
import { dayKey, levelForXp, levelUpCoins } from '@flappy/core';
import type { Queryable } from '../db.js';
import { many, one } from './common.js';
import { grantEligibleCosmetics } from './player.js';

export type GrantType = 'run' | 'streak' | 'level' | 'achievement' | 'mission' | 'daily_finish' | 'merge' | 'admin' | 'level_clear';

export interface Grant {
  type: GrantType;
  key: string;
  coins: number;
  xp: number;
  label: string;
}

export interface SettleResult {
  granted: Array<{ label: string; coins: number; xp: number; type: GrantType }>;
  coins: number;
  xp: number;
  levelBefore: number;
  levelAfter: number;
  balance: { coins: number; xp: number; level: number };
  achievements: Array<{ id: string; name: string; rewardCoins: number; rewardXp: number }>;
  unlocks: Array<{ kind: string; id: string; name: string }>;
}

async function insertGrant(q: Queryable, userId: string, day: string, g: Grant): Promise<boolean> {
  if (g.coins === 0 && g.xp === 0 && g.type !== 'run') return false;
  const r = await q.query(
    `insert into public.reward_ledger (player_id, source_type, source_key, coins, xp, day_key)
     values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id`,
    [userId, g.type, g.key, g.coins, g.xp, day],
  );
  return r.rows.length > 0;
}

export async function evaluateAchievements(q: Queryable, userId: string) {
  const s = await one<Record<string, unknown>>(
    q,
    `select s.games_total, s.pipes_total, s.coins_collected_total, s.best_score, coalesce((s.best_by_mode->>'hardcore')::int, 0) as best_score_hardcore,
            s.longest_run_ms, s.daily_completed_total, s.daily_perfect_total, d.best_streak as streak_best, p.level
     from public.player_statistics s join public.daily_streaks d on d.player_id = s.player_id join public.profiles p on p.id = s.player_id
     where s.player_id = $1`,
    [userId],
  );
  if (!s) return [];
  const defs = await many<{ id: string; name: string; metric: string; threshold: number; reward_coins: number; reward_xp: number }>(
    q,
    `select a.id, a.name, a.metric, a.threshold, a.reward_coins, a.reward_xp from public.achievements a
     where a.active and not exists (select 1 from public.player_achievements pa where pa.player_id = $1 and pa.achievement_id = a.id)`,
    [userId],
  );
  const unlocked: typeof defs = [];
  for (const d of defs) {
    if (Number(s[d.metric] ?? 0) >= Number(d.threshold)) {
      const r = await q.query(
        'insert into public.player_achievements (player_id, achievement_id) values ($1,$2) on conflict do nothing returning achievement_id',
        [userId, d.id],
      );
      if (r.rows.length) unlocked.push(d);
    }
  }
  return unlocked;
}

export async function grantRewards(q: Queryable, userId: string, now: Date, grants: Grant[]): Promise<SettleResult> {
  const day = dayKey(now);
  const p0 = await one<{ coins: number; xp: number; level: number }>(q, 'select coins, xp, level from public.profiles where id = $1 for update', [userId]);
  if (!p0) throw new Error('profile missing');
  const result: SettleResult = {
    granted: [],
    coins: 0,
    xp: 0,
    levelBefore: p0.level,
    levelAfter: p0.level,
    balance: { coins: Number(p0.coins), xp: Number(p0.xp), level: p0.level },
    achievements: [],
    unlocks: [],
  };
  let xp = Number(p0.xp);
  let level = p0.level;
  let queue = grants.slice();
  for (let round = 0; round < 6 && queue.length; round++) {
    for (const g of queue) {
      if (await insertGrant(q, userId, day, g)) {
        result.coins += g.coins;
        result.xp += g.xp;
        xp += g.xp;
        if (g.coins !== 0 || g.xp !== 0) result.granted.push({ label: g.label, coins: g.coins, xp: g.xp, type: g.type });
      }
    }
    queue = [];
    const newLevel = levelForXp(xp);
    await q.query('update public.profiles set level = $2, xp = $3 where id = $1', [userId, newLevel, xp]);
    for (let l = level + 1; l <= newLevel; l++) {
      queue.push({ type: 'level', key: String(l), coins: levelUpCoins(l), xp: 0, label: `Reached level ${l}` });
    }
    level = Math.max(level, newLevel);
    const ach = await evaluateAchievements(q, userId);
    for (const a of ach) {
      result.achievements.push({ id: a.id, name: a.name, rewardCoins: a.reward_coins, rewardXp: a.reward_xp });
      queue.push({ type: 'achievement', key: a.id, coins: a.reward_coins, xp: a.reward_xp, label: `Achievement: ${a.name}` });
    }
  }
  const upd = await one<{ coins: number; xp: number; level: number }>(
    q,
    'update public.profiles set coins = coins + $2 where id = $1 returning coins, xp, level',
    [userId, result.coins],
  );
  const positive = result.granted.filter((g) => g.coins > 0).reduce((s, g) => s + g.coins, 0);
  if (positive) await q.query('update public.player_statistics set coins_earned_total = coins_earned_total + $2 where player_id = $1', [userId, positive]);
  result.levelAfter = level;
  result.balance = { coins: Number(upd!.coins), xp: Number(upd!.xp), level: upd!.level };
  const owned = await many<{ achievement_id: string }>(q, 'select achievement_id from public.player_achievements where player_id = $1', [userId]);
  result.unlocks = await grantEligibleCosmetics(q, userId, level, owned.map((o) => o.achievement_id));
  return result;
}
