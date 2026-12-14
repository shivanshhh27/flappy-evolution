import {
  Rng,
  analysePlayer,
  dayKey,
  hashString,
  isValidMissionTarget,
  missionReward,
  missionTitle,
  nextDayReset,
  nextWeekReset,
  recommendMissionTarget,
  weekKey,
  type MissionTemplate,
  type PlayerAnalysis,
} from '@flappy/core';
import type { Queryable } from '../db.js';
import { ApiError, isUuid, many, one, toIso, type Ctx } from './common.js';

export const MISSIONS_PER_PERIOD = 3;

interface MissionRow {
  id: string;
  period: 'daily' | 'weekly';
  metric: MissionTemplate['metric'];
  mode: string | null;
  title: string;
  min_target: number;
  max_target: number;
  base_coins: number;
  coins_per_unit: number;
  base_xp: number;
  xp_per_unit: number;
  weight: number;
}

const toTemplate = (r: MissionRow): MissionTemplate => ({
  id: r.id,
  period: r.period,
  metric: r.metric,
  mode: r.mode,
  title: r.title,
  minTarget: r.min_target,
  maxTarget: r.max_target,
  baseCoins: r.base_coins,
  coinsPerUnit: Number(r.coins_per_unit),
  baseXp: r.base_xp,
  xpPerUnit: Number(r.xp_per_unit),
  weight: r.weight,
});

export async function loadAnalysis(q: Queryable, userId: string): Promise<PlayerAnalysis> {
  const row = await one<{ analysis: PlayerAnalysis | Record<string, never> }>(q, 'select analysis from public.ai_player_profiles where player_id = $1', [userId]);
  const a = row?.analysis as PlayerAnalysis | undefined;
  return a && typeof a.skill === 'number' ? a : analysePlayer([]);
}

/** Assign this period's missions if missing. Deterministic per player+period; targets chosen by the AI brain within template bounds. */
export async function ensureMissions(q: Queryable, userId: string, now: Date): Promise<void> {
  const keys = { daily: dayKey(now), weekly: weekKey(now) } as const;
  const existing = await many<{ mission_id: string; period_key: string }>(
    q,
    'select mission_id, period_key from public.player_missions where player_id = $1 and period_key = any($2::text[])',
    [userId, [keys.daily, keys.weekly]],
  );
  const templates = (await many<MissionRow>(q, 'select * from public.missions where active and weight > 0')).map(toTemplate);
  let analysis: PlayerAnalysis | null = null;
  for (const period of ['daily', 'weekly'] as const) {
    const key = keys[period];
    const have = existing.filter((e) => e.period_key === key).map((e) => e.mission_id);
    if (have.length >= MISSIONS_PER_PERIOD) continue;
    analysis ??= await loadAnalysis(q, userId);
    const pool = templates.filter((t) => t.period === period && !have.includes(t.id));
    const rng = new Rng(hashString(`${userId}:${key}`));
    const chosen: MissionTemplate[] = [];
    while (chosen.length + have.length < MISSIONS_PER_PERIOD && pool.length) {
      const total = pool.reduce((s, t) => s + t.weight, 0);
      let r = rng.next() * total;
      let idx = 0;
      for (; idx < pool.length - 1; idx++) {
        r -= pool[idx]!.weight;
        if (r < 0) break;
      }
      chosen.push(pool.splice(idx, 1)[0]!);
    }
    for (const t of chosen) {
      const target = recommendMissionTarget(t, analysis);
      if (!isValidMissionTarget(t, target)) continue; // never persist an out-of-bounds target
      const reward = missionReward(t, target);
      await q.query(
        `insert into public.player_missions (player_id, mission_id, period, period_key, title, target, reward_coins, reward_xp)
         values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
        [userId, t.id, period, key, missionTitle(t.title, target), target, reward.coins, reward.xp],
      );
    }
  }
}

function present(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    missionId: r.mission_id as string,
    period: r.period as string,
    periodKey: r.period_key as string,
    title: r.title as string,
    target: Number(r.target),
    progress: Number(r.progress),
    rewardCoins: Number(r.reward_coins),
    rewardXp: Number(r.reward_xp),
    completedAt: toIso(r.completed_at),
    claimedAt: toIso(r.claimed_at),
  };
}

export async function listMissions(ctx: Ctx, userId: string) {
  const now = ctx.now();
  await ctx.db.tx((q) => ensureMissions(q, userId, now));
  const rows = await many<Record<string, unknown>>(
    ctx.db,
    `select pm.*, m.metric, m.mode from public.player_missions pm join public.missions m on m.id = pm.mission_id
     where pm.player_id = $1 and pm.period_key = any($2::text[]) order by pm.period, pm.created_at`,
    [userId, [dayKey(now), weekKey(now)]],
  );
  return {
    daily: rows.filter((r) => r.period === 'daily').map((r) => ({ ...present(r), metric: r.metric, mode: r.mode })),
    weekly: rows.filter((r) => r.period === 'weekly').map((r) => ({ ...present(r), metric: r.metric, mode: r.mode })),
    resets: { daily: nextDayReset(now).toISOString(), weekly: nextWeekReset(now).toISOString() },
    timezone: 'UTC',
  };
}

export interface RunMissionFacts {
  mode: string;
  score: number;
  coinValue: number;
  durationMs: number;
  countsAsRun: boolean;
  firstRunToday: boolean;
  firstDailyFinishToday: boolean;
}

/** Advance mission progress from a verified run (inside the submit transaction). */
export async function applyRunToMissions(q: Queryable, userId: string, now: Date, f: RunMissionFacts) {
  await ensureMissions(q, userId, now);
  const rows = await many<Record<string, unknown>>(
    q,
    `select pm.id, pm.title, pm.target, pm.progress, pm.period, m.metric, m.mode from public.player_missions pm
     join public.missions m on m.id = pm.mission_id
     where pm.player_id = $1 and pm.period_key = any($2::text[]) and pm.completed_at is null
     for update of pm`,
    [userId, [dayKey(now), weekKey(now)]],
  );
  const changes: Array<{ id: string; title: string; progress: number; target: number; completed: boolean }> = [];
  for (const r of rows) {
    const mode = r.mode as string | null;
    if (mode && mode !== f.mode) continue;
    const before = Number(r.progress);
    const target = Number(r.target);
    let next = before;
    switch (r.metric) {
      case 'pipes': next = before + f.score; break;
      case 'coins': next = before + f.coinValue; break;
      case 'runs': next = before + (f.countsAsRun ? 1 : 0); break;
      case 'score_single': next = Math.max(before, f.score); break;
      case 'survive_single': next = Math.max(before, Math.floor(f.durationMs / 1000)); break;
      case 'daily_finish': next = before + (f.firstDailyFinishToday ? 1 : 0); break;
      case 'days_played': next = before + (f.firstRunToday ? 1 : 0); break;
    }
    next = Math.min(next, target);
    if (next === before) continue;
    const completed = next >= target;
    await q.query(
      `update public.player_missions set progress = $2, completed_at = case when $3 then now() else completed_at end where id = $1`,
      [r.id, next, completed],
    );
    changes.push({ id: r.id as string, title: r.title as string, progress: next, target, completed });
  }
  return changes;
}

/** Claim a completed mission. Row lock + claimed_at check + unique ledger key => exactly-once reward. */
export async function claimMission(ctx: Ctx, userId: string, missionId: string) {
  if (!isUuid(missionId)) throw new ApiError(400, 'invalid_id', 'Invalid mission id');
  const { grantRewards } = await import('./rewards.js');
  return ctx.db.tx(async (q) => {
    const m = await one<Record<string, unknown>>(q, 'select * from public.player_missions where id = $1 and player_id = $2 for update', [missionId, userId]);
    if (!m) throw new ApiError(404, 'not_found', 'Mission not found');
    if (!m.completed_at) throw new ApiError(409, 'not_completed', 'Mission is not completed yet');
    if (m.claimed_at) throw new ApiError(409, 'already_claimed', 'Reward already claimed');
    await q.query('update public.player_missions set claimed_at = now() where id = $1', [missionId]);
    const result = await grantRewards(q, userId, ctx.now(), [
      { type: 'mission', key: missionId, coins: Number(m.reward_coins), xp: Number(m.reward_xp), label: m.title as string },
    ]);
    return { ok: true, ...result };
  });
}
