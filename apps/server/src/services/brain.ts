/**
 * AI Game Brain service: turns stored, verified results into an analysis,
 * adaptive difficulty and insights (persisted in ai_player_profiles).
 * Runs after a run is submitted - never during gameplay.
 */
import { adaptiveDifficulty, analysePlayer, clampDifficulty, coachTip, type DifficultyParams, type RunRecord } from '@flappy/core';
import { json, many, one, toIso, type Ctx } from './common.js';

const ANALYSED_MODES = ['classic', 'adaptive', 'coin_rush', 'daily'];

export async function loadRunRecords(ctx: Ctx, userId: string, limit = 50): Promise<RunRecord[]> {
  const rows = await many<Record<string, unknown>>(
    ctx.db,
    `select mode, score, duration_ms, coin_value, flaps, end_reason, death_pipe_index, death_offset, telemetry, completed, created_at
     from public.game_results where player_id = $1 and status = 'valid' and mode = any($2::text[])
     order by created_at desc limit $3`,
    [userId, ANALYSED_MODES, limit],
  );
  return rows.map((r) => {
    const t = (r.telemetry ?? {}) as Record<string, unknown>;
    return {
      mode: r.mode as string,
      score: Number(r.score),
      durationMs: Number(r.duration_ms),
      coinValue: Number(r.coin_value),
      flaps: Number(r.flaps),
      endReason: r.end_reason as string,
      deathPipeIndex: r.death_pipe_index === null ? null : Number(r.death_pipe_index),
      deathOffset: r.death_offset === null ? null : Number(r.death_offset),
      entryOffsets: Array.isArray(t.entryOffsets) ? (t.entryOffsets as number[]) : [],
      flapIntervalStd: Number(t.flapIntervalStd ?? 0),
      completed: !!r.completed,
      createdAt: new Date(String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at)).getTime(),
    };
  });
}

export async function refreshAiProfile(ctx: Ctx, userId: string) {
  const records = await loadRunRecords(ctx, userId);
  const stats = await one<{ games_total: number; best_score: number }>(
    ctx.db,
    'select games_total, best_score from public.player_statistics where player_id = $1',
    [userId],
  );
  const prev = await one<{ difficulty: Partial<DifficultyParams> }>(ctx.db, 'select difficulty from public.ai_player_profiles where player_id = $1', [userId]);
  const analysis = analysePlayer(records, { attempts: Number(stats?.games_total ?? records.length), bestScore: Number(stats?.best_score ?? 0) });
  const prevParams = prev?.difficulty && Object.keys(prev.difficulty).length ? clampDifficulty(prev.difficulty) : null;
  const decision = adaptiveDifficulty(analysis, prevParams);
  await ctx.db.query(
    `insert into public.ai_player_profiles (player_id, brain_version, skill, tier, analysis, difficulty, intensity, explanation, insights, runs_analysed, updated_at)
     values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8::jsonb,$9::jsonb,$10, now())
     on conflict (player_id) do update set brain_version = excluded.brain_version, skill = excluded.skill, tier = excluded.tier,
       analysis = excluded.analysis, difficulty = excluded.difficulty, intensity = excluded.intensity,
       explanation = excluded.explanation, insights = excluded.insights, runs_analysed = excluded.runs_analysed, updated_at = now()`,
    [
      userId,
      analysis.version,
      analysis.skill,
      analysis.tier,
      json(analysis),
      json(decision.params),
      decision.intensity,
      json(decision.explanation),
      json(analysis.insights),
      records.length,
    ],
  );
  return { analysis, decision };
}

export async function getAiProfile(ctx: Ctx, userId: string) {
  const row = await one<Record<string, unknown>>(ctx.db, 'select * from public.ai_player_profiles where player_id = $1', [userId]);
  if (!row || !row.analysis || !Object.keys(row.analysis as object).length) {
    const { analysis, decision } = await refreshAiProfile(ctx, userId);
    return { skill: analysis.skill, tier: analysis.tier, analysis, difficulty: decision.params, intensity: decision.intensity, explanation: decision.explanation, insights: analysis.insights, updatedAt: ctx.now().toISOString() };
  }
  return {
    skill: Number(row.skill),
    tier: row.tier,
    analysis: row.analysis,
    difficulty: row.difficulty,
    intensity: Number(row.intensity),
    explanation: row.explanation,
    insights: row.insights,
    updatedAt: toIso(row.updated_at),
  };
}

/** Rule-based tip (+ optional LLM rephrasing) grounded in the verified run summary. */
export async function buildCoachTip(
  ctx: Ctx,
  userId: string,
  facts: Parameters<typeof coachTip>[0],
): Promise<{ tip: string; basis: string; polished: boolean } | null> {
  const t = coachTip(facts);
  if (!t) return null;
  if (ctx.polisher) {
    const polished = await ctx.polisher.polish(userId, t.tip, {
      score: facts.score,
      previousBest: facts.previousBest,
      endReason: facts.endReason,
      deathOffset: facts.deathOffset,
      recentAverage: facts.recentAverage,
      mode: facts.mode,
    });
    if (polished) return { tip: polished, basis: t.basis, polished: true };
  }
  return { ...t, polished: false };
}
