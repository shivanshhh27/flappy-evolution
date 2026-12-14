import { describe, expect, it } from 'vitest';
import {
  BIRD_RADIUS,
  BIRD_X,
  DIFFICULTY_LIMITS,
  FLAP_COOLDOWN_FRAMES,
  FlightSim,
  GROUND_Y,
  MODE_IDS,
  PHYSICS,
  Rng,
  autopilot,
  buildModeConfig,
  dailyChallengeFor,
  dailyConfig,
  hashString,
  sanitizeOverrides,
  solveRun,
  triangle,
  verifyReplay,
  type ModeConfig,
} from '../src/index.js';

function play(cfg: ModeConfig, seed: number, maxFrames = 20000, skill = 1) {
  const sim = new FlightSim(cfg, seed);
  while (sim.running && sim.frame < maxFrames) sim.step(autopilot(sim, skill));
  return sim;
}

describe('rng', () => {
  it('is deterministic for a seed and spreads values', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    const xs = Array.from({ length: 1000 }, () => a.next());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b.next()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(new Set(xs.map((x) => Math.floor(x * 10))).size).toBe(10);
  });
  it('hashString is stable', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });
});

describe('bird physics', () => {
  it('falls under gravity and is capped at terminal velocity', () => {
    const sim = new FlightSim(buildModeConfig('classic'), 1);
    const y0 = sim.bird.y;
    sim.step(false);
    expect(sim.bird.vy).toBeCloseTo(PHYSICS.gravity, 10);
    expect(sim.bird.y).toBeCloseTo(y0 + PHYSICS.gravity, 10);
    for (let i = 0; i < 40 && sim.running; i++) sim.step(false);
    expect(sim.bird.vy).toBeLessThanOrEqual(PHYSICS.maxFall);
  });

  it('flap sets upward velocity and respects the cooldown', () => {
    const sim = new FlightSim(buildModeConfig('classic'), 1);
    const ev = sim.step(true);
    expect(ev.some((e) => e.type === 'flap')).toBe(true);
    expect(sim.bird.vy).toBeCloseTo(PHYSICS.flapImpulse + PHYSICS.gravity, 10);
    for (let i = 1; i < FLAP_COOLDOWN_FRAMES; i++) {
      expect(sim.step(true).some((e) => e.type === 'flap')).toBe(false);
    }
    expect(sim.step(true).some((e) => e.type === 'flap')).toBe(true);
    expect(sim.flaps).toBe(2);
  });

  it('dies on the ground when never flapping', () => {
    const sim = new FlightSim({ ...buildModeConfig('classic'), lives: 1 }, 7);
    while (sim.running) sim.step(false);
    expect(sim.endReason).toBe('ground');
    expect(sim.bird.y + BIRD_RADIUS).toBeLessThanOrEqual(GROUND_Y + 1e-9);
    expect(sim.score).toBe(0);
  });

  it('classic ceiling clamps, hardcore ceiling kills', () => {
    const classic = new FlightSim(buildModeConfig('classic'), 3);
    for (let i = 0; i < 60; i++) classic.step(i % FLAP_COOLDOWN_FRAMES === 0);
    expect(classic.alive).toBe(true);
    expect(classic.bird.y).toBeGreaterThanOrEqual(BIRD_RADIUS);

    const hard = new FlightSim(buildModeConfig('hardcore'), 3);
    for (let i = 0; i < 120 && hard.running; i++) hard.step(i % FLAP_COOLDOWN_FRAMES === 0);
    expect(hard.endReason).toBe('ceiling');
  });
});

describe('pipes and collisions', () => {
  it('generates gaps within bounds with bounded vertical change', () => {
    for (const mode of MODE_IDS) {
      const cfg = buildModeConfig(mode);
      const sim = new FlightSim(cfg, hashString(mode));
      let prev: number | null = null;
      const seen = new Set<number>();
      for (let f = 0; f < 6000; f++) {
        // keep bird alive artificially (centred in the nearest gap) to observe generation
        const near = sim.pipes.find((p) => p.x + p.width > BIRD_X - BIRD_RADIUS - 6);
        sim.bird.y = (near ? near.center : 380) - PHYSICS.gravity;
        sim.bird.vy = 0;
        sim.step(false);
        if (!sim.running) break;
        for (const p of sim.pipes) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          expect(p.baseCenter - p.gap / 2).toBeGreaterThan(0);
          expect(p.baseCenter + p.gap / 2).toBeLessThan(GROUND_Y);
          if (prev !== null) expect(Math.abs(p.baseCenter - prev)).toBeLessThanOrEqual(cfg.maxGapDelta + 1e-9);
          prev = p.baseCenter;
        }
      }
      expect(seen.size).toBeGreaterThan(5);
    }
  });

  it('detects top and bottom pipe collisions precisely', () => {
    const cfg = { ...buildModeConfig('classic'), lives: 1 };
    const sim = new FlightSim(cfg, 11);
    const p = sim.pipes[0]!;
    // Place pipe right at the bird and the bird just inside the top pipe.
    p.x = BIRD_X - 10;
    p.center = p.baseCenter = 400;
    sim.bird.y = 400 - p.gap / 2 + BIRD_RADIUS - 2 - PHYSICS.gravity;
    sim.bird.vy = 0;
    sim.step(false);
    expect(sim.endReason).toBe('pipe_top');

    const sim2 = new FlightSim(cfg, 11);
    const p2 = sim2.pipes[0]!;
    p2.x = BIRD_X - 10;
    p2.center = p2.baseCenter = 400;
    sim2.bird.y = 400 + p2.gap / 2 - BIRD_RADIUS + 2 - PHYSICS.gravity;
    sim2.bird.vy = 0;
    sim2.step(false);
    expect(sim2.endReason).toBe('pipe_bottom');

    const sim3 = new FlightSim(cfg, 11);
    const p3 = sim3.pipes[0]!;
    p3.x = BIRD_X - 10;
    p3.center = p3.baseCenter = 400;
    sim3.bird.y = 400 - PHYSICS.gravity; // dead centre of the gap
    sim3.bird.vy = 0;
    sim3.step(false);
    expect(sim3.alive).toBe(true);
  });

  it('scores exactly once per crossed pipe', () => {
    const sim = play(buildModeConfig('classic'), 12345, 3000);
    const crossed = sim.pipes.filter((p) => p.scored).length;
    expect(sim.score).toBeGreaterThan(5);
    // every scored pipe has fully passed the bird
    for (const p of sim.pipes.filter((pp) => pp.scored)) expect(p.x + p.width).toBeLessThan(BIRD_X);
    expect(crossed).toBeLessThanOrEqual(sim.score);
  });

  it('triangle wave stays in range', () => {
    for (let t = 0; t < 1000; t++) {
      const v = triangle(t, 150);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('determinism & replay verification', () => {
  it('identical inputs produce identical results', () => {
    const cfg = buildModeConfig('coin_rush');
    const a = play(cfg, 999);
    const b = new FlightSim(cfg, 999);
    const flaps = a.getFlapFrames();
    let i = 0;
    while (b.running && b.frame < a.frame) {
      const f = flaps[i] === b.frame;
      if (f) i++;
      b.step(f);
    }
    expect(b.summary()).toEqual(a.summary());
  });

  it('verifies an honest replay and recomputes score server-side', () => {
    const cfg = buildModeConfig('classic');
    const sim = play(cfg, 2024, 20000, 0.4);
    if (sim.running) sim.quit();
    const s = sim.summary();
    const v = verifyReplay(cfg, 2024, {
      flapFrames: sim.getFlapFrames(),
      endFrame: sim.frame,
      clientEnd: s.endReason === 'quit' ? 'quit' : 'death',
      clientScore: s.score,
      clientCoins: s.coinValue,
    });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.summary.score).toBe(s.score);
      expect(v.mismatch).toEqual([]);
    }
  });

  it('ignores an inflated client score and flags the mismatch', () => {
    const cfg = buildModeConfig('classic');
    const sim = play(cfg, 77, 3000);
    if (sim.running) sim.quit();
    const v = verifyReplay(cfg, 77, {
      flapFrames: sim.getFlapFrames(),
      endFrame: sim.frame,
      clientEnd: sim.endReason === 'quit' ? 'quit' : 'death',
      clientScore: 9999,
      clientCoins: 0,
    });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.summary.score).toBe(sim.score);
      expect(v.mismatch.join()).toContain('score mismatch');
    }
  });

  it('rejects malformed replays', () => {
    const cfg = buildModeConfig('classic');
    const base = { endFrame: 100, clientEnd: 'death' as const, clientScore: 0, clientCoins: 0 };
    expect(verifyReplay(cfg, 1, { ...base, flapFrames: [5, 3] }).ok).toBe(false);
    expect(verifyReplay(cfg, 1, { ...base, flapFrames: [1, 2] }).ok).toBe(false); // cooldown
    expect(verifyReplay(cfg, 1, { ...base, flapFrames: [1.5] }).ok).toBe(false);
    expect(verifyReplay(cfg, 1, { ...base, flapFrames: [150] }).ok).toBe(false);
    expect(verifyReplay(cfg, 1, { ...base, endFrame: 0, flapFrames: [] }).ok).toBe(false);
    expect(verifyReplay(cfg, 1, { ...base, endFrame: 10_000_000, flapFrames: [] }).ok).toBe(false);
  });

  it('a fabricated "death" at a late frame does not grant extra score', () => {
    const cfg = { ...buildModeConfig('classic'), lives: 1 };
    // No flaps: bird hits ground quickly, but client claims it lived 5000 frames.
    const v = verifyReplay(cfg, 5, { flapFrames: [], endFrame: 5000, clientEnd: 'death', clientScore: 30, clientCoins: 0 });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.summary.score).toBe(0);
      expect(v.summary.endReason).toBe('ground');
      expect(v.mismatch.length).toBeGreaterThan(0);
    }
  });

  it('quit mid-run is accepted as a quit at that frame', () => {
    const cfg = buildModeConfig('classic');
    const sim = new FlightSim(cfg, 8);
    for (let i = 0; i < 200; i++) sim.step(autopilot(sim));
    const v = verifyReplay(cfg, 8, { flapFrames: sim.getFlapFrames(), endFrame: 200, clientEnd: 'quit', clientScore: sim.score, clientCoins: 0 });
    expect(v.ok && v.summary.endReason).toBe('quit');
    expect(v.ok && v.mismatch).toEqual([]);
  });
});

describe('fairness: every mode and difficulty corner is beatable', () => {
  const corners: Array<Partial<Record<keyof typeof DIFFICULTY_LIMITS, number>>> = [];
  for (const speed of [DIFFICULTY_LIMITS.pipeSpeed.min, DIFFICULTY_LIMITS.pipeSpeed.max])
    for (const gap of [DIFFICULTY_LIMITS.gapSize.min, DIFFICULTY_LIMITS.gapSize.max])
      for (const spacing of [DIFFICULTY_LIMITS.pipeSpacing.min, DIFFICULTY_LIMITS.pipeSpacing.max])
        corners.push({ pipeSpeed: speed, gapSize: gap, pipeSpacing: spacing, maxGapDelta: DIFFICULTY_LIMITS.maxGapDelta.max });

  it.each(corners.map((c, i) => [i, c] as const))('adaptive corner %i is solvable for 40 pipes', (_i, corner) => {
    const cfg = buildModeConfig('adaptive', {}, corner);
    for (let seed = 1; seed <= 3; seed++) {
      const r = solveRun(cfg, seed * 7919, 40);
      expect(r.success, `seed ${seed} ended ${r.endReason} at ${r.score}`).toBe(true);
    }
  });

  it.each(MODE_IDS.filter((m) => m !== 'daily'))('%s mode is solvable for 60 pipes on many seeds', (mode) => {
    const cfg = buildModeConfig(mode);
    for (let seed = 1; seed <= 4; seed++) {
      const r = solveRun(cfg, seed * 104729, 60);
      expect(r.success, `${mode} seed ${seed} ended ${r.endReason} at ${r.score}`).toBe(true);
    }
  });

  it('solver output is a valid replay that the server accepts', () => {
    const cfg = buildModeConfig('hardcore');
    const r = solveRun(cfg, 4242, 25);
    const v = verifyReplay(cfg, 4242, { flapFrames: r.flapFrames, endFrame: r.frames, clientEnd: 'quit', clientScore: r.score, clientCoins: 0 });
    expect(v.ok && v.summary.score).toBe(r.score);
  });

  it('the casual autopilot reaches double digits in classic (attract mode sanity)', () => {
    const sim = play(buildModeConfig('classic'), 31337, 6000);
    expect(sim.score).toBeGreaterThanOrEqual(10);
  });

  it('daily courses are completable for a year of dates', () => {
    const start = Date.UTC(2026, 0, 1);
    for (let d = 0; d < 365; d += 9) {
      const day = new Date(start + d * 86400000).toISOString().slice(0, 10);
      const ch = dailyChallengeFor(day);
      const r = solveRun(dailyConfig(ch), ch.seed, ch.courseLength);
      expect(r.success, `${day} ended ${r.endReason} at ${r.score}/${ch.courseLength}`).toBe(true);
    }
  });

  it('sanitizeOverrides clamps hostile admin input', () => {
    const o = sanitizeOverrides({ pipeSpeed: 99, gapSize: -5, ceilingKills: 'yes', courseLength: 1e9, foo: 1 });
    expect(o.pipeSpeed).toBe(DIFFICULTY_LIMITS.pipeSpeed.max);
    expect(o.gapSize).toBe(DIFFICULTY_LIMITS.gapSize.min);
    expect(o.ceilingKills).toBeUndefined();
    expect(o.courseLength).toBe(200);
    expect((o as Record<string, unknown>).foo).toBeUndefined();
  });
});
