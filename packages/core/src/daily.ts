/**
 * Daily Challenge: one deterministic course per UTC day, shared by every player.
 */
import { buildModeConfig, type ModeConfig, type ModeOverrides } from './config.js';
import { Rng, hashString } from './rng.js';

export type DailyObjective =
  | { kind: 'finish'; label: string }
  | { kind: 'coins'; target: number; label: string }
  | { kind: 'flaps_under'; target: number; label: string }
  | { kind: 'score'; target: number; label: string }
  | { kind: 'flawless'; label: string };

export interface DailyChallenge {
  day: string;
  seed: number;
  name: string;
  courseLength: number;
  overrides: ModeOverrides;
  objectives: DailyObjective[];
}

const NAMES = ['Breezy Run', 'Canyon Dash', 'Coin Cascade', 'Twisting Towers', 'Sky Gauntlet', 'Lantern Loop', 'Feather Sprint'];

export function dailyChallengeFor(day: string): DailyChallenge {
  const seed = hashString(`flappy-evolution:daily:${day}`);
  const rng = new Rng(seed);
  const courseLength = rng.int(20, 32);
  const variant = rng.int(0, 2);
  const overrides: ModeOverrides = {
    courseLength,
    pipeSpeed: [2.9, 3.05, 3.15][variant]!,
    gapSize: [184, 176, 170][variant]!,
    movingGapChance: [0, 0.15, 0.25][variant]!,
    coinGapChance: 0.55,
    coinArcChance: 0.3,
  };
  const coinTarget = Math.max(6, Math.floor(courseLength * 0.55));
  const objectives: DailyObjective[] = [
    { kind: 'finish', label: `Fly through all ${courseLength} pipes` },
    { kind: 'coins', target: coinTarget, label: `Collect ${coinTarget}+ coins` },
    rng.chance(0.5)
      ? { kind: 'flaps_under', target: courseLength * 5, label: `Finish using fewer than ${courseLength * 5} flaps` }
      : { kind: 'flawless', label: 'Finish without losing a life' },
  ];
  return { day, seed, name: NAMES[seed % NAMES.length]!, courseLength, overrides, objectives };
}

export function dailyConfig(ch: DailyChallenge, adminOverrides: ModeOverrides = {}): ModeConfig {
  // Daily objectives are tied to the course, so the course shape always wins over admin tweaks.
  return buildModeConfig('daily', { ...adminOverrides, ...ch.overrides });
}

export function dailyStars(
  ch: DailyChallenge,
  r: { completed: boolean; coinValue: number; flaps: number; score: number; livesLost?: number },
): boolean[] {
  return ch.objectives.map((o) => {
    switch (o.kind) {
      case 'finish':
        return r.completed;
      case 'coins':
        return r.coinValue >= o.target;
      case 'flaps_under':
        return r.completed && r.flaps < o.target;
      case 'score':
        return r.score >= o.target;
      case 'flawless':
        return r.completed && (r.livesLost ?? 0) === 0;
    }
  });
}
