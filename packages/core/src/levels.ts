/**
 * Story mode - "The Great Sky Race".
 *
 * Every season the birds of the Six Skies race from the meadows to the volcano.
 * For years one racer has won them all: CIRRUS, a robot wren with an AI brain
 * that studies how others fly. You are Sunny, a young bird who wants that crown.
 *
 * Each level is a world with a finish line. Reach it before you run out of lives
 * to clear the level and unlock the next one. Beat CIRRUS on points and clear it
 * without losing a life for extra stars. Every level is faster, tighter and
 * trickier than the last, and CIRRUS gets smarter.
 */
import { buildModeConfig, clamp, round3, type ModeConfig } from './config.js';
import { describeRival } from './rival.js';

export interface LevelDef {
  level: number;
  name: string;
  /** theme (world art) id from the catalog */
  theme: string;
  story: string;
  /** pipes to the finish line */
  goal: number;
  /** base skill of CIRRUS on this level (0..1); adapts to the player by -ADAPT_DOWN..+ADAPT_RANGE */
  rivalSkill: number;
  /** what makes this level harder - shown to the player */
  twist: string;
  tune: Partial<ModeConfig>;
}

/** How far CIRRUS may sharpen for a strong player on any level. */
export const ADAPT_RANGE = 0.12;
/** How far CIRRUS may ease off for a struggling player: little, so every race stays a challenge. */
export const ADAPT_DOWN = 0.04;

export const LEVELS: LevelDef[] = [
  {
    level: 1,
    name: 'Meadow Takeoff',
    theme: 'meadow',
    story: 'The race begins in the sunny meadow. CIRRUS is already fast - catch it and pass it.',
    goal: 10,
    rivalSkill: 0.55,
    twist: 'Wide gaps and a gentle pace.',
    tune: { pipeSpeed: 2.7, gapSize: 200, pipeSpacing: 290, maxGapDelta: 150, coins: { gapChance: 0.4, arcChance: 0.2, gemChance: 0.03 }, hearts: 0 },
  },
  {
    level: 2,
    name: 'Canyon Run',
    theme: 'canyon',
    story: 'Through the glowing canyon. The gaps tighten and CIRRUS starts to plan ahead.',
    goal: 14,
    rivalSkill: 0.65,
    twist: 'Tighter gaps, bigger height changes. Hearts appear.',
    tune: { pipeSpeed: 2.85, gapSize: 190, pipeSpacing: 280, maxGapDelta: 180, coins: { gapChance: 0.45, arcChance: 0.25, gemChance: 0.04 }, hearts: 0.05 },
  },
  {
    level: 3,
    name: 'Coral Currents',
    theme: 'reef',
    story: 'Under the lagoon the towers sway with the current. Some gaps move!',
    goal: 18,
    rivalSkill: 0.74,
    twist: 'Moving gaps.',
    tune: {
      pipeSpeed: 2.95,
      gapSize: 182,
      pipeSpacing: 275,
      maxGapDelta: 200,
      movingGaps: { chance: 0.15, amplitude: 24, period: 170 },
      coins: { gapChance: 0.45, arcChance: 0.3, gemChance: 0.05 },
      hearts: 0.06,
    },
  },
  {
    level: 4,
    name: 'Frostbite Pass',
    theme: 'frost',
    story: 'The icy peaks speed you up the further you fly. CIRRUS has learned your tricks.',
    goal: 22,
    rivalSkill: 0.82,
    twist: 'The course speeds up as you go.',
    tune: {
      pipeSpeed: 3.05,
      gapSize: 174,
      pipeSpacing: 270,
      maxGapDelta: 215,
      movingGaps: { chance: 0.25, amplitude: 30, period: 160 },
      speedRampPerPipe: 0.008,
      speedRampMax: 0.25,
      coins: { gapChance: 0.5, arcChance: 0.3, gemChance: 0.05 },
      hearts: 0.06,
    },
  },
  {
    level: 5,
    name: 'Neon Nightfall',
    theme: 'neon',
    story: 'Night falls over the city. Laser wires stretch across the sky - touch the ceiling and you lose a life.',
    goal: 26,
    rivalSkill: 0.9,
    twist: 'Deadly ceiling, faster speed-up.',
    tune: {
      pipeSpeed: 3.15,
      gapSize: 166,
      pipeSpacing: 265,
      maxGapDelta: 225,
      movingGaps: { chance: 0.3, amplitude: 32, period: 155 },
      ceilingKills: true,
      speedRampPerPipe: 0.01,
      speedRampMax: 0.3,
      coins: { gapChance: 0.5, arcChance: 0.35, gemChance: 0.06 },
      hearts: 0.07,
    },
  },
  {
    level: 6,
    name: 'Volcano Crown',
    theme: 'volcano',
    story: 'The final race over Ember Isle. CIRRUS flies at full power. Win here and the Sky Crown is yours.',
    goal: 30,
    rivalSkill: 0.96,
    twist: 'Shrinking gaps, fastest speed, everything at once.',
    tune: {
      pipeSpeed: 3.25,
      gapSize: 162,
      pipeSpacing: 262,
      maxGapDelta: 230,
      movingGaps: { chance: 0.35, amplitude: 34, period: 150 },
      ceilingKills: true,
      speedRampPerPipe: 0.012,
      speedRampMax: 0.4,
      gapShrinkPerPipe: 0.3,
      gapShrinkMin: 152,
      coins: { gapChance: 0.55, arcChance: 0.35, gemChance: 0.07 },
      hearts: 0.08,
    },
  },
];

export const LEVEL_COUNT = LEVELS.length;

export function levelDef(level: number): LevelDef | null {
  return LEVELS.find((l) => l.level === level) ?? null;
}

/**
 * CIRRUS adapts to the player: a strong player meets a sharper rival (up to +ADAPT_RANGE),
 * a struggling one a barely kinder one (at most -ADAPT_DOWN), so every race stays a
 * challenge and every level stays harder than the one before.
 * @param playerSkill 0..100 from the AI Game Brain, or null for a new player.
 */
export function rivalSkillFor(level: LevelDef, playerSkill: number | null): number {
  if (playerSkill === null) return level.rivalSkill;
  const nudge = clamp((playerSkill / 100 - level.rivalSkill) * 0.5, -ADAPT_DOWN, ADAPT_RANGE);
  return round3(clamp(level.rivalSkill + nudge, 0.05, 0.97));
}

export function levelConfig(level: number, playerSkill: number | null = null): ModeConfig {
  const def = levelDef(level);
  if (!def) throw new Error(`Unknown level ${level}`);
  const cfg: ModeConfig = { ...buildModeConfig('story'), ...def.tune, id: 'story', level: def.level, courseLength: def.goal, lives: 3 };
  cfg.movingGaps = def.tune.movingGaps ? { ...def.tune.movingGaps } : null;
  cfg.coins = def.tune.coins ? { ...def.tune.coins } : null;
  if (!def.tune.gapShrinkPerPipe) cfg.gapShrinkMin = cfg.gapSize;
  cfg.rival = { skill: rivalSkillFor(def, playerSkill), name: 'CIRRUS', bird: 'robo' };
  return cfg;
}

/** Versus mode: CIRRUS matched to the player, nudged by the chosen difficulty. */
export const VERSUS_DIFFICULTIES = { easy: -0.15, matched: 0, hard: 0.12 } as const;
export type VersusDifficulty = keyof typeof VERSUS_DIFFICULTIES;

export function versusRivalSkill(playerSkill: number | null, difficulty: VersusDifficulty): number {
  const base = playerSkill === null ? 0.6 : clamp(0.45 + (playerSkill / 100) * 0.5, 0.45, 0.95);
  return round3(clamp(base + VERSUS_DIFFICULTIES[difficulty], 0.3, 0.97));
}

export interface LevelOutcome {
  /** reached the finish line */
  cleared: boolean;
  beatRival: boolean;
  flawless: boolean;
  stars: number;
  points: number;
  rivalPoints: number;
}

/** Stars: 1 for crossing the finish line, +1 for beating CIRRUS on points, +1 for losing no lives. */
export function levelStars(o: { cleared: boolean; beatRival: boolean; flawless: boolean }): number {
  if (!o.cleared) return 0;
  return 1 + (o.beatRival ? 1 : 0) + (o.flawless ? 1 : 0);
}

export function levelInfo(level: LevelDef) {
  return {
    level: level.level,
    name: level.name,
    theme: level.theme,
    story: level.story,
    goal: level.goal,
    twist: level.twist,
    rival: { name: 'CIRRUS', skill: level.rivalSkill, brain: describeRival(level.rivalSkill) },
  };
}
