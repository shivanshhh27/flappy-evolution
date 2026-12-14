/**
 * Progression & reward rules. Used by the server to compute rewards from a
 * verified replay, and by the client only to display previews.
 */
import type { ModeId } from './config.js';
import type { RunSummary } from './sim.js';

export const MAX_LEVEL = 100;
/** Run-earned coins per UTC day are capped to stop farming loops. */
export const DAILY_RUN_COIN_CAP = 1500;
export const DAILY_RUN_XP_CAP = 6000;
/** Runs shorter than this earn nothing (prevents start/die spam). */
export const MIN_REWARDED_RUN_MS = 2500;

/** Total XP required to reach a level (level 1 = 0 XP). */
export function xpForLevel(level: number): number {
  const l = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  return 50 * l * (l - 1);
}

export function levelForXp(xp: number): number {
  let lo = 1;
  let hi = MAX_LEVEL;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (xpForLevel(mid) <= xp) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function levelProgress(xp: number) {
  const level = levelForXp(xp);
  const cur = xpForLevel(level);
  const next = level >= MAX_LEVEL ? cur : xpForLevel(level + 1);
  return { level, current: xp - cur, needed: next - cur, ratio: next === cur ? 1 : (xp - cur) / (next - cur) };
}

/** Coins granted when reaching a level (granted once per level via the reward ledger). */
export function levelUpCoins(level: number): number {
  return 20 + level * 10;
}

export function streakBonus(streak: number): { coins: number; xp: number } {
  const s = Math.max(1, Math.min(streak, 7));
  return { coins: 10 * s, xp: 15 * s };
}

export interface RunRewardBreakdown {
  pipeCoins: number;
  pickupCoins: number;
  bonusCoins: number;
  xp: number;
  newBest: boolean;
  capped: boolean;
  reasons: string[];
}

/**
 * Base rewards for a verified run, before daily caps.
 * Never reads anything the client claims - only the server replay summary.
 */
export function computeRunRewards(
  mode: ModeId,
  s: Pick<RunSummary, 'score' | 'coinValue' | 'durationMs' | 'completed'>,
  previousBest: number,
  multiplier: number,
): RunRewardBreakdown {
  const reasons: string[] = [];
  if (s.durationMs < MIN_REWARDED_RUN_MS) {
    return { pipeCoins: 0, pickupCoins: 0, bonusCoins: 0, xp: 0, newBest: false, capped: false, reasons: ['Run too short to earn rewards'] };
  }
  const pipeCoins = s.score * multiplier;
  const pickupCoins = s.coinValue;
  const newBest = s.score > previousBest && s.score > 0;
  let bonusCoins = 0;
  let xp = 5 + s.score * 4 + Math.floor(s.coinValue / 2);
  if (newBest) {
    bonusCoins += 10;
    xp += 25;
    reasons.push('New personal best!');
  }
  if (mode === 'daily' && s.completed) {
    xp += 30;
    reasons.push('Course completed');
  }
  return { pipeCoins, pickupCoins, bonusCoins, xp, newBest, capped: false, reasons };
}

/** Apply the remaining daily allowance. */
export function applyDailyCap(
  r: RunRewardBreakdown,
  coinsEarnedToday: number,
  xpEarnedToday: number,
): { coins: number; xp: number; capped: boolean } {
  const want = r.pipeCoins + r.pickupCoins + r.bonusCoins;
  const coinRoom = Math.max(0, DAILY_RUN_COIN_CAP - coinsEarnedToday);
  const xpRoom = Math.max(0, DAILY_RUN_XP_CAP - xpEarnedToday);
  const coins = Math.min(want, coinRoom);
  const xp = Math.min(r.xp, xpRoom);
  return { coins, xp, capped: coins < want || xp < r.xp };
}
