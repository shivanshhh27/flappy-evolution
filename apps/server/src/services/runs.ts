/**
 * Run lifecycle:
 *   start  -> server picks the seed + config, stores a session (idempotent per client key)
 *   submit -> server re-simulates the replay; the replay's result is the only truth.
 *             Rewards, stats, missions, streaks, achievements and leaderboards are then
 *             applied in ONE transaction. Re-submitting returns the stored response.
 */
import { randomInt } from 'node:crypto';
import {
  MODE_IDS,
  MIN_REWARDED_RUN_MS,
  applyDailyCap,
  buildModeConfig,
  clampDifficulty,
  computeRunRewards,
  dailyChallengeFor,
  dailyConfig,
  dailyStars,
  dayKey,
  decodeFlaps,
  previousDayKey,
  streakBonus,
  verifyReplay,
  weekKey,
  LEVEL_COUNT,
  describeRival,
  levelConfig,
  levelDef,
  versusRivalSkill,
  VERSUS_DIFFICULTIES,
  type VersusDifficulty,
  type DifficultyParams,
  type ModeConfig,
  type ModeId,
  type RunSummary,
} from '@flappy/core';
import type { Queryable } from '../db.js';
import { ApiError, isUuid, json, many, one, toDay, toIso, type Ctx } from './common.js';
import { applyRunToMissions } from './missions.js';
import { grantRewards, type Grant } from './rewards.js';
import { upsertLeaderboards } from './leaderboard.js';
import { buildCoachTip, refreshAiProfile } from './brain.js';
import { applyDuel, judgeDuel, playerSkill, unlockedUpTo, type DuelOutcome } from './levels.js';

export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const SUSPICIOUS_FLAGS = new Set(['too_fast', 'score_claim_exceeds_replay', 'robotic_timing', 'outlier']);

export async function startRun(
  ctx: Ctx,
  userId: string,
  body: { mode: string; idempotencyKey: string; level?: number; rival?: string },
) {
  const mode = body.mode as ModeId;
  if (!MODE_IDS.includes(mode)) throw new ApiError(400, 'invalid_mode', 'Unknown game mode');
  let level: number | null = null;
  if (mode === 'story') {
    level = Number(body.level);
    if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) throw new ApiError(400, 'invalid_level', 'Unknown level');
  }
  const versusDifficulty: VersusDifficulty = body.rival && body.rival in VERSUS_DIFFICULTIES ? (body.rival as VersusDifficulty) : 'matched';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(body.idempotencyKey)) throw new ApiError(400, 'invalid_key', 'Invalid idempotency key');
  const now = ctx.now();

  const existing = await one<Record<string, unknown>>(
    ctx.db,
    'select * from public.game_sessions where player_id = $1 and idempotency_key = $2',
    [userId, body.idempotencyKey],
  );
  if (existing) return presentSession(existing, null);
  if (level !== null && level > (await unlockedUpTo(ctx.db, userId))) {
    throw new ApiError(403, 'level_locked', `Clear level ${level - 1} to unlock this level`);
  }

  const recent = await one<{ minute: number; day: number }>(
    ctx.db,
    `select count(*) filter (where started_at > $2::timestamptz - interval '1 minute')::int as minute,
            count(*) filter (where started_at >= $3::timestamptz)::int as day
     from public.game_sessions where player_id = $1 and started_at >= $3::timestamptz - interval '1 minute'`,
    [userId, now.toISOString(), `${dayKey(now)}T00:00:00Z`],
  );
  if ((recent?.minute ?? 0) >= ctx.env.runsPerMinute) throw new ApiError(429, 'rate_limited', 'Too many runs started - take a breather and try again in a moment');
  if ((recent?.day ?? 0) >= ctx.env.runsPerDay) throw new ApiError(429, 'daily_limit', 'Daily run limit reached. Come back tomorrow!');

  const cfgRow = await one<{ overrides: Record<string, unknown>; enabled: boolean }>(ctx.db, 'select overrides, enabled from public.game_config where mode = $1', [mode]);
  if (cfgRow && !cfgRow.enabled) throw new ApiError(403, 'mode_disabled', 'This mode is temporarily disabled');
  const overrides = cfgRow?.overrides ?? {};

  let seed: number;
  let config: ModeConfig;
  let difficulty: DifficultyParams | null = null;
  let explanation: string[] | null = null;
  let daily: ReturnType<typeof dailyChallengeFor> | null = null;
  if (mode === 'daily') {
    daily = dailyChallengeFor(dayKey(now));
    seed = daily.seed;
    config = dailyConfig(daily, overrides);
  } else if (mode === 'story' || mode === 'versus') {
    seed = randomInt(0, 2 ** 32 - 1);
    const skill = await playerSkill(ctx.db, userId);
    if (mode === 'story') {
      config = levelConfig(level!, skill);
      const def = levelDef(level!)!;
      explanation = [
        skill === null
          ? `CIRRUS flies at this level's standard strength until the AI Game Brain has seen a few of your runs.`
          : `CIRRUS adapted to your skill (${skill}/100): strength ${Math.round(config.rival!.skill * 100)}% (level standard ${Math.round(def.rivalSkill * 100)}%, up to 12 points sharper, at most 4 points easier).`,
        describeRival(config.rival!.skill),
      ];
    } else {
      config = buildModeConfig('versus', overrides);
      config.rival = { ...(config.rival ?? { name: 'CIRRUS', bird: 'robo', skill: 0.5 }), skill: versusRivalSkill(skill, versusDifficulty) };
      explanation = [
        `${versusDifficulty === 'matched' ? 'Matched to' : versusDifficulty === 'easy' ? 'A little below' : 'A step above'} your skill${skill === null ? ' (new player estimate)' : ` (${skill}/100)`}: CIRRUS strength ${Math.round(config.rival.skill * 100)}%.`,
        describeRival(config.rival.skill),
      ];
    }
  } else {
    seed = randomInt(0, 2 ** 32 - 1);
    if (mode === 'adaptive') {
      const ai = await one<{ difficulty: Partial<DifficultyParams>; explanation: string[] }>(
        ctx.db,
        'select difficulty, explanation from public.ai_player_profiles where player_id = $1',
        [userId],
      );
      difficulty = clampDifficulty(ai?.difficulty ?? {});
      explanation = Array.isArray(ai?.explanation) && ai!.explanation.length ? ai!.explanation : ['Evolve starts at standard difficulty until you have a few runs.'];
    }
    config = buildModeConfig(mode, overrides, difficulty ?? undefined);
  }
  const row = await one<Record<string, unknown>>(
    ctx.db,
    `insert into public.game_sessions (player_id, mode, seed, config, difficulty, daily_key, idempotency_key, started_at, level)
     values ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9)
     on conflict (player_id, idempotency_key) do update set idempotency_key = excluded.idempotency_key
     returning *`,
    [userId, mode, seed, json(config), difficulty ? json(difficulty) : null, daily?.day ?? null, body.idempotencyKey, now.toISOString(), level],
  );
  return presentSession(row!, explanation);
}

function presentSession(r: Record<string, unknown>, explanation: string[] | null) {
  const daily = r.daily_key ? dailyChallengeFor(r.daily_key as string) : null;
  return {
    sessionId: r.id as string,
    mode: r.mode as string,
    seed: Number(r.seed),
    config: r.config as ModeConfig,
    difficulty: (r.difficulty as DifficultyParams | null) ?? null,
    explanation,
    status: r.status as string,
    startedAt: toIso(r.started_at),
    level: r.level === null || r.level === undefined ? null : Number(r.level),
    daily: daily ? { day: daily.day, name: daily.name, courseLength: daily.courseLength, objectives: daily.objectives } : null,
  };
}

export interface SubmitBody {
  sessionId: string;
  flaps: number[];
  endFrame: number;
  clientEnd: 'death' | 'finish' | 'quit';
  clientScore: number;
  clientCoins: number;
}

export async function submitRun(ctx: Ctx, userId: string, body: SubmitBody) {
  if (!isUuid(body.sessionId)) throw new ApiError(400, 'invalid_session', 'Invalid session id');
  const session = await one<Record<string, unknown>>(ctx.db, 'select * from public.game_sessions where id = $1 and player_id = $2', [body.sessionId, userId]);
  if (!session) throw new ApiError(404, 'session_not_found', 'Run session not found');
  if (session.status === 'completed') return storedResponse(ctx, body.sessionId);
  if (session.status === 'rejected') throw new ApiError(422, 'invalid_replay', 'This run was rejected');
  if (session.status === 'expired') throw new ApiError(410, 'session_expired', 'This run session expired');
  const startedAt = new Date(toIso(session.started_at)!);
  const now = ctx.now();
  if (now.getTime() - startedAt.getTime() > SESSION_TTL_MS) {
    await ctx.db.query(`update public.game_sessions set status = 'expired' where id = $1 and status = 'started'`, [body.sessionId]);
    throw new ApiError(410, 'session_expired', 'This run session expired');
  }

  // --- Verify the replay (CPU only, outside the transaction) ---
  const config = session.config as ModeConfig;
  const flapFrames = decodeFlaps(body.flaps);
  const verdict = verifyReplay(config, Number(session.seed), {
    flapFrames,
    endFrame: body.endFrame,
    clientEnd: body.clientEnd,
    clientScore: body.clientScore,
    clientCoins: body.clientCoins,
  });
  if (!verdict.ok) {
    await ctx.db.query(`update public.game_sessions set status = 'rejected', completed_at = now() where id = $1 and status = 'started'`, [body.sessionId]);
    throw new ApiError(422, 'invalid_replay', `Run could not be verified: ${verdict.error}`);
  }
  const summary = verdict.summary;
  const flags: string[] = [];
  const elapsed = now.getTime() - startedAt.getTime();
  if (elapsed < summary.durationMs * 0.9 - 1500) flags.push('too_fast');
  if (verdict.mismatch.length) flags.push('desync');
  if (body.clientScore > summary.score) flags.push('score_claim_exceeds_replay');
  if (summary.flaps >= 40 && summary.flapIntervalStd < 0.35) flags.push('robotic_timing');
  // Duels: re-fly the deterministic AI rival on the same course to decide the winner.
  const outcome = judgeDuel(config, Number(session.seed), summary);
  const sessionLevel = session.level === null || session.level === undefined ? null : Number(session.level);

  const response = await ctx.db.tx(async (q) => {
    const s = await one<{ status: string }>(q, 'select status from public.game_sessions where id = $1 for update', [body.sessionId]);
    if (s?.status === 'completed') return null; // concurrent duplicate - fall through to stored response
    const stats = await one<{ best_by_mode: Record<string, number>; best_score: number }>(
      q,
      'select best_by_mode, best_score from public.player_statistics where player_id = $1 for update',
      [userId],
    );
    const prevModeBest = Number(stats?.best_by_mode?.[summary.mode] ?? 0);
    if (summary.score >= 60 && summary.score > prevModeBest * 3 + 30) flags.push('outlier');
    const status = flags.some((f) => SUSPICIOUS_FLAGS.has(f)) ? 'suspicious' : 'valid';
    const daily = session.daily_key ? dailyChallengeFor(session.daily_key as string) : null;
    const stars = daily ? dailyStars(daily, summary).filter(Boolean).length : (outcome?.stars ?? null);
    const rewards = computeRunRewards(summary.mode as ModeId, summary, prevModeBest, config.pipeCoinMultiplier);

    const res = await one<{ id: string }>(
      q,
      `insert into public.game_results (session_id, player_id, mode, score, coins_collected, coin_value, flaps, duration_ms, frames, end_reason,
         completed, death_pipe_index, death_offset, stars, telemetry, new_best, status, flags, day_key, week_key, pending_rewards, created_at,
         level, lives_lost, outcome)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18::text[],$19,$20,$21::jsonb,$22,$23,$24,$25::jsonb) returning id`,
      [
        body.sessionId, userId, summary.mode, summary.score, summary.coinsCollected, summary.coinValue, summary.flaps, summary.durationMs,
        summary.frames, summary.endReason, summary.completed, summary.deathPipeIndex, summary.deathOffset, stars,
        json(telemetryOf(summary, verdict.mismatch)), rewards.newBest && status === 'valid', status, flags, dayKey(now), weekKey(now),
        json({ pipeCoins: rewards.pipeCoins, pickupCoins: rewards.pickupCoins, bonusCoins: rewards.bonusCoins, xp: rewards.xp }),
        now.toISOString(),
        sessionLevel,
        summary.livesLost ?? 0,
        outcome ? json(outcome) : null,
      ],
    );
    await q.query(`update public.game_sessions set status = 'completed', completed_at = $2 where id = $1`, [body.sessionId, now.toISOString()]);

    let applied: Awaited<ReturnType<typeof applyVerifiedRun>> | null = null;
    if (status === 'valid') {
      applied = await applyVerifiedRun(q, userId, now, res!.id, body.sessionId, summary, config, session.daily_key as string | null, { level: sessionLevel, outcome });
    }
    const profile = await one<{ coins: number; xp: number; level: number; settings: Record<string, unknown> }>(
      q,
      'select coins, xp, level, settings from public.profiles where id = $1',
      [userId],
    );
    return {
      resultId: res!.id,
      sessionId: body.sessionId,
      status,
      reviewMessage: status === 'suspicious' ? 'This run has been sent for a quick review. Rewards and ranking are on hold until it is approved.' : null,
      mode: summary.mode,
      score: summary.score,
      coinsCollected: summary.coinsCollected,
      coinValue: summary.coinValue,
      durationMs: summary.durationMs,
      flaps: summary.flaps,
      endReason: summary.endReason,
      completed: summary.completed,
      stars,
      starObjectives: daily ? dailyStars(daily, summary) : null,
      storyLevel: sessionLevel,
      livesLost: summary.livesLost ?? 0,
      livesLeft: summary.livesLeft ?? 0,
      outcome,
      nextLevelUnlocked: applied?.nextLevelUnlocked ?? null,
      newBest: !!applied?.newBest,
      previousBest: prevModeBest,
      rewards: applied?.rewards ?? { coins: 0, xp: 0, granted: [], capped: false, notes: [] },
      level: applied?.level ?? { before: profile!.level, after: profile!.level },
      achievements: applied?.achievements ?? [],
      unlocks: applied?.unlocks ?? [],
      missions: applied?.missions ?? [],
      streak: applied?.streak ?? null,
      balance: { coins: Number(profile!.coins), xp: Number(profile!.xp), level: profile!.level },
      coachTip: null as null | { tip: string; basis: string; polished: boolean },
      coachEnabled: (profile!.settings?.aiCoach ?? true) !== false,
      _prevModeBest: prevModeBest,
    };
  });
  if (!response) return storedResponse(ctx, body.sessionId);

  // --- AI brain (after commit): coach tip from measured data, then refresh the profile ---
  if (response.coachEnabled && response.status === 'valid') {
    const ai = await one<{ analysis: { recentAverage?: number } }>(ctx.db, 'select analysis from public.ai_player_profiles where player_id = $1', [userId]);
    response.coachTip = await buildCoachTip(ctx, userId, {
      score: summary.score,
      previousBest: response._prevModeBest,
      endReason: summary.endReason,
      deathPipeIndex: summary.deathPipeIndex,
      deathOffset: summary.deathOffset,
      entryOffsets: summary.entryOffsets,
      flapIntervalStd: summary.flapIntervalStd,
      durationMs: summary.durationMs,
      recentAverage: typeof ai?.analysis?.recentAverage === 'number' ? ai.analysis.recentAverage : null,
      mode: summary.mode,
    }).catch(() => null);
  }
  const { _prevModeBest, ...out } = response;
  void _prevModeBest;
  await ctx.db.query('update public.game_results set response = $2::jsonb, coach_tip = $3 where id = $1', [out.resultId, json(out), out.coachTip?.tip ?? null]);
  if (out.status === 'valid') await refreshAiProfile(ctx, userId).catch((e) => console.warn('[brain] refresh failed', e));
  return out;
}

function telemetryOf(s: RunSummary, mismatch: string[]) {
  return {
    entryOffsets: s.entryOffsets,
    flapIntervalMean: s.flapIntervalMean,
    flapIntervalStd: s.flapIntervalStd,
    maxSpeed: s.maxSpeed,
    phasesSeen: s.phasesSeen,
    mismatch,
  };
}

async function storedResponse(ctx: Ctx, sessionId: string) {
  const r = await one<{ response: Record<string, unknown> | null; id: string }>(ctx.db, 'select id, response from public.game_results where session_id = $1', [sessionId]);
  if (!r) throw new ApiError(409, 'in_progress', 'Run is being processed, retry shortly');
  if (!r.response) throw new ApiError(409, 'in_progress', 'Run is being processed, retry shortly');
  return { ...r.response, duplicate: true };
}

/**
 * Apply a verified run's effects: stats, streak, rewards (capped), missions, achievements, leaderboards.
 * Used at submit for valid runs and by admins when approving a suspicious run.
 */
export async function applyVerifiedRun(
  q: Queryable,
  userId: string,
  now: Date,
  resultId: string,
  sessionId: string,
  summary: Pick<RunSummary, 'mode' | 'score' | 'coinValue' | 'durationMs' | 'flaps' | 'completed'> & { livesLost?: number },
  config: Pick<ModeConfig, 'pipeCoinMultiplier'>,
  dailyKeyForRun: string | null,
  duel: { level: number | null; outcome: DuelOutcome | null } = { level: null, outcome: null },
) {
  const day = dayKey(now);
  const grants: Grant[] = [];
  const stats = await one<{ best_by_mode: Record<string, number>; best_score: number }>(
    q,
    'select best_by_mode, best_score from public.player_statistics where player_id = $1 for update',
    [userId],
  );
  const prevModeBest = Number(stats?.best_by_mode?.[summary.mode] ?? 0);
  const rewards = computeRunRewards(summary.mode as ModeId, summary, prevModeBest, config.pipeCoinMultiplier);
  const countsAsRun = summary.durationMs >= MIN_REWARDED_RUN_MS;

  // Streak (UTC days)
  const streak = await one<{ current_streak: number; best_streak: number; last_play_date: string | null }>(
    q,
    'select current_streak, best_streak, last_play_date::text as last_play_date from public.daily_streaks where player_id = $1 for update',
    [userId],
  );
  const last = toDay(streak?.last_play_date);
  // String compare works for YYYY-MM-DD; an older (e.g. admin-approved) run never moves the streak backwards.
  const firstRunToday = countsAsRun && (last === null || day > last);
  let current = streak?.current_streak ?? 0;
  let best = streak?.best_streak ?? 0;
  if (firstRunToday) {
    current = last === previousDayKey(day) ? current + 1 : 1;
    best = Math.max(best, current);
    await q.query('update public.daily_streaks set current_streak = $2, best_streak = $3, last_play_date = $4::date where player_id = $1', [userId, current, best, day]);
  }

  // Daily challenge: first completion of the day / first perfect of the day
  let firstDailyFinishToday = false;
  let firstPerfectToday = false;
  let nextLevelUnlocked: number | null = null;
  if (duel.outcome) {
    const d = await applyDuel(q, userId, now, summary.mode, duel.level, duel.outcome);
    grants.push(...d.grants);
    nextLevelUnlocked = d.nextLevelUnlocked;
  }
  if (summary.mode === 'daily' && summary.completed && dailyKeyForRun) {
    const ch = dailyChallengeFor(dailyKeyForRun);
    const stars = dailyStars(ch, summary).filter(Boolean).length;
    const f = await q.query(
      `select 1 from public.reward_ledger where player_id = $1 and source_type = 'daily_finish' and source_key = $2`,
      [userId, dailyKeyForRun],
    );
    firstDailyFinishToday = f.rows.length === 0;
    grants.push({ type: 'daily_finish', key: dailyKeyForRun, coins: 50, xp: 40, label: 'Daily Challenge complete' });
    if (stars === 3) {
      const p = await q.query(`select 1 from public.reward_ledger where player_id = $1 and source_type = 'daily_finish' and source_key = $2`, [
        userId,
        `${dailyKeyForRun}:perfect`,
      ]);
      firstPerfectToday = p.rows.length === 0;
      grants.push({ type: 'daily_finish', key: `${dailyKeyForRun}:perfect`, coins: 40, xp: 40, label: 'Three-star Daily!' });
    }
  }

  // Stats
  const bestByMode = { ...(stats?.best_by_mode ?? {}) };
  if (summary.score > (bestByMode[summary.mode] ?? 0)) bestByMode[summary.mode] = summary.score;
  await q.query(
    `update public.player_statistics set
       games_total = games_total + 1, pipes_total = pipes_total + $2, total_score = total_score + $2,
       coins_collected_total = coins_collected_total + $3, best_score = greatest(best_score, $2), best_by_mode = $4::jsonb,
       total_duration_ms = total_duration_ms + $5, longest_run_ms = greatest(longest_run_ms, $5), total_flaps = total_flaps + $6,
       daily_completed_total = daily_completed_total + $7, daily_perfect_total = daily_perfect_total + $8, last_played_at = $9
     where player_id = $1`,
    [userId, summary.score, summary.coinValue, json(bestByMode), summary.durationMs, summary.flaps, firstDailyFinishToday ? 1 : 0, firstPerfectToday ? 1 : 0, now.toISOString()],
  );

  // Run rewards with the daily anti-farming cap
  const today = await one<{ coins: number; xp: number }>(
    q,
    `select coalesce(sum(coins),0)::int as coins, coalesce(sum(xp),0)::int as xp from public.reward_ledger
     where player_id = $1 and day_key = $2 and source_type = 'run'`,
    [userId, day],
  );
  const capped = applyDailyCap(rewards, Number(today?.coins ?? 0), Number(today?.xp ?? 0));
  const notes = [...rewards.reasons];
  if (capped.capped) notes.push('Daily run reward cap reached - missions and achievements still pay out.');
  grants.unshift({ type: 'run', key: sessionId, coins: capped.coins, xp: capped.xp, label: `Run: ${summary.score} pipe${summary.score === 1 ? '' : 's'}` });
  let streakBonusInfo: { coins: number; xp: number } | null = null;
  if (firstRunToday) {
    streakBonusInfo = streakBonus(current);
    grants.push({ type: 'streak', key: day, coins: streakBonusInfo.coins, xp: streakBonusInfo.xp, label: `Day ${current} streak bonus` });
  }

  const missions = await applyRunToMissions(q, userId, now, {
    mode: summary.mode,
    score: summary.score,
    coinValue: summary.coinValue,
    durationMs: summary.durationMs,
    countsAsRun,
    firstRunToday,
    firstDailyFinishToday,
  });
  const settled = await grantRewards(q, userId, now, grants);
  await upsertLeaderboards(q, userId, summary.mode, summary.score, resultId, now);
  await q.query('update public.game_results set coins_awarded = $2, xp_awarded = $3, new_best = $4 where id = $1', [
    resultId,
    Math.max(0, settled.coins),
    Math.max(0, settled.xp),
    rewards.newBest,
  ]);
  return {
    newBest: rewards.newBest,
    rewards: { coins: settled.coins, xp: settled.xp, granted: settled.granted, capped: capped.capped, notes },
    level: { before: settled.levelBefore, after: settled.levelAfter },
    achievements: settled.achievements,
    unlocks: settled.unlocks,
    missions,
    streak: { current, best, bonus: streakBonusInfo },
    nextLevelUnlocked,
  };
}

export async function getHistory(ctx: Ctx, userId: string, opts: { before?: string; limit: number; mode?: string }) {
  const limit = Math.min(50, Math.max(1, opts.limit));
  const params: unknown[] = [userId, limit];
  let where = 'player_id = $1';
  if (opts.before) {
    params.push(opts.before);
    where += ` and created_at < $${params.length}::timestamptz`;
  }
  if (opts.mode && MODE_IDS.includes(opts.mode as ModeId)) {
    params.push(opts.mode);
    where += ` and mode = $${params.length}`;
  }
  const rows = await many<Record<string, unknown>>(
    ctx.db,
    `select id, mode, score, coin_value, coins_collected, duration_ms, end_reason, completed, stars, coins_awarded, xp_awarded,
            new_best, status, coach_tip, created_at, response->'rewards'->>'coins' as reward_coins, response->'rewards'->>'xp' as reward_xp
     from public.game_results where ${where} order by created_at desc limit $2`,
    params,
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      mode: r.mode,
      score: Number(r.score),
      coinValue: Number(r.coin_value),
      durationMs: Number(r.duration_ms),
      endReason: r.end_reason,
      completed: !!r.completed,
      stars: r.stars === null ? null : Number(r.stars),
      newBest: !!r.new_best,
      status: r.status,
      coachTip: r.coach_tip,
      rewardCoins: Number(r.reward_coins ?? 0),
      rewardXp: Number(r.reward_xp ?? 0),
      createdAt: toIso(r.created_at),
    })),
    nextCursor: rows.length === limit ? toIso(rows[rows.length - 1]!.created_at) : null,
  };
}
