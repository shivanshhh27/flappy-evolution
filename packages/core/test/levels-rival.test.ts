import { describe, expect, it } from 'vitest';
import {
  ADAPT_DOWN,
  ADAPT_RANGE,
  BIRD_X,
  FlightSim,
  LEVELS,
  MAX_LIVES,
  RESPAWN_INVULN_FRAMES,
  RivalPilot,
  buildModeConfig,
  dailyChallengeFor,
  dailyStars,
  duelPoints,
  levelConfig,
  levelStars,
  rivalSkillFor,
  rivalTraits,
  simulateRival,
  solveRun,
  verifyReplay,
  versusRivalSkill,
} from '../src/index.js';

describe('lives', () => {
  it('a crash costs a life and respawns the bird in the next gap, shielded', () => {
    const cfg = buildModeConfig('classic'); // 3 lives
    const sim = new FlightSim(cfg, 7);
    const lost: number[] = [];
    while (sim.running) {
      for (const e of sim.step(false)) if (e.type === 'lifeLost') lost.push(e.livesLeft);
      if (lost.length === 1 && sim.invuln === RESPAWN_INVULN_FRAMES - 1) {
        const target = sim.pipes.find((p) => p.x + p.width >= BIRD_X - 13)!;
        expect(Math.abs(sim.bird.y - target.center)).toBeLessThan(2);
      }
    }
    expect(lost).toEqual([2, 1]);
    expect(sim.livesLeft).toBe(0);
    expect(sim.summary().livesLost).toBe(3);
    expect(sim.endReason).toBe('ground');
  });

  it('one-life modes end on the first crash', () => {
    const sim = new FlightSim(buildModeConfig('hardcore'), 3);
    let lifeEvents = 0;
    while (sim.running) for (const e of sim.step(false)) if (e.type === 'lifeLost') lifeEvents++;
    expect(lifeEvents).toBe(0);
    expect(sim.summary().livesLost).toBe(1);
  });

  it('respawns are deterministic and verified by replay', () => {
    const cfg = buildModeConfig('classic');
    const a = new FlightSim(cfg, 21);
    let f = 0;
    while (a.running) a.step(f++ % 23 === 0);
    const v = verifyReplay(cfg, 21, { flapFrames: a.getFlapFrames(), endFrame: a.frame, clientEnd: 'death', clientScore: a.score, clientCoins: a.coinValue });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.mismatch).toEqual([]);
      expect(v.summary.livesLost).toBe(a.livesLost);
    }
  });

  it('heart power-ups restore a life but never exceed the maximum', () => {
    const cfg = { ...buildModeConfig('classic'), hearts: 1 };
    const sim = new FlightSim(cfg, 5);
    // Fly with the solver's help until a heart is in reach.
    const plan = solveRun(cfg, 5, 6).flapFrames;
    let i = 0;
    let gained = 0;
    let full = 0;
    while (sim.running && sim.score < 6) {
      const flap = plan[i] === sim.frame;
      if (flap) i++;
      for (const e of sim.step(flap)) if (e.type === 'heart') (e.gained ? gained++ : full++);
      expect(sim.livesLeft).toBeLessThanOrEqual(MAX_LIVES);
    }
    expect(gained).toBe(0); // already at full lives: hearts never overfill
    expect(full).toBe(sim.heartsCollected);
  });
});

describe('story levels', () => {
  it('has at least 3 levels, each harder than the last', () => {
    expect(LEVELS.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < LEVELS.length; i++) {
      const a = levelConfig(LEVELS[i - 1]!.level);
      const b = levelConfig(LEVELS[i]!.level);
      expect(b.courseLength!).toBeGreaterThan(a.courseLength!);
      expect(b.pipeSpeed).toBeGreaterThan(a.pipeSpeed);
      expect(b.gapSize).toBeLessThan(a.gapSize);
      expect(LEVELS[i]!.rivalSkill).toBeGreaterThan(LEVELS[i - 1]!.rivalSkill);
    }
  });

  it('every level can be finished without losing a life', () => {
    for (const def of LEVELS) {
      const cfg = levelConfig(def.level);
      const r = solveRun(cfg, 1000 + def.level, def.goal);
      expect(r.success, `level ${def.level}`).toBe(true);
    }
  });

  it('the adaptive rival stays inside each level\'s band, so later levels stay harder', () => {
    for (let i = 0; i < LEVELS.length; i++) {
      const base = LEVELS[i]!.rivalSkill;
      // it sharpens for strong players by up to ADAPT_RANGE ...
      expect(rivalSkillFor(LEVELS[i]!, 100) - base).toBeLessThanOrEqual(ADAPT_RANGE + 1e-9);
      // ... but barely eases off for weak ones, so every race stays a challenge
      expect(base - rivalSkillFor(LEVELS[i]!, 0)).toBeLessThanOrEqual(ADAPT_DOWN + 1e-9);
      if (i > 0) expect(rivalSkillFor(LEVELS[i]!, 0)).toBeGreaterThan(LEVELS[i - 1]!.rivalSkill);
    }
    expect(ADAPT_DOWN).toBeLessThan(ADAPT_RANGE);
    expect(rivalSkillFor(LEVELS[2]!, 90)).toBeGreaterThan(rivalSkillFor(LEVELS[2]!, 10));
  });

  it('CIRRUS is a real challenge from level 1: at standard strength it finishes most races', () => {
    let finished = 0;
    const seeds = [11, 22, 33, 44, 55, 66];
    for (const seed of seeds) if (simulateRival(levelConfig(1), seed).completed) finished++;
    expect(finished).toBeGreaterThanOrEqual(5);
  });

  it('stars: finish, beat the rival, flawless', () => {
    expect(levelStars({ cleared: false, beatRival: true, flawless: true })).toBe(0);
    expect(levelStars({ cleared: true, beatRival: false, flawless: false })).toBe(1);
    expect(levelStars({ cleared: true, beatRival: true, flawless: true })).toBe(3);
  });
});

describe('AI rival (CIRRUS)', () => {
  it('is deterministic: the same seed and skill always fly the same race', () => {
    const cfg = levelConfig(3);
    const a = simulateRival(cfg, 77);
    const b = simulateRival(cfg, 77);
    expect(a).toEqual(b);
  });

  it('flies the same flight live (step by step) as the server simulation', () => {
    const cfg = levelConfig(2);
    const live = new RivalPilot(cfg, 99);
    while (live.running) live.step();
    const server = simulateRival(cfg, 99);
    expect(live.sim.score).toBe(server.score);
    expect(live.sim.frame).toBe(server.frames);
  });

  it('a smarter rival does better on average', () => {
    const cfg = buildModeConfig('versus');
    const avg = (skill: number) => {
      let total = 0;
      for (let seed = 1; seed <= 6; seed++) total += simulateRival({ ...cfg, rival: { skill, name: 'CIRRUS', bird: 'robo' } }, seed).points;
      return total / 6;
    };
    expect(avg(0.9)).toBeGreaterThan(avg(0.1));
  });

  it('skill changes how it thinks', () => {
    const lo = rivalTraits(0.1);
    const hi = rivalTraits(0.9);
    expect(hi.horizon).toBeGreaterThan(lo.horizon);
    expect(hi.nodeBudget).toBeGreaterThan(lo.nodeBudget);
    expect(hi.mistakeChance).toBeLessThan(lo.mistakeChance);
    expect(versusRivalSkill(80, 'matched')).toBeGreaterThan(versusRivalSkill(20, 'matched'));
    expect(versusRivalSkill(50, 'hard')).toBeGreaterThan(versusRivalSkill(50, 'easy'));
  });

  it('points reward pipes, coins and lives kept at the finish', () => {
    expect(duelPoints({ score: 10, coinValue: 4, completed: true, livesLeft: 2 })).toBe(100 + 20 + 50);
    expect(duelPoints({ score: 10, coinValue: 4, completed: false, livesLeft: 0 })).toBe(120);
  });
});

describe('daily flawless objective', () => {
  it('needs the course finished with no lives lost', () => {
    let ch = dailyChallengeFor('2026-12-11');
    for (let d = 1; !ch.objectives.some((o) => o.kind === 'flawless') && d < 40; d++) ch = dailyChallengeFor(`2026-11-${String(d).padStart(2, '0')}`);
    const idx = ch.objectives.findIndex((o) => o.kind === 'flawless');
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(dailyStars(ch, { completed: true, coinValue: 0, flaps: 999, score: 30, livesLost: 0 })[idx]).toBe(true);
    expect(dailyStars(ch, { completed: true, coinValue: 0, flaps: 999, score: 30, livesLost: 1 })[idx]).toBe(false);
  });
});
