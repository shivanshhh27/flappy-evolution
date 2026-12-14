/**
 * Story levels & duels against the AI rival.
 *
 * The outcome of a duel is decided on the server: the player's run is verified by
 * replay, and the rival's run is re-flown from the same seed and config (the rival
 * is deterministic), so nobody can fake a win.
 */
import {
  LEVELS,
  LEVEL_COUNT,
  describeRival,
  duelPoints,
  levelInfo,
  levelStars,
  pointsBreakdown,
  rivalSkillFor,
  simulateRival,
  type ModeConfig,
  type RunSummary,
} from '@flappy/core';
import type { Queryable } from '../db.js';
import { many, one, toIso, type Ctx } from './common.js';
import type { Grant } from './rewards.js';

export interface DuelOutcome {
  result: 'win' | 'lose' | 'draw';
  /** story: crossed the finish line */
  cleared: boolean;
  beatRival: boolean;
  flawless: boolean;
  stars: number | null;
  points: number;
  breakdown: ReturnType<typeof pointsBreakdown>;
  livesLost: number;
  livesLeft: number;
  rival: { name: string; skill: number; points: number; score: number; coinValue: number; livesLost: number; completed: boolean; breakdown: ReturnType<typeof pointsBreakdown> };
}

/** Player skill (0..100) from the AI Game Brain, or null while it has too few runs to judge. */
export async function playerSkill(q: Queryable, userId: string): Promise<number | null> {
  const r = await one<{ skill: number; runs_analysed: number }>(q, 'select skill, runs_analysed from public.ai_player_profiles where player_id = $1', [userId]);
  if (!r || Number(r.runs_analysed ?? 0) < 3) return null;
  return Number(r.skill);
}

/** Highest level the player may start (cleared levels + 1). */
export async function unlockedUpTo(q: Queryable, userId: string): Promise<number> {
  const r = await one<{ max: number | null }>(q, 'select max(level)::int as max from public.level_progress where player_id = $1 and cleared_at is not null', [userId]);
  return Math.min(LEVEL_COUNT, (r?.max ?? 0) + 1);
}

export function judgeDuel(config: ModeConfig, seed: number, s: RunSummary): DuelOutcome | null {
  if (!config.rival) return null;
  const rival = simulateRival(config, seed);
  const me = { score: s.score, coinValue: s.coinValue, completed: s.completed, livesLeft: s.livesLeft ?? 0 };
  const points = duelPoints(me);
  const cleared = s.completed;
  const beatRival = points > rival.points;
  const flawless = cleared && (s.livesLost ?? 0) === 0;
  const story = config.id === 'story';
  // Story: you win by crossing the finish line. Versus: you win on points.
  const result: DuelOutcome['result'] = story
    ? cleared
      ? 'win'
      : 'lose'
    : points > rival.points
      ? 'win'
      : points === rival.points
        ? 'draw'
        : 'lose';
  return {
    result,
    cleared,
    beatRival,
    flawless,
    stars: story ? levelStars({ cleared, beatRival, flawless }) : null,
    points,
    breakdown: pointsBreakdown(me),
    livesLost: s.livesLost ?? 0,
    livesLeft: s.livesLeft ?? 0,
    rival: {
      name: config.rival.name,
      skill: config.rival.skill,
      points: rival.points,
      score: rival.score,
      coinValue: rival.coinValue,
      livesLost: rival.livesLost,
      completed: rival.completed,
      breakdown: pointsBreakdown(rival),
    },
  };
}

/** Record a verified story/versus result: level progress and one-time bonuses (as ledger grants). */
export async function applyDuel(
  q: Queryable,
  userId: string,
  now: Date,
  mode: string,
  level: number | null,
  outcome: DuelOutcome,
): Promise<{ grants: Grant[]; nextLevelUnlocked: number | null }> {
  const grants: Grant[] = [];
  let nextLevelUnlocked: number | null = null;
  if (mode === 'story' && level) {
    const before = await one<{ cleared_at: unknown }>(q, 'select cleared_at from public.level_progress where player_id = $1 and level = $2 for update', [userId, level]);
    await q.query(
      `insert into public.level_progress (player_id, level, best_points, best_score, stars, attempts, cleared_at, beat_rival_at, updated_at)
       values ($1, $2, $3, $4, $5, 1, case when $6 then $8::timestamptz end, case when $7 then $8::timestamptz end, $8)
       on conflict (player_id, level) do update set
         best_points = greatest(level_progress.best_points, excluded.best_points),
         best_score = greatest(level_progress.best_score, excluded.best_score),
         stars = greatest(level_progress.stars, excluded.stars),
         attempts = level_progress.attempts + 1,
         cleared_at = coalesce(level_progress.cleared_at, excluded.cleared_at),
         beat_rival_at = coalesce(level_progress.beat_rival_at, excluded.beat_rival_at),
         updated_at = excluded.updated_at`,
      [userId, level, outcome.points, outcome.breakdown.pipes / 10, outcome.stars ?? 0, outcome.cleared, outcome.cleared && outcome.beatRival, now.toISOString()],
    );
    if (outcome.cleared) {
      grants.push({ type: 'level_clear', key: `L${level}`, coins: 40 + 20 * level, xp: 50 * level, label: `Level ${level} cleared!` });
      if (outcome.beatRival) grants.push({ type: 'level_clear', key: `L${level}:rival`, coins: 30, xp: 40, label: `Beat CIRRUS on level ${level}` });
      if (outcome.flawless) grants.push({ type: 'level_clear', key: `L${level}:flawless`, coins: 30, xp: 40, label: `Flawless level ${level}` });
      if (!before?.cleared_at && level < LEVEL_COUNT) nextLevelUnlocked = level + 1;
    }
  }
  if (mode === 'versus' && outcome.result === 'win') {
    // One duel-win bonus per UTC day keeps it from being farmed.
    grants.push({ type: 'level_clear', key: `versus:${now.toISOString().slice(0, 10)}`, coins: 40, xp: 60, label: 'Daily duel win vs CIRRUS' });
  }
  return { grants, nextLevelUnlocked };
}

export async function getLevels(ctx: Ctx, userId: string) {
  const [rows, skill] = await Promise.all([
    many<Record<string, unknown>>(ctx.db, 'select * from public.level_progress where player_id = $1', [userId]),
    playerSkill(ctx.db, userId),
  ]);
  const byLevel = new Map(rows.map((r) => [Number(r.level), r]));
  const unlocked = Math.min(LEVEL_COUNT, Math.max(0, ...rows.filter((r) => r.cleared_at).map((r) => Number(r.level))) + 1);
  return {
    playerSkill: skill,
    unlockedUpTo: unlocked,
    totalStars: rows.reduce((a, r) => a + Number(r.stars ?? 0), 0),
    maxStars: LEVEL_COUNT * 3,
    levels: LEVELS.map((l) => {
      const p = byLevel.get(l.level);
      const rivalSkill = rivalSkillFor(l, skill);
      return {
        ...levelInfo(l),
        rival: { name: 'CIRRUS', skill: rivalSkill, baseSkill: l.rivalSkill, brain: describeRival(rivalSkill) },
        unlocked: l.level <= unlocked,
        cleared: !!p?.cleared_at,
        stars: Number(p?.stars ?? 0),
        bestPoints: Number(p?.best_points ?? 0),
        bestScore: Number(p?.best_score ?? 0),
        attempts: Number(p?.attempts ?? 0),
        beatRival: !!p?.beat_rival_at,
        clearedAt: toIso(p?.cleared_at),
      };
    }),
  };
}
