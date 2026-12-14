/**
 * Fairness solver: searches for a sequence of flaps that survives a course.
 * Used by tests and by the server to reject admin/AI configurations that would
 * produce impossible runs. Runs offline only - never during gameplay.
 */
import type { ModeConfig } from './config.js';
import { FlightSim, autopilot } from './sim.js';

export interface SolveResult {
  success: boolean;
  score: number;
  frames: number;
  flapFrames: number[];
  endReason: string | null;
}

export function solveRun(
  cfg: ModeConfig,
  seed: number,
  targetPipes: number,
  opts: { horizon?: number; maxFrames?: number; nodeBudget?: number } = {},
): SolveResult {
  const horizon = opts.horizon ?? 84;
  const maxFrames = opts.maxFrames ?? targetPipes * 400 + 600;
  const nodeBudget = opts.nodeBudget ?? 60_000;
  let nodes = 0;
  const sim = new FlightSim(cfg, seed);

  const dfs = (s: FlightSim, depth: number, failed: Set<string>): boolean[] | null => {
    // Losing a life counts as failure: a fair course must be beatable without crashing.
    if (!s.alive || s.livesLost > sim.livesLost) return null;
    if (depth === 0 || !s.running) return [];
    if (++nodes > nodeBudget) return null;
    const key = `${s.frame}|${Math.round(s.bird.y * 2)}|${Math.round(s.bird.vy * 4)}|${s.flapReadyIn}`;
    if (failed.has(key)) return null;
    const pref = autopilot(s);
    const options = s.canFlap() ? [pref, !pref] : [false];
    for (const a of options) {
      const c = s.clone();
      c.step(a);
      const rest = dfs(c, depth - 1, failed);
      if (rest) {
        rest.unshift(a);
        return rest;
      }
    }
    failed.add(key);
    return null;
  };

  while (sim.running && sim.score < targetPipes && sim.frame < maxFrames) {
    nodes = 0;
    const plan = dfs(sim, horizon, new Set());
    if (!plan || plan.length === 0) {
      sim.step(autopilot(sim));
      continue;
    }
    const n = Math.max(1, Math.floor(plan.length / 4));
    for (let i = 0; i < n && sim.running; i++) sim.step(plan[i]!);
  }
  return {
    success: (sim.score >= targetPipes || sim.finished) && sim.livesLost === 0,
    score: sim.score,
    frames: sim.frame,
    flapFrames: sim.getFlapFrames(),
    endReason: sim.endReason,
  };
}
