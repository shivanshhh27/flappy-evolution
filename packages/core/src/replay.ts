/**
 * Replay verification: the server re-simulates a run from its seed, config and
 * recorded flap frames. The server's result is authoritative - client-reported
 * scores are only used to detect tampering / desync.
 */
import { FLAP_COOLDOWN_FRAMES, MAX_RUN_FRAMES, type ModeConfig } from './config.js';
import { FlightSim, type RunSummary } from './sim.js';

export interface ReplayInput {
  flapFrames: number[];
  endFrame: number;
  /** what the client says happened */
  clientEnd: 'death' | 'finish' | 'quit';
  clientScore: number;
  clientCoins: number;
}

export type ReplayVerdict =
  | { ok: true; summary: RunSummary; mismatch: string[] }
  | { ok: false; error: string };

/** Structural validation of untrusted replay input (cheap, done before simulation). */
export function validateReplayInput(input: ReplayInput): string | null {
  const { flapFrames, endFrame } = input;
  if (!Number.isInteger(endFrame) || endFrame < 1 || endFrame > MAX_RUN_FRAMES) return 'invalid endFrame';
  if (!Array.isArray(flapFrames)) return 'flapFrames must be an array';
  if (flapFrames.length > Math.ceil(endFrame / FLAP_COOLDOWN_FRAMES) + 1) return 'too many flaps';
  let prev = -FLAP_COOLDOWN_FRAMES;
  for (const f of flapFrames) {
    if (!Number.isInteger(f) || f < 0) return 'flap frames must be non-negative integers';
    if (f >= endFrame) return 'flap after end of run';
    if (f - prev < FLAP_COOLDOWN_FRAMES) return 'flaps violate cooldown / not increasing';
    prev = f;
  }
  if (!Number.isInteger(input.clientScore) || input.clientScore < 0) return 'invalid clientScore';
  if (!Number.isInteger(input.clientCoins) || input.clientCoins < 0) return 'invalid clientCoins';
  if (!['death', 'finish', 'quit'].includes(input.clientEnd)) return 'invalid end type';
  return null;
}

export function verifyReplay(cfg: ModeConfig, seed: number, input: ReplayInput): ReplayVerdict {
  const err = validateReplayInput(input);
  if (err) return { ok: false, error: err };

  const sim = new FlightSim(cfg, seed);
  let fi = 0;
  const flaps = input.flapFrames;
  while (sim.running && sim.frame < input.endFrame) {
    const flap = fi < flaps.length && flaps[fi] === sim.frame;
    if (flap) fi++;
    sim.step(flap);
  }
  const mismatch: string[] = [];
  if (fi < flaps.length) mismatch.push('flaps recorded after the simulated end of run');
  if (input.clientEnd === 'quit' && sim.running) sim.quit();
  if (sim.running) {
    // Client says it died/finished but the simulation is still flying at endFrame.
    mismatch.push(`client reported ${input.clientEnd} at frame ${input.endFrame} but simulation was still running`);
    sim.quit();
  }
  if (sim.frame !== input.endFrame) mismatch.push(`end frame mismatch (client ${input.endFrame}, server ${sim.frame})`);
  const summary = sim.summary();
  if (summary.score !== input.clientScore) mismatch.push(`score mismatch (client ${input.clientScore}, server ${summary.score})`);
  if (summary.coinValue !== input.clientCoins) mismatch.push(`coin mismatch (client ${input.clientCoins}, server ${summary.coinValue})`);
  return { ok: true, summary, mismatch };
}

/** Compact encoding of flap frames as deltas (smaller payloads). */
export function encodeFlaps(frames: number[]): number[] {
  const out: number[] = [];
  let prev = 0;
  for (const f of frames) {
    out.push(f - prev);
    prev = f;
  }
  return out;
}

export function decodeFlaps(deltas: number[]): number[] {
  const out: number[] = [];
  let acc = 0;
  for (const d of deltas) {
    acc += d;
    out.push(acc);
  }
  return out;
}
