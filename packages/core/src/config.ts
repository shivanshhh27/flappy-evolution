/**
 * Game constants and mode configuration.
 *
 * All gameplay is simulated in logical units on a fixed 60 Hz timestep.
 * The renderer scales this logical world to any screen size.
 */

export const TICK_RATE = 60;
export const WORLD_WIDTH = 480;
export const WORLD_HEIGHT = 800;
export const GROUND_Y = 712;
export const BIRD_X = 150;
export const BIRD_RADIUS = 13;
/** Flaps closer together than this many frames are ignored (and rejected in replays). */
export const FLAP_COOLDOWN_FRAMES = 3;
/** Hard cap on a single run: 30 minutes. */
export const MAX_RUN_FRAMES = TICK_RATE * 60 * 30;
/** After losing a life the bird respawns in the next gap and is invulnerable for this long (1.5 s). */
export const RESPAWN_INVULN_FRAMES = 90;
/** Most lives a player can hold (heart power-ups never go above this). */
export const MAX_LIVES = 3;

export const MODE_IDS = ['classic', 'adaptive', 'hardcore', 'coin_rush', 'survival', 'daily', 'story', 'versus'] as const;
export type ModeId = (typeof MODE_IDS)[number];

/** Modes that appear on leaderboards (adaptive runs use personalised difficulty, so they are not comparable). */
export const RANKED_MODES: readonly ModeId[] = ['classic', 'hardcore', 'coin_rush', 'survival', 'daily'];

export interface MovingGapConfig {
  /** probability a pipe's gap moves */
  chance: number;
  /** vertical amplitude in px */
  amplitude: number;
  /** full oscillation period in frames */
  period: number;
}

export interface CoinConfig {
  /** probability a coin is placed in a pipe gap */
  gapChance: number;
  /** probability an arc of coins is placed between two pipes */
  arcChance: number;
  /** probability a coin is a gem (worth 5) */
  gemChance: number;
}

export interface SurvivalConfig {
  /** environmental phase changes every N pipes */
  phaseEvery: number;
}

/** The AI rival that races the player on the same course (Story levels and Versus mode). */
export interface RivalConfig {
  /** 0 (clumsy) .. 1 (near perfect). Drives planning depth, aim noise and mistake rate. */
  skill: number;
  name: string;
  /** bird skin used to draw the rival */
  bird: string;
}

export interface ModeConfig {
  id: ModeId;
  /** Story level number (1-based) when id === 'story'. */
  level?: number;
  /** Lives per run. Losing one respawns the bird in the next gap. */
  lives: number;
  /** Chance that a pipe gap holds a heart power-up (+1 life, up to MAX_LIVES). */
  hearts: number;
  rival: RivalConfig | null;
  gravity: number;
  flapImpulse: number;
  maxFall: number;
  pipeSpeed: number;
  pipeSpacing: number;
  pipeWidth: number;
  gapSize: number;
  /** min / max y of a gap centre */
  gapMinY: number;
  gapMaxY: number;
  /** maximum change in gap centre between consecutive pipes (guarantees reachability) */
  maxGapDelta: number;
  ceilingKills: boolean;
  firstPipeX: number;
  /** pipe speed gained per pipe crossed, capped by speedRampMax */
  speedRampPerPipe: number;
  speedRampMax: number;
  /** gap shrink per pipe crossed, capped so gap never goes below gapShrinkMin */
  gapShrinkPerPipe: number;
  gapShrinkMin: number;
  movingGaps: MovingGapConfig | null;
  coins: CoinConfig | null;
  survival: SurvivalConfig | null;
  /** finite course length (pipes) - run is completed when reached */
  courseLength: number | null;
  /** coin multiplier for crossed pipes */
  pipeCoinMultiplier: number;
}

/** Physics is shared by every mode so the "feel" never changes. */
export const PHYSICS = {
  gravity: 0.42,
  flapImpulse: -7.6,
  maxFall: 11,
} as const;

const BASE: Omit<ModeConfig, 'id'> = {
  ...PHYSICS,
  pipeSpeed: 2.9,
  pipeSpacing: 270,
  pipeWidth: 84,
  gapSize: 176,
  gapMinY: 170,
  gapMaxY: GROUND_Y - 160,
  maxGapDelta: 230,
  ceilingKills: false,
  firstPipeX: WORLD_WIDTH + 160,
  speedRampPerPipe: 0,
  speedRampMax: 0,
  gapShrinkPerPipe: 0,
  gapShrinkMin: 176,
  movingGaps: null,
  coins: null,
  survival: null,
  courseLength: null,
  pipeCoinMultiplier: 1,
  lives: 3,
  hearts: 0,
  rival: null,
};

export const MODE_DEFAULTS: Record<ModeId, ModeConfig> = {
  classic: { ...BASE, id: 'classic' },
  adaptive: { ...BASE, id: 'adaptive' },
  hardcore: {
    ...BASE,
    id: 'hardcore',
    pipeSpeed: 3.2,
    gapSize: 158,
    maxGapDelta: 210,
    ceilingKills: true,
    speedRampPerPipe: 0.012,
    speedRampMax: 0.5,
    gapShrinkPerPipe: 0.4,
    gapShrinkMin: 146,
    movingGaps: { chance: 0.35, amplitude: 34, period: 150 },
    pipeCoinMultiplier: 2,
    lives: 1,
  },
  coin_rush: {
    ...BASE,
    id: 'coin_rush',
    gapSize: 182,
    coins: { gapChance: 0.85, arcChance: 0.6, gemChance: 0.06 },
  },
  survival: {
    ...BASE,
    id: 'survival',
    survival: { phaseEvery: 5 },
  },
  daily: {
    ...BASE,
    id: 'daily',
    courseLength: 30,
    coins: { gapChance: 0.5, arcChance: 0.25, gemChance: 0.04 },
  },
  // Story levels are built by levelConfig() in levels.ts; this is only the fallback shape.
  story: {
    ...BASE,
    id: 'story',
    courseLength: 10,
    coins: { gapChance: 0.4, arcChance: 0.2, gemChance: 0.03 },
  },
  versus: {
    ...BASE,
    id: 'versus',
    courseLength: 40,
    coins: { gapChance: 0.5, arcChance: 0.3, gemChance: 0.04 },
    hearts: 0.04,
    rival: { skill: 0.5, name: 'CIRRUS', bird: 'robo' },
  },
};

/**
 * Tunable difficulty parameters and their tested safe limits.
 * Every value the AI brain or an admin chooses is clamped into these ranges.
 * The bot-fairness tests play every corner of this box.
 */
export const DIFFICULTY_LIMITS = {
  pipeSpeed: { min: 2.4, max: 3.6 },
  gapSize: { min: 150, max: 210 },
  pipeSpacing: { min: 240, max: 320 },
  maxGapDelta: { min: 100, max: 260 },
} as const;
export type DifficultyKey = keyof typeof DIFFICULTY_LIMITS;
export type DifficultyParams = Record<DifficultyKey, number>;

export const DEFAULT_DIFFICULTY: DifficultyParams = {
  pipeSpeed: BASE.pipeSpeed,
  gapSize: BASE.gapSize,
  pipeSpacing: BASE.pipeSpacing,
  maxGapDelta: BASE.maxGapDelta,
};

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Round to 3 decimals so configs serialise compactly and reproducibly. */
export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function clampDifficulty(p: Partial<DifficultyParams>): DifficultyParams {
  const out = { ...DEFAULT_DIFFICULTY };
  for (const key of Object.keys(DIFFICULTY_LIMITS) as DifficultyKey[]) {
    const v = p[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[key] = round3(clamp(v, DIFFICULTY_LIMITS[key].min, DIFFICULTY_LIMITS[key].max));
    }
  }
  return out;
}

/** Admin-tunable per-mode overrides (validated & clamped). */
export interface ModeOverrides {
  pipeSpeed?: number;
  gapSize?: number;
  pipeSpacing?: number;
  maxGapDelta?: number;
  ceilingKills?: boolean;
  courseLength?: number | null;
  speedRampPerPipe?: number;
  speedRampMax?: number;
  movingGapChance?: number;
  coinGapChance?: number;
  coinArcChance?: number;
  survivalPhaseEvery?: number;
}

export const OVERRIDE_LIMITS = {
  speedRampPerPipe: { min: 0, max: 0.03 },
  speedRampMax: { min: 0, max: 0.8 },
  movingGapChance: { min: 0, max: 0.6 },
  coinGapChance: { min: 0, max: 1 },
  coinArcChance: { min: 0, max: 1 },
  survivalPhaseEvery: { min: 3, max: 20 },
  courseLength: { min: 5, max: 200 },
} as const;

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Sanitise untrusted override JSON into a safe ModeOverrides object. */
export function sanitizeOverrides(raw: unknown): ModeOverrides {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: ModeOverrides = {};
  for (const key of Object.keys(DIFFICULTY_LIMITS) as DifficultyKey[]) {
    const v = num(o[key]);
    if (v !== undefined) out[key] = round3(clamp(v, DIFFICULTY_LIMITS[key].min, DIFFICULTY_LIMITS[key].max));
  }
  for (const key of Object.keys(OVERRIDE_LIMITS) as (keyof typeof OVERRIDE_LIMITS)[]) {
    const v = num(o[key]);
    if (v !== undefined) {
      const lim = OVERRIDE_LIMITS[key];
      const c = clamp(v, lim.min, lim.max);
      (out as Record<string, number>)[key] = key === 'courseLength' || key === 'survivalPhaseEvery' ? Math.round(c) : round3(c);
    }
  }
  if (typeof o.ceilingKills === 'boolean') out.ceilingKills = o.ceilingKills;
  if (o.courseLength === null) out.courseLength = null;
  return out;
}

/** Build the effective config for a run. */
export function buildModeConfig(
  mode: ModeId,
  overrides: ModeOverrides = {},
  difficulty?: Partial<DifficultyParams>,
): ModeConfig {
  const base = MODE_DEFAULTS[mode];
  const o = sanitizeOverrides(overrides);
  const cfg: ModeConfig = {
    ...base,
    movingGaps: base.movingGaps ? { ...base.movingGaps } : null,
    coins: base.coins ? { ...base.coins } : null,
    survival: base.survival ? { ...base.survival } : null,
    rival: base.rival ? { ...base.rival } : null,
  };
  if (o.pipeSpeed !== undefined) cfg.pipeSpeed = o.pipeSpeed;
  if (o.gapSize !== undefined) cfg.gapSize = o.gapSize;
  if (o.pipeSpacing !== undefined) cfg.pipeSpacing = o.pipeSpacing;
  if (o.maxGapDelta !== undefined) cfg.maxGapDelta = o.maxGapDelta;
  if (o.ceilingKills !== undefined) cfg.ceilingKills = o.ceilingKills;
  if (o.courseLength !== undefined && (mode === 'daily' || o.courseLength === null)) cfg.courseLength = o.courseLength;
  if (o.speedRampPerPipe !== undefined) cfg.speedRampPerPipe = o.speedRampPerPipe;
  if (o.speedRampMax !== undefined) cfg.speedRampMax = o.speedRampMax;
  if (o.movingGapChance !== undefined) {
    cfg.movingGaps = o.movingGapChance > 0 ? { ...(cfg.movingGaps ?? { amplitude: 30, period: 160 }), chance: o.movingGapChance } : null;
  }
  if (o.coinGapChance !== undefined || o.coinArcChance !== undefined) {
    const c = cfg.coins ?? { gapChance: 0, arcChance: 0, gemChance: 0.05 };
    cfg.coins = {
      gapChance: o.coinGapChance ?? c.gapChance,
      arcChance: o.coinArcChance ?? c.arcChance,
      gemChance: c.gemChance,
    };
    if (cfg.coins.gapChance === 0 && cfg.coins.arcChance === 0) cfg.coins = null;
  }
  if (o.survivalPhaseEvery !== undefined && cfg.survival) cfg.survival.phaseEvery = o.survivalPhaseEvery;

  if (mode === 'adaptive' && difficulty) {
    const d = clampDifficulty({ ...DEFAULT_DIFFICULTY, ...difficulty });
    cfg.pipeSpeed = d.pipeSpeed;
    cfg.gapSize = d.gapSize;
    cfg.pipeSpacing = d.pipeSpacing;
    cfg.maxGapDelta = d.maxGapDelta;
  }
  // Keep the shrink floor consistent with the configured gap.
  cfg.gapShrinkMin = Math.min(cfg.gapShrinkMin, cfg.gapSize);
  if (cfg.gapShrinkPerPipe === 0) cfg.gapShrinkMin = cfg.gapSize;
  return cfg;
}

export const MODE_INFO: Record<ModeId, { name: string; tagline: string; description: string }> = {
  classic: {
    name: 'Classic',
    tagline: 'The pure original challenge',
    description: 'Endless pipes, fixed difficulty, one point per pipe. Never adjusted by the AI.',
  },
  adaptive: {
    name: 'Evolve',
    tagline: 'Difficulty that grows with you',
    description:
      'Classic rules with pipe speed, gap size and spacing tuned by the AI Game Brain from your recent runs. Changes are always shown to you. Not ranked.',
  },
  hardcore: {
    name: 'Hardcore',
    tagline: 'Narrow gaps, moving pipes, deadly ceiling',
    description: 'Faster pipes that speed up, shrinking gaps, moving gaps and a deadly ceiling. Pipes pay double coins.',
  },
  coin_rush: {
    name: 'Coin Rush',
    tagline: 'Grab every coin you can',
    description: 'Coins and rare gems float in gaps and arcs between pipes. Every pickup counts.',
  },
  survival: {
    name: 'Survival',
    tagline: 'The weather fights back',
    description: 'Every few pipes the world changes: wind gusts, heavy or light gravity, fog and speed surges.',
  },
  daily: {
    name: 'Daily Challenge',
    tagline: 'One course. Everyone. Today.',
    description: 'A fixed daily course from a shared seed with objectives to earn up to three stars.',
  },
  story: {
    name: 'Sky Race',
    tagline: 'Six worlds. One AI champion.',
    description: 'The story campaign: race the AI champion CIRRUS through six worlds, each harder than the last. Reach the finish line before you run out of lives.',
  },
  versus: {
    name: 'Versus AI',
    tagline: 'You vs CIRRUS, head to head',
    description: 'A 40-pipe duel against the AI rival on the same course. Both have 3 lives. Most points wins.',
  },
};
