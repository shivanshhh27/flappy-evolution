import { describe, expect, it } from 'vitest';
import {
  DAILY_RUN_COIN_CAP,
  DIFFICULTY_LIMITS,
  MISSION_TEMPLATES,
  adaptiveDifficulty,
  analysePlayer,
  applyDailyCap,
  coachTip,
  computeRunRewards,
  dayKey,
  isValidMissionTarget,
  levelForXp,
  levelProgress,
  nextWeekReset,
  recommendMissionTarget,
  weekKey,
  xpForLevel,
  type RunRecord,
} from '../src/index.js';

const run = (score: number, i: number, extra: Partial<RunRecord> = {}): RunRecord => ({
  mode: 'classic',
  score,
  durationMs: 3000 + score * 1600,
  coinValue: 0,
  flaps: score * 4,
  endReason: 'pipe_top',
  deathPipeIndex: score,
  deathOffset: -40,
  entryOffsets: Array.from({ length: score + 1 }, (_, k) => (k % 2 ? 10 : -10)),
  flapIntervalStd: 3,
  completed: false,
  createdAt: Date.UTC(2026, 11, 10) - i * 120000,
  ...extra,
});

describe('levels & rewards', () => {
  it('level curve is monotonic and invertible', () => {
    expect(xpForLevel(1)).toBe(0);
    for (let l = 1; l < 100; l++) {
      expect(xpForLevel(l + 1)).toBeGreaterThan(xpForLevel(l));
      expect(levelForXp(xpForLevel(l))).toBe(l);
      expect(levelForXp(xpForLevel(l + 1) - 1)).toBe(l);
    }
    expect(levelProgress(150).level).toBe(2);
  });

  it('computes rewards from the verified summary only', () => {
    const r = computeRunRewards('classic', { score: 12, coinValue: 0, durationMs: 20000, completed: false }, 10, 1);
    expect(r.pipeCoins).toBe(12);
    expect(r.newBest).toBe(true);
    expect(r.bonusCoins).toBe(10);
    const hard = computeRunRewards('hardcore', { score: 12, coinValue: 0, durationMs: 20000, completed: false }, 50, 2);
    expect(hard.pipeCoins).toBe(24);
    expect(hard.newBest).toBe(false);
  });

  it('gives nothing for very short runs (anti-farming)', () => {
    const r = computeRunRewards('classic', { score: 0, coinValue: 0, durationMs: 800, completed: false }, 0, 1);
    expect(r.pipeCoins + r.bonusCoins + r.xp).toBe(0);
  });

  it('enforces the daily coin cap', () => {
    const r = computeRunRewards('coin_rush', { score: 50, coinValue: 80, durationMs: 90000, completed: false }, 100, 1);
    const capped = applyDailyCap(r, DAILY_RUN_COIN_CAP - 20, 0);
    expect(capped.coins).toBe(20);
    expect(capped.capped).toBe(true);
    expect(applyDailyCap(r, DAILY_RUN_COIN_CAP + 5, 0).coins).toBe(0);
  });
});

describe('time policy (UTC)', () => {
  it('derives day and ISO week keys', () => {
    expect(dayKey(new Date('2026-12-10T23:59:59Z'))).toBe('2026-12-10');
    expect(weekKey(new Date('2026-12-10T12:00:00Z'))).toBe('2026-W50');
    expect(weekKey(new Date('2027-01-01T12:00:00Z'))).toBe('2026-W53');
    expect(nextWeekReset(new Date('2026-12-10T12:00:00Z')).toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(nextWeekReset(new Date('2026-12-14T00:00:00Z')).toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });
});

describe('AI game brain', () => {
  it('analyses measured history', () => {
    const runs = [...Array.from({ length: 10 }, (_, i) => run(20, i)), ...Array.from({ length: 10 }, (_, i) => run(8, 10 + i))];
    const a = analysePlayer(runs);
    expect(a.recentAverage).toBe(20);
    expect(a.previousAverage).toBe(8);
    expect(a.improvement).toBe(12);
    expect(a.dominantDeath).toBe('pipe_top');
    expect(a.insights.join(' ')).toContain('top pipe');
    expect(a.insights.join(' ')).toContain('up 12');
    expect(a.skill).toBeGreaterThan(50);
  });

  it('keeps adaptive difficulty inside safe limits and moves gradually', () => {
    const weak = analysePlayer(Array.from({ length: 12 }, (_, i) => run(0, i)));
    const strong = analysePlayer(Array.from({ length: 12 }, (_, i) => run(150, i)));
    const d1 = adaptiveDifficulty(weak);
    const d2 = adaptiveDifficulty(strong);
    for (const d of [d1, d2]) {
      for (const [k, lim] of Object.entries(DIFFICULTY_LIMITS)) {
        const v = d.params[k as keyof typeof DIFFICULTY_LIMITS];
        expect(v).toBeGreaterThanOrEqual(lim.min);
        expect(v).toBeLessThanOrEqual(lim.max);
      }
      expect(d.explanation.length).toBeGreaterThan(0);
    }
    expect(d2.params.pipeSpeed).toBeGreaterThan(d1.params.pipeSpeed);
    expect(d2.params.gapSize).toBeLessThan(d1.params.gapSize);
    // From easiest to a strong player, one update can only move ~15% of the range.
    const stepped = adaptiveDifficulty(strong, d1.params);
    expect(stepped.intensity - d1.intensity).toBeLessThanOrEqual(0.150001);
  });

  it('recommends achievable mission targets within template bounds', () => {
    const a = analysePlayer(Array.from({ length: 12 }, (_, i) => run(6, i)));
    for (const t of MISSION_TEMPLATES) {
      const target = recommendMissionTarget(t, a);
      expect(isValidMissionTarget(t, target)).toBe(true);
      if (t.metric === 'score_single' && t.period === 'daily') expect(target).toBeLessThanOrEqual(Math.max(t.minTarget, a.bestScore));
    }
  });

  it('coach tips only state recorded facts', () => {
    const best = coachTip({ score: 15, previousBest: 10, endReason: 'pipe_top', deathPipeIndex: 15, deathOffset: -60, entryOffsets: [], flapIntervalStd: 3, durationMs: 30000, recentAverage: 8, mode: 'classic' });
    expect(best?.tip).toContain('by 5 points');
    const top = coachTip({ score: 3, previousBest: 10, endReason: 'pipe_top', deathPipeIndex: 3, deathOffset: -71, entryOffsets: [], flapIntervalStd: 3, durationMs: 8000, recentAverage: 8, mode: 'classic' });
    expect(top?.tip).toContain('71px');
    const late = coachTip({ score: 12, previousBest: 30, endReason: 'pipe_bottom', deathPipeIndex: 12, deathOffset: 60, entryOffsets: [2, -3, 4, 1, -2, 3, 0, -1, 55, -60, 50, -45, 62], flapIntervalStd: 3, durationMs: 25000, recentAverage: 10, mode: 'classic' });
    expect(late?.basis).toBe('late_inconsistency');
  });
});
