/**
 * Deterministic flight simulation.
 *
 * The exact same code runs in the browser (to play) and on the server (to verify
 * a submitted replay). Only +, -, *, / and integer RNG are used on the hot path,
 * so results are bit-identical across JavaScript engines.
 */
import {
  BIRD_RADIUS,
  BIRD_X,
  FLAP_COOLDOWN_FRAMES,
  GROUND_Y,
  MAX_LIVES,
  MAX_RUN_FRAMES,
  RESPAWN_INVULN_FRAMES,
  TICK_RATE,
  WORLD_WIDTH,
  clamp,
  type ModeConfig,
} from './config.js';
import { Rng } from './rng.js';

export type DeathCause = 'pipe_top' | 'pipe_bottom' | 'ground' | 'ceiling';
export type EndReason = DeathCause | 'finish' | 'quit' | 'timeout';

export const SURVIVAL_PHASES = {
  calm: { label: 'Calm skies', gravityMul: 1, wind: 0, speedMul: 1, visual: 'clear' },
  updraft: { label: 'Updraft', gravityMul: 1, wind: -0.05, speedMul: 1, visual: 'windUp' },
  downdraft: { label: 'Downdraft', gravityMul: 1, wind: 0.05, speedMul: 1, visual: 'windDown' },
  heavy: { label: 'Heavy air', gravityMul: 1.12, wind: 0, speedMul: 1, visual: 'heavy' },
  light: { label: 'Thin air', gravityMul: 0.86, wind: 0, speedMul: 1, visual: 'light' },
  fog: { label: 'Fog bank', gravityMul: 1, wind: 0, speedMul: 1, visual: 'fog' },
  surge: { label: 'Speed surge', gravityMul: 1, wind: 0, speedMul: 1.18, visual: 'surge' },
  storm: { label: 'Storm', gravityMul: 1.04, wind: 0.03, speedMul: 1.08, visual: 'storm' },
} as const;
export type SurvivalPhase = keyof typeof SURVIVAL_PHASES;
const PHASE_ROTATION: SurvivalPhase[] = ['updraft', 'downdraft', 'heavy', 'light', 'fog', 'surge', 'storm'];

export interface Pipe {
  id: number;
  x: number;
  prevX: number;
  width: number;
  gap: number;
  baseCenter: number;
  center: number;
  move: { amplitude: number; period: number; offset: number } | null;
  scored: boolean;
  entered: boolean;
}

export interface Coin {
  id: number;
  /** coin (1), gem (5) or heart power-up (+1 life) */
  kind: 'coin' | 'gem' | 'heart';
  x: number;
  prevX: number;
  y: number;
  value: number;
  /** if attached to a moving pipe, coin follows its gap */
  pipeId: number | null;
  taken: boolean;
}

export type SimEvent =
  | { type: 'flap' }
  | { type: 'score'; score: number }
  | { type: 'coin'; value: number; x: number; y: number }
  | { type: 'death'; cause: DeathCause }
  | { type: 'lifeLost'; cause: DeathCause; livesLeft: number }
  | { type: 'heart'; livesLeft: number; gained: boolean; x: number; y: number }
  | { type: 'phase'; phase: SurvivalPhase }
  | { type: 'finish' };

export interface RunSummary {
  mode: string;
  seed: number;
  frames: number;
  durationMs: number;
  score: number;
  coinsCollected: number;
  coinValue: number;
  flaps: number;
  completed: boolean;
  endReason: EndReason;
  deathPipeIndex: number | null;
  /** bird y minus gap centre at the moment of death (negative = above centre) */
  deathOffset: number | null;
  /** bird y minus gap centre when entering each pipe (integers) */
  entryOffsets: number[];
  flapIntervalMean: number;
  flapIntervalStd: number;
  maxSpeed: number;
  phasesSeen: SurvivalPhase[];
  /** lives at the start of the run, lives lost along the way, lives left at the end */
  lives: number;
  livesLost: number;
  livesLeft: number;
  heartsCollected: number;
}

/** Triangle wave in [-1, 1] - avoids Math.sin, which can differ between JS engines. */
export function triangle(t: number, period: number): number {
  const p = (t % period) / period;
  return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
}

function circleRect(cx: number, cy: number, r: number, x1: number, y1: number, x2: number, y2: number): boolean {
  const nx = clamp(cx, x1, x2);
  const ny = clamp(cy, y1, y2);
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < r * r;
}

const MAX_TELEMETRY = 400;

export class FlightSim {
  readonly cfg: ModeConfig;
  readonly seed: number;
  frame = 0;
  bird = { y: 380, prevY: 380, vy: 0 };
  pipes: Pipe[] = [];
  coins: Coin[] = [];
  score = 0;
  coinsCollected = 0;
  coinValue = 0;
  flaps = 0;
  alive = true;
  finished = false;
  endReason: EndReason | null = null;
  phase: SurvivalPhase = 'calm';
  phasesSeen: SurvivalPhase[] = ['calm'];
  speed: number;
  maxSpeed: number;
  livesLeft: number;
  livesLost = 0;
  heartsCollected = 0;
  /** frames of post-respawn invulnerability left */
  invuln = 0;

  private pipeRng: Rng;
  private coinRng: Rng;
  private phaseRng: Rng;
  private heartRng: Rng;
  private spawned = 0;
  private coinIds = 0;
  private lastFlapFrame = -1000;
  private lastCenter: number;
  private lastAmp = 0;
  private flapFrames: number[] = [];
  private deathPipeIndex: number | null = null;
  private deathOffset: number | null = null;
  private entryOffsets: number[] = [];

  constructor(cfg: ModeConfig, seed: number) {
    this.cfg = cfg;
    this.seed = seed >>> 0;
    this.pipeRng = new Rng(this.seed);
    this.coinRng = new Rng((this.seed ^ 0x9e3779b9) >>> 0);
    this.phaseRng = new Rng((this.seed ^ 0x85ebca6b) >>> 0);
    this.heartRng = new Rng((this.seed ^ 0xc2b2ae35) >>> 0);
    // Configs stored before lives existed count as a single life.
    this.livesLeft = Math.max(1, Math.min(MAX_LIVES, Math.round(cfg.lives ?? 1)));
    this.lastCenter = (cfg.gapMinY + cfg.gapMaxY) / 2;
    this.speed = cfg.pipeSpeed;
    this.maxSpeed = cfg.pipeSpeed;
    this.spawnPipe(cfg.firstPipeX);
  }

  /** Deep copy of the full simulation state (used by solvers and tests). */
  clone(): FlightSim {
    const c = Object.create(FlightSim.prototype) as FlightSim;
    Object.assign(c, this);
    const m = c as unknown as Record<string, unknown>;
    m.bird = { ...this.bird };
    m.pipes = this.pipes.map((p) => ({ ...p, move: p.move ? { ...p.move } : null }));
    m.coins = this.coins.map((k) => ({ ...k }));
    m.phasesSeen = this.phasesSeen.slice();
    m.pipeRng = this.pipeRng.clone();
    m.coinRng = this.coinRng.clone();
    m.phaseRng = this.phaseRng.clone();
    m.heartRng = this.heartRng.clone();
    m.flapFrames = this.flapFrames.slice();
    m.entryOffsets = this.entryOffsets.slice();
    return c;
  }

  get running(): boolean {
    return this.alive && !this.finished && this.endReason === null;
  }

  /** Frames until the next flap is allowed (0 = now). */
  get flapReadyIn(): number {
    return Math.max(0, FLAP_COOLDOWN_FRAMES - (this.frame - this.lastFlapFrame));
  }

  /** Is a flap at the current frame allowed by the cooldown rule? */
  canFlap(): boolean {
    return this.frame - this.lastFlapFrame >= FLAP_COOLDOWN_FRAMES;
  }

  /** Gap size for the pipe with index i. */
  gapFor(i: number): number {
    const c = this.cfg;
    return Math.max(c.gapShrinkMin, c.gapSize - i * c.gapShrinkPerPipe);
  }

  private spawnPipe(x: number): void {
    const c = this.cfg;
    const i = this.spawned++;
    const gap = this.gapFor(i);
    const moves = c.movingGaps !== null && i > 1 && this.pipeRng.chance(c.movingGaps.chance);
    const amp = moves ? c.movingGaps!.amplitude : 0;
    // Reachability: limit vertical change by the time available between pipes.
    const travelFrames = (c.pipeSpacing - c.pipeWidth) / (c.pipeSpeed + c.speedRampMax);
    // Moving gaps can be anywhere within ±amplitude, so both amplitudes eat into the budget.
    const slack = amp + this.lastAmp;
    const maxRise = Math.max(20, Math.min(c.maxGapDelta, travelFrames * 3.6) - slack);
    const maxDrop = Math.max(20, Math.min(c.maxGapDelta, travelFrames * 5) - slack);
    const lo = Math.max(c.gapMinY + amp, this.lastCenter - maxRise, gap / 2 + 50 + amp);
    const hi = Math.min(c.gapMaxY - amp, this.lastCenter + maxDrop, GROUND_Y - gap / 2 - 40 - amp);
    const center = i === 0 ? clamp(this.lastCenter + this.pipeRng.range(-60, 60), lo, hi) : this.pipeRng.range(lo, hi);
    const pipe: Pipe = {
      id: i,
      x,
      prevX: x,
      width: c.pipeWidth,
      gap,
      baseCenter: center,
      center,
      move: moves ? { amplitude: amp, period: c.movingGaps!.period, offset: this.pipeRng.int(0, c.movingGaps!.period - 1) } : null,
      scored: false,
      entered: false,
    };
    if (pipe.move) pipe.center = pipe.baseCenter + pipe.move.amplitude * triangle(this.frame + pipe.move.offset, pipe.move.period);
    this.pipes.push(pipe);

    // Heart power-up sits in the gap (never on the first pipes, never with a gap coin).
    const heart = (c.hearts ?? 0) > 0 && i > 2 && this.heartRng.chance(c.hearts);
    if (heart) this.coins.push({ id: this.coinIds++, kind: 'heart', x: x + c.pipeWidth / 2, prevX: x + c.pipeWidth / 2, y: center, value: 0, pipeId: pipe.move ? pipe.id : null, taken: false });

    if (c.coins) {
      const prev = this.pipes.length >= 2 ? this.pipes[this.pipes.length - 2]! : null;
      // Arc of coins between previous pipe and this one.
      if (prev && this.coinRng.chance(c.coins.arcChance)) {
        const startX = prev.x + prev.width;
        const span = x - startX;
        for (let k = 1; k <= 3; k++) {
          const t = k / 4;
          const y = prev.baseCenter + (center - prev.baseCenter) * t - 160 * t * (1 - t);
          this.addCoin(startX + span * t, clamp(y, 60, GROUND_Y - 40), null);
        }
      }
      if (this.coinRng.chance(c.coins.gapChance) && !heart) {
        this.addCoin(x + c.pipeWidth / 2, center, pipe.move ? pipe.id : null);
      }
    }
    this.lastCenter = center;
    this.lastAmp = amp;
  }

  private addCoin(x: number, y: number, pipeId: number | null): void {
    const gem = this.coinRng.chance(this.cfg.coins!.gemChance);
    this.coins.push({ id: this.coinIds++, kind: gem ? 'gem' : 'coin', x, prevX: x, y, value: gem ? 5 : 1, pipeId, taken: false });
  }

  /** Advance the world by one fixed tick. */
  step(flap: boolean): SimEvent[] {
    const events: SimEvent[] = [];
    if (!this.running) return events;
    const c = this.cfg;
    const ph = SURVIVAL_PHASES[this.phase];
    const b = this.bird;
    b.prevY = b.y;

    if (flap && this.canFlap()) {
      b.vy = c.flapImpulse;
      this.lastFlapFrame = this.frame;
      this.flaps++;
      this.flapFrames.push(this.frame);
      events.push({ type: 'flap' });
    }
    b.vy += c.gravity * ph.gravityMul + ph.wind;
    if (b.vy > c.maxFall) b.vy = c.maxFall;
    b.y += b.vy;

    if (b.y - BIRD_RADIUS < 0) {
      if (c.ceilingKills && this.invuln === 0) {
        b.y = BIRD_RADIUS;
        this.die('ceiling', events);
      } else {
        b.y = BIRD_RADIUS;
        if (b.vy < 0) b.vy = 0;
      }
    }

    // Move world
    const ramp = Math.min(this.score * c.speedRampPerPipe, c.speedRampMax);
    this.speed = (c.pipeSpeed + ramp) * ph.speedMul;
    if (this.speed > this.maxSpeed) this.maxSpeed = this.speed;
    for (const p of this.pipes) {
      p.prevX = p.x;
      p.x -= this.speed;
      if (p.move) p.center = p.baseCenter + p.move.amplitude * triangle(this.frame + p.move.offset, p.move.period);
    }
    for (const coin of this.coins) {
      coin.prevX = coin.x;
      coin.x -= this.speed;
      if (coin.pipeId !== null) {
        const p = this.pipes.find((pp) => pp.id === coin.pipeId);
        if (p) coin.y = p.center;
      }
    }
    // Spawn & recycle
    const last = this.pipes[this.pipes.length - 1]!;
    const canSpawn = c.courseLength === null || this.spawned < c.courseLength;
    if (canSpawn && last.x + c.pipeSpacing <= WORLD_WIDTH + c.pipeWidth) {
      this.spawnPipe(last.x + c.pipeSpacing);
    }
    while (this.pipes.length && this.pipes[0]!.x + this.pipes[0]!.width < -40) this.pipes.shift();
    while (this.coins.length && this.coins[0]!.x < -40) this.coins.shift();

    if (this.alive) {
      // Pipe entry telemetry, scoring & collisions (only nearby pipes are tested)
      for (const p of this.pipes) {
        if (!p.entered && p.x <= BIRD_X + BIRD_RADIUS) {
          p.entered = true;
          if (this.entryOffsets.length < MAX_TELEMETRY) this.entryOffsets.push(Math.round(b.y - p.center));
        }
        if (!p.scored && p.x + p.width < BIRD_X) {
          p.scored = true;
          this.score++;
          events.push({ type: 'score', score: this.score });
          if (c.survival && this.score % c.survival.phaseEvery === 0) {
            let next: SurvivalPhase = this.phaseRng.pick(PHASE_ROTATION);
            if (next === this.phase) next = 'calm';
            this.phase = next;
            if (!this.phasesSeen.includes(next)) this.phasesSeen.push(next);
            events.push({ type: 'phase', phase: next });
          }
        }
        if (this.invuln > 0 || !this.alive) continue;
        if (p.x > BIRD_X + BIRD_RADIUS || p.x + p.width < BIRD_X - BIRD_RADIUS) continue;
        const top = p.center - p.gap / 2;
        const bottom = p.center + p.gap / 2;
        if (circleRect(BIRD_X, b.y, BIRD_RADIUS, p.x, -1000, p.x + p.width, top)) {
          this.recordDeathPipe(p);
          this.die('pipe_top', events);
          continue;
        }
        if (circleRect(BIRD_X, b.y, BIRD_RADIUS, p.x, bottom, p.x + p.width, GROUND_Y + 100)) {
          this.recordDeathPipe(p);
          this.die('pipe_bottom', events);
          continue;
        }
      }
    }
    if (this.alive && this.invuln > 0 && b.y + BIRD_RADIUS >= GROUND_Y) {
      // Still shielded after a respawn: bounce off the ground instead of crashing.
      b.y = GROUND_Y - BIRD_RADIUS;
      b.vy = c.flapImpulse * 0.7;
    } else if (this.alive && b.y + BIRD_RADIUS >= GROUND_Y) {
      b.y = GROUND_Y - BIRD_RADIUS;
      const next = this.pipes.find((p) => !p.scored);
      if (next) this.recordDeathPipe(next);
      this.die('ground', events);
    }
    if (this.alive && this.coins.length) {
      const pickR = BIRD_RADIUS + 12;
      for (const coin of this.coins) {
        if (coin.taken) continue;
        const dx = coin.x - BIRD_X;
        if (dx > pickR || dx < -pickR) continue;
        const dy = coin.y - b.y;
        if (dx * dx + dy * dy <= pickR * pickR) {
          coin.taken = true;
          if (coin.kind === 'heart') {
            this.heartsCollected++;
            const gained = this.livesLeft < MAX_LIVES;
            if (gained) this.livesLeft++;
            events.push({ type: 'heart', livesLeft: this.livesLeft, gained, x: coin.x, y: coin.y });
            continue;
          }
          this.coinsCollected++;
          this.coinValue += coin.value;
          events.push({ type: 'coin', value: coin.value, x: coin.x, y: coin.y });
        }
      }
    }
    if (this.alive && c.courseLength !== null && this.score >= c.courseLength) {
      this.finished = true;
      this.endReason = 'finish';
      events.push({ type: 'finish' });
    }
    if (this.invuln > 0) this.invuln--;
    this.frame++;
    if (this.running && this.frame >= MAX_RUN_FRAMES) this.endReason = 'timeout';
    return events;
  }

  private recordDeathPipe(p: Pipe): void {
    this.deathPipeIndex = p.id;
    this.deathOffset = Math.round(this.bird.y - p.center);
  }

  private die(cause: DeathCause, events: SimEvent[]): void {
    if (!this.alive || this.invuln > 0) return;
    if (this.livesLeft > 1) {
      this.livesLeft--;
      this.livesLost++;
      events.push({ type: 'lifeLost', cause, livesLeft: this.livesLeft });
      this.respawn();
      return;
    }
    this.livesLeft = 0;
    this.livesLost++;
    this.alive = false;
    this.endReason = cause;
    events.push({ type: 'death', cause });
  }

  /** Put the bird back in the middle of the gap it was heading for, shielded for a moment. */
  private respawn(): void {
    const b = this.bird;
    const target = this.pipes.find((p) => p.x + p.width >= BIRD_X - BIRD_RADIUS);
    const y = target ? target.center : GROUND_Y / 2;
    b.y = y;
    b.prevY = y;
    b.vy = 0;
    this.invuln = RESPAWN_INVULN_FRAMES;
  }

  /** End the run early (player quit from pause). */
  quit(): void {
    if (this.running) this.endReason = 'quit';
  }

  /** Advance the falling bird after death (visual only, never affects results). */
  stepCorpse(): void {
    const b = this.bird;
    b.prevY = b.y;
    if (b.y + BIRD_RADIUS < GROUND_Y) {
      b.vy = Math.min(b.vy + this.cfg.gravity, this.cfg.maxFall);
      b.y = Math.min(b.y + b.vy, GROUND_Y - BIRD_RADIUS);
    }
  }

  getFlapFrames(): number[] {
    return this.flapFrames.slice();
  }

  summary(): RunSummary {
    const iv: number[] = [];
    for (let i = 1; i < this.flapFrames.length; i++) iv.push(this.flapFrames[i]! - this.flapFrames[i - 1]!);
    const mean = iv.length ? iv.reduce((a, v) => a + v, 0) / iv.length : 0;
    const std = iv.length ? Math.sqrt(iv.reduce((a, v) => a + (v - mean) * (v - mean), 0) / iv.length) : 0;
    return {
      mode: this.cfg.id,
      seed: this.seed,
      frames: this.frame,
      durationMs: Math.round((this.frame * 1000) / TICK_RATE),
      score: this.score,
      coinsCollected: this.coinsCollected,
      coinValue: this.coinValue,
      flaps: this.flaps,
      completed: this.finished,
      endReason: this.endReason ?? 'quit',
      deathPipeIndex: this.deathPipeIndex,
      deathOffset: this.deathOffset,
      entryOffsets: this.entryOffsets.slice(),
      flapIntervalMean: Math.round(mean * 100) / 100,
      flapIntervalStd: Math.round(std * 100) / 100,
      maxSpeed: Math.round(this.maxSpeed * 1000) / 1000,
      phasesSeen: this.phasesSeen.slice(),
      lives: Math.max(1, Math.min(MAX_LIVES, Math.round(this.cfg.lives ?? 1))),
      livesLost: this.livesLost,
      livesLeft: this.livesLeft,
      heartsCollected: this.heartsCollected,
    };
  }
}

/**
 * Simple autopilot used for the home-screen attract mode and the fairness tests.
 * Returns whether to flap this frame.
 */
export function autopilot(sim: FlightSim, skill = 1): boolean {
  if (!sim.running || !sim.canFlap()) return false;
  const target = sim.pipes.find((p) => p.x + p.width > BIRD_X - BIRD_RADIUS * 0.5);
  const b = sim.bird;
  let ty: number;
  if (target) {
    ty = target.center + target.gap * 0.16;
    // When the next pipe is far, start drifting toward it already.
    if (target.x > BIRD_X + 140) {
      const prev = sim.pipes.find((p) => p.scored && p.x + p.width > BIRD_X - 60);
      if (!prev) ty = target.center + target.gap * 0.16;
    }
  } else {
    ty = (GROUND_Y) / 2;
  }
  const jitter = skill >= 1 ? 0 : (1 - skill) * 30 * triangle(sim.frame * 7, 97);
  return b.y > ty + jitter && b.vy > -2.5;
}
