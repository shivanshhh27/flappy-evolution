/**
 * CIRRUS - the AI rival that races the player on the same course.
 *
 * How it thinks (every few frames):
 *   1. Perceive: find the next gap and choose where to aim inside it.
 *   2. Plan: depth-first search over "flap / don't flap" futures using the real
 *      game simulation, discarding any future that costs a life, and preferring
 *      moves that steer toward its aim point.
 *   3. Act: follow the first part of the plan, then re-plan.
 *
 * Skill (0..1) sets how far ahead it looks, how many futures it may examine,
 * how precisely it aims, and how often it makes a human-like mistake (it
 * misjudges a gap and flies without planning). Everything is seeded from the
 * run's seed, so the rival's flight is fully deterministic: the browser shows it
 * live and the server re-computes exactly the same result to judge who won.
 */
import { BIRD_RADIUS, BIRD_X, GROUND_Y, clamp, type ModeConfig } from './config.js';
import { Rng } from './rng.js';
import { FlightSim, type SimEvent } from './sim.js';

export interface RivalTraits {
  /** frames of future simulated per plan */
  horizon: number;
  /** most futures examined per plan */
  nodeBudget: number;
  /** re-plan every N frames (slower reactions at low skill) */
  replanEvery: number;
  /** random aim offset inside the gap, px */
  aimNoise: number;
  /** chance per pipe of misjudging the gap */
  mistakeChance: number;
}

export function rivalTraits(skill: number): RivalTraits {
  const s = clamp(skill, 0, 1);
  return {
    horizon: Math.round(14 + 36 * s),
    nodeBudget: Math.round(40 + 220 * s),
    replanEvery: Math.round(6 - 3 * s),
    aimNoise: Math.round(46 * (1 - s)),
    mistakeChance: Math.round((0.2 * Math.pow(1 - s, 1.6) + 0.004) * 1000) / 1000,
  };
}

/** Human-readable description of the rival's brain (shown on the level screen). */
export function describeRival(skill: number): string {
  const t = rivalTraits(skill);
  const lookAhead = (t.horizon / 60).toFixed(1);
  const miss = Math.max(1, Math.round(1 / t.mistakeChance));
  return `Plans ${lookAhead}s ahead, checks up to ${t.nodeBudget} futures per decision, misjudges about 1 gap in ${miss}.`;
}

export class RivalPilot {
  readonly sim: FlightSim;
  readonly traits: RivalTraits;
  private rng: Rng;
  private plan: boolean[] = [];
  private planned = 0;
  /** per pipe: aim offset from gap centre and whether this gap is misjudged */
  private aims = new Map<number, { offset: number; mistake: boolean }>();

  constructor(cfg: ModeConfig, seed: number) {
    this.sim = new FlightSim(cfg, seed);
    this.traits = rivalTraits(cfg.rival?.skill ?? 0.5);
    this.rng = new Rng((seed ^ 0x5bd1e995) >>> 0);
  }

  get running(): boolean {
    return this.sim.running;
  }

  /** Advance the rival one tick. */
  step(): SimEvent[] {
    if (!this.sim.running) return [];
    return this.sim.step(this.decide());
  }

  private aimFor(sim: FlightSim): { y: number; mistake: boolean } {
    const target = sim.pipes.find((p) => p.x + p.width > BIRD_X - BIRD_RADIUS * 0.5);
    if (!target) return { y: GROUND_Y / 2, mistake: false };
    let a = this.aims.get(target.id);
    if (!a && sim === this.sim) {
      // Decided once per pipe, in course order, so it is deterministic.
      const mistake = this.rng.chance(this.traits.mistakeChance);
      const offset = mistake
        ? (this.rng.chance(0.5) ? -1 : 1) * target.gap * 0.62
        : this.rng.range(-1, 1) * Math.min(this.traits.aimNoise, target.gap * 0.28);
      a = { offset, mistake };
      this.aims.set(target.id, a);
    }
    return { y: target.center + target.gap * 0.12 + (a?.offset ?? 0), mistake: a?.mistake ?? false };
  }

  /** Steer toward an aim height - the "instinct" used to order the search. */
  private instinct(sim: FlightSim, aimY: number): boolean {
    if (!sim.canFlap()) return false;
    return sim.bird.y > aimY && sim.bird.vy > -2.5;
  }

  private decide(): boolean {
    const sim = this.sim;
    const aim = this.aimFor(sim);
    if (aim.mistake) {
      // Misjudged this gap: flies on instinct toward the wrong height (like a human slip).
      this.plan = [];
      return this.instinct(sim, aim.y);
    }
    if (this.plan.length === 0 || sim.frame - this.planned >= this.traits.replanEvery) {
      this.plan = this.search(aim.y) ?? [];
      this.planned = sim.frame;
    }
    const next = this.plan.shift();
    return next ?? this.instinct(sim, aim.y);
  }

  /** Bounded depth-first search for a sequence of inputs that keeps every life. */
  private search(aimY: number): boolean[] | null {
    const root = this.sim;
    const lost = root.livesLost;
    let nodes = 0;
    const budget = this.traits.nodeBudget;
    const failed = new Set<string>();
    const dfs = (s: FlightSim, depth: number): boolean[] | null => {
      if (!s.alive || s.livesLost > lost) return null;
      if (depth === 0 || !s.running) return [];
      if (++nodes > budget) return null;
      const key = `${s.frame}|${Math.round(s.bird.y * 2)}|${Math.round(s.bird.vy * 4)}|${s.flapReadyIn}`;
      if (failed.has(key)) return null;
      const pref = this.instinct(s, aimY);
      const options = s.canFlap() ? [pref, !pref] : [false];
      for (const a of options) {
        const c = s.clone();
        c.step(a);
        const rest = dfs(c, depth - 1);
        if (rest) {
          rest.unshift(a);
          return rest;
        }
      }
      failed.add(key);
      return null;
    };
    return dfs(root, this.traits.horizon);
  }
}

export interface RivalResult {
  score: number;
  coinValue: number;
  livesLost: number;
  livesLeft: number;
  completed: boolean;
  frames: number;
  points: number;
}

/** Fly the rival through the whole course (used by the server to judge a duel). */
export function simulateRival(cfg: ModeConfig, seed: number, maxFrames = 60 * 60 * 10): RivalResult {
  const r = new RivalPilot(cfg, seed);
  while (r.running && r.sim.frame < maxFrames) r.step();
  const s = r.sim;
  const res = { score: s.score, coinValue: s.coinValue, livesLost: s.livesLost, livesLeft: s.livesLeft, completed: s.finished, frames: s.frame };
  return { ...res, points: duelPoints(res) };
}

/**
 * Points used to decide Story and Versus duels:
 * 10 per pipe, 5 per coin value, and 25 per life left when the course is finished.
 */
export function duelPoints(r: { score: number; coinValue: number; completed: boolean; livesLeft: number }): number {
  return r.score * 10 + r.coinValue * 5 + (r.completed ? r.livesLeft * 25 : 0);
}

export function pointsBreakdown(r: { score: number; coinValue: number; completed: boolean; livesLeft: number }) {
  return {
    pipes: r.score * 10,
    coins: r.coinValue * 5,
    lives: r.completed ? r.livesLeft * 25 : 0,
    total: duelPoints(r),
  };
}
