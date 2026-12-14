/**
 * AI Game Brain - deterministic, rule-based player analysis.
 *
 * Inputs are only measured, server-verified data (replay summaries). Outputs:
 *  - a skill rating and tier
 *  - adaptive difficulty parameters (always clamped to DIFFICULTY_LIMITS)
 *  - human-readable explanations of every adaptive change
 *  - insights about playing patterns
 *  - mission target recommendations (always inside template bounds and achievable)
 *  - a post-run coaching tip grounded in the recorded numbers
 *
 * The brain never touches rewards and never runs during gameplay.
 */
import { DEFAULT_DIFFICULTY, clamp, clampDifficulty, round3, type DifficultyParams } from './config.js';
import type { MissionTemplate } from './catalog.js';

export const BRAIN_VERSION = 1;

export interface RunRecord {
  mode: string;
  score: number;
  durationMs: number;
  coinValue: number;
  flaps: number;
  endReason: string;
  deathPipeIndex: number | null;
  deathOffset: number | null;
  entryOffsets: number[];
  flapIntervalStd: number;
  completed: boolean;
  /** ms since epoch, server time */
  createdAt: number;
}

export type Tier = 'Hatchling' | 'Fledgling' | 'Glider' | 'Soarer' | 'Sky Ace' | 'Legend';

export interface PlayerAnalysis {
  version: number;
  attempts: number;
  bestScore: number;
  averageScore: number;
  recentAverage: number;
  previousAverage: number;
  improvement: number;
  averageSurvivalMs: number;
  longestSurvivalMs: number;
  /** share of entered pipes that were crossed (0..1) */
  pipeAccuracy: number;
  deathBreakdown: Record<string, number>;
  dominantDeath: string | null;
  /** average signed offset from gap centre at pipe entry (+ = low) */
  entryBias: number;
  entrySpread: number;
  /** median minutes between consecutive runs */
  retryGapMinutes: number | null;
  skill: number;
  tier: Tier;
  insights: string[];
}

export interface AdaptiveDecision {
  params: DifficultyParams;
  /** 0..1 position within the safe range, 0 = easiest */
  intensity: number;
  explanation: string[];
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : 0;
}
function std(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) * (x - m))));
}
function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
const r1 = (v: number) => Math.round(v * 10) / 10;

export function tierFor(skill: number): Tier {
  if (skill >= 90) return 'Legend';
  if (skill >= 72) return 'Sky Ace';
  if (skill >= 55) return 'Soarer';
  if (skill >= 35) return 'Glider';
  if (skill >= 15) return 'Fledgling';
  return 'Hatchling';
}

/** Skill: log-shaped mapping of typical score into 0..100 (score 1 ≈ 6, 10 ≈ 41, 40 ≈ 75, 100+ ≈ 100). */
export function skillFromScore(typicalScore: number): number {
  return Math.round(clamp((Math.log(1 + Math.max(0, typicalScore)) / Math.log(101)) * 100, 0, 100));
}

/**
 * Analyse run history. `runs` should be ordered newest first and only contain
 * verified, non-suspicious runs. Classic-like modes are weighted for skill.
 */
export function analysePlayer(runs: RunRecord[], lifetime?: { attempts: number; bestScore: number }): PlayerAnalysis {
  const recent = runs.slice(0, 10);
  const previous = runs.slice(10, 20);
  const scores = runs.map((r) => r.score);
  const recentAverage = mean(recent.map((r) => r.score));
  const previousAverage = previous.length ? mean(previous.map((r) => r.score)) : recentAverage;
  const deathBreakdown: Record<string, number> = {};
  for (const r of runs) deathBreakdown[r.endReason] = (deathBreakdown[r.endReason] ?? 0) + 1;
  const deaths = runs.filter((r) => ['pipe_top', 'pipe_bottom', 'ground', 'ceiling'].includes(r.endReason));
  let dominantDeath: string | null = null;
  if (deaths.length >= 3) {
    const counts: Record<string, number> = {};
    for (const d of deaths) counts[d.endReason] = (counts[d.endReason] ?? 0) + 1;
    const [cause, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]!;
    if (n / deaths.length >= 0.5) dominantDeath = cause;
  }
  const entered = runs.reduce((a, r) => a + r.entryOffsets.length, 0);
  const crossed = runs.reduce((a, r) => a + r.score, 0);
  const allOffsets = runs.slice(0, 20).flatMap((r) => r.entryOffsets);
  const gaps: number[] = [];
  for (let i = 0; i + 1 < runs.length && i < 30; i++) {
    const d = (runs[i]!.createdAt - runs[i + 1]!.createdAt) / 60000;
    if (d >= 0 && d < 24 * 60) gaps.push(d);
  }
  // Typical score: blend of recent average and median (robust to one lucky run)
  const typical = runs.length ? 0.6 * recentAverage + 0.4 * median(recent.map((r) => r.score)) : 0;
  const skill = skillFromScore(typical);
  const analysis: PlayerAnalysis = {
    version: BRAIN_VERSION,
    attempts: lifetime?.attempts ?? runs.length,
    bestScore: Math.max(lifetime?.bestScore ?? 0, ...scores, 0),
    averageScore: r1(mean(scores)),
    recentAverage: r1(recentAverage),
    previousAverage: r1(previousAverage),
    improvement: r1(recentAverage - previousAverage),
    averageSurvivalMs: Math.round(mean(runs.map((r) => r.durationMs))),
    longestSurvivalMs: Math.max(0, ...runs.map((r) => r.durationMs)),
    pipeAccuracy: entered ? Math.round((crossed / entered) * 1000) / 1000 : 0,
    deathBreakdown,
    dominantDeath,
    entryBias: r1(mean(allOffsets)),
    entrySpread: r1(std(allOffsets)),
    retryGapMinutes: gaps.length ? r1(median(gaps)) : null,
    skill,
    tier: tierFor(skill),
    insights: [],
  };
  analysis.insights = buildInsights(analysis, runs);
  return analysis;
}

function buildInsights(a: PlayerAnalysis, runs: RunRecord[]): string[] {
  const out: string[] = [];
  if (runs.length < 3) {
    out.push('Play a few more runs and the Game Brain will start spotting your patterns.');
    return out;
  }
  const deaths = Object.entries(a.deathBreakdown).filter(([k]) => ['pipe_top', 'pipe_bottom', 'ground', 'ceiling'].includes(k));
  const total = deaths.reduce((s, [, n]) => s + n, 0);
  if (a.dominantDeath && total) {
    const pct = Math.round(((a.deathBreakdown[a.dominantDeath] ?? 0) / total) * 100);
    const msg: Record<string, string> = {
      pipe_top: `${pct}% of your crashes hit the top pipe - you tend to flap too early or too often before a gap.`,
      pipe_bottom: `${pct}% of your crashes hit the bottom pipe - try a flap a moment earlier as you approach a gap.`,
      ground: `${pct}% of your runs end on the ground - keep a steadier rhythm between pipes.`,
      ceiling: `${pct}% of your runs end at the ceiling - in Hardcore the sky is deadly, so ease off the taps.`,
    };
    out.push(msg[a.dominantDeath]!);
  }
  if (Math.abs(a.entryBias) >= 18) {
    out.push(
      a.entryBias > 0
        ? `On average you enter gaps ${Math.round(a.entryBias)}px below centre. Aim a little higher.`
        : `On average you enter gaps ${Math.round(-a.entryBias)}px above centre. Let yourself drop a little more.`,
    );
  }
  if (a.improvement >= 2) out.push(`Your last 10 runs average ${a.recentAverage}, up ${a.improvement} from the 10 before. Nice progress!`);
  else if (a.improvement <= -3) out.push(`Your recent average dipped from ${a.previousAverage} to ${a.recentAverage}. A short break often helps.`);
  if (a.retryGapMinutes !== null && a.retryGapMinutes < 0.25 && runs.length >= 10) {
    out.push('You retry very quickly after crashing. Taking a breath between runs can improve focus.');
  }
  if (a.pipeAccuracy >= 0.9 && runs.length >= 5) out.push(`You clear ${Math.round(a.pipeAccuracy * 100)}% of the pipes you reach - very consistent.`);
  return out.slice(0, 4);
}

/**
 * Adaptive difficulty for Evolve mode. Monotonic in skill, bounded by the safe
 * limits, and moves at most ~15% of the range per update so changes are never jarring.
 */
export function adaptiveDifficulty(a: PlayerAnalysis, previous?: DifficultyParams | null): AdaptiveDecision {
  const target = a.attempts < 3 ? 0.25 : clamp((a.skill - 10) / 80, 0, 1);
  const prevIntensity = previous ? intensityOf(previous) : target;
  const step = 0.15;
  const intensity = round3(clamp(target, prevIntensity - step, prevIntensity + step));
  const lerp = (min: number, max: number, t: number) => min + (max - min) * t;
  const params = clampDifficulty({
    pipeSpeed: lerp(2.6, 3.5, intensity),
    gapSize: lerp(200, 156, intensity),
    pipeSpacing: lerp(300, 250, intensity),
    maxGapDelta: lerp(140, 250, intensity),
  });
  const explanation: string[] = [];
  const base = previous ?? DEFAULT_DIFFICULTY;
  const pct = (a2: number, b2: number) => Math.round(((a2 - b2) / b2) * 100);
  if (Math.abs(params.pipeSpeed - base.pipeSpeed) > 0.01)
    explanation.push(`Pipe speed ${params.pipeSpeed > base.pipeSpeed ? 'raised' : 'lowered'} ${Math.abs(pct(params.pipeSpeed, base.pipeSpeed))}%`);
  if (Math.abs(params.gapSize - base.gapSize) > 0.5)
    explanation.push(`Gaps ${params.gapSize > base.gapSize ? 'widened' : 'narrowed'} by ${Math.round(Math.abs(params.gapSize - base.gapSize))}px`);
  if (Math.abs(params.pipeSpacing - base.pipeSpacing) > 0.5)
    explanation.push(`Pipes ${params.pipeSpacing > base.pipeSpacing ? 'spaced further apart' : 'placed closer together'}`);
  const why =
    a.attempts < 3
      ? 'You are new, so Evolve starts gentle.'
      : a.improvement >= 2
        ? `Your recent average climbed to ${a.recentAverage}, so the challenge grows with you.`
        : a.improvement <= -3
          ? `Your recent average dropped to ${a.recentAverage}, so Evolve eased off a little.`
          : `Tuned to your typical score (skill ${a.skill}/100, ${a.tier}).`;
  explanation.unshift(why);
  if (explanation.length === 1) explanation.push('No changes since your last update.');
  return { params, intensity, explanation };
}

function intensityOf(p: DifficultyParams): number {
  return clamp((p.pipeSpeed - 2.6) / (3.5 - 2.6), 0, 1);
}

/**
 * Recommend a mission target inside the template's bounds that the player can achieve.
 * Single-run metrics never exceed what the player has already shown they can do (+ a little stretch).
 */
export function recommendMissionTarget(t: MissionTemplate, a: PlayerAnalysis): number {
  const s = a.skill / 100; // 0..1
  const lerpT = (f: number) => t.minTarget + (t.maxTarget - t.minTarget) * clamp(f, 0, 1);
  let target: number;
  switch (t.metric) {
    case 'score_single': {
      const stretch = Math.max(a.recentAverage * 1.25 + 1, t.minTarget);
      const ceiling = Math.max(t.minTarget, a.bestScore);
      target = Math.min(stretch, ceiling);
      if (t.period === 'weekly') target = Math.min(Math.max(stretch * 1.2, t.minTarget), Math.max(ceiling + 2, t.minTarget));
      break;
    }
    case 'survive_single': {
      const avgSec = a.averageSurvivalMs / 1000;
      const bestSec = a.longestSurvivalMs / 1000;
      target = Math.min(Math.max(avgSec * 1.3, t.minTarget), Math.max(bestSec, t.minTarget));
      break;
    }
    case 'pipes':
    case 'coins':
      target = lerpT(0.15 + s * 0.6);
      break;
    default:
      target = lerpT(0.3 + s * 0.3);
  }
  return Math.round(clamp(target, t.minTarget, t.maxTarget));
}

/** Validation used by the server before persisting any AI-chosen target. */
export function isValidMissionTarget(t: MissionTemplate, target: number): boolean {
  return Number.isInteger(target) && target >= t.minTarget && target <= t.maxTarget;
}

export interface CoachFacts {
  score: number;
  previousBest: number;
  endReason: string;
  deathPipeIndex: number | null;
  deathOffset: number | null;
  entryOffsets: number[];
  flapIntervalStd: number;
  durationMs: number;
  recentAverage: number | null;
  mode: string;
}

/**
 * Pick one short, true coaching tip. Every statement is derived from the
 * recorded numbers in `f`; returns null when nothing meaningful can be said.
 */
export function coachTip(f: CoachFacts): { tip: string; basis: string } | null {
  if (f.score > f.previousBest && f.previousBest > 0) {
    return { tip: `You beat your best by ${f.score - f.previousBest} point${f.score - f.previousBest === 1 ? '' : 's'}. Keep that rhythm!`, basis: 'new_best' };
  }
  if (f.score > 0 && f.previousBest === 0) {
    return { tip: `First points on the board: ${f.score}. Short, calm taps keep you level.`, basis: 'first_score' };
  }
  const offs = f.entryOffsets;
  if (offs.length >= 8) {
    const first = offs.slice(0, Math.floor(offs.length / 2));
    const last = offs.slice(-Math.min(5, Math.floor(offs.length / 2)));
    const s1 = std(first);
    const s2 = std(last);
    if (s2 > s1 * 1.6 && s2 > 25) {
      return { tip: 'Your timing was inconsistent near the final pipes - you entered those gaps far from centre. Stay calm as the score climbs.', basis: 'late_inconsistency' };
    }
  }
  if (f.endReason === 'pipe_top' && f.deathOffset !== null) {
    return { tip: `You clipped the top pipe ${Math.abs(f.deathOffset)}px above the gap centre. Try waiting a beat longer before flapping.`, basis: 'death_top' };
  }
  if (f.endReason === 'pipe_bottom' && f.deathOffset !== null) {
    return { tip: `You clipped the bottom pipe ${Math.abs(f.deathOffset)}px below the gap centre. Flap a touch earlier on approach.`, basis: 'death_bottom' };
  }
  if (f.endReason === 'ground') {
    return f.score === 0
      ? { tip: 'The run ended on the ground before the first pipe. Tap in a steady rhythm to stay airborne.', basis: 'ground_early' }
      : { tip: 'You fell to the ground between pipes. Keep tapping lightly - small, regular flaps beat big panicked ones.', basis: 'ground' };
  }
  if (f.endReason === 'ceiling') {
    return { tip: 'You flew into the deadly ceiling. In Hardcore, fewer taps keep you safe up top.', basis: 'ceiling' };
  }
  if (f.recentAverage !== null && f.score >= f.recentAverage + 3) {
    return { tip: `${f.score} is well above your recent average of ${f.recentAverage}. You're improving.`, basis: 'above_average' };
  }
  return null;
}
