import { randomUUID } from 'node:crypto';
import { FlightSim, autopilot, encodeFlaps, solveRun, type ModeConfig } from '@flappy/core';
import { buildApp } from '../src/app.js';
import { createLocalVerifier, signLocalToken } from '../src/auth.js';
import { createPgliteDb, LOCAL_AUTH_BOOTSTRAP, type Db } from '../src/db.js';
import { loadEnv } from '../src/env.js';
import { runMigrations } from '../src/migrate.js';
import type { Ctx } from '../src/services/common.js';

export const SECRET = 'test-secret-test-secret-test-secret';

export async function setup() {
  const db: Db = await createPgliteDb();
  await db.exec(LOCAL_AUTH_BOOTSTRAP);
  await runMigrations(db);
  let clock = new Date('2026-12-10T12:00:00Z');
  const env = loadEnv({ NODE_ENV: 'test', LOCAL_JWT_SECRET: SECRET, RUNS_PER_MINUTE: '20', RUNS_PER_DAY: '1500' } as NodeJS.ProcessEnv);
  const ctx: Ctx = {
    db,
    env,
    polisher: null,
    now: () => clock,
    deleteAuthUser: async (id) => {
      await db.query('delete from auth.users where id = $1', [id]);
      return true;
    },
  };
  const verify = createLocalVerifier(SECRET);
  const app = await buildApp({ ctx, verify, httpRateLimit: false });

  const api = async (method: string, url: string, token?: string, body?: unknown) => {
    const res = await app.inject({
      method: method as 'GET',
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: body === undefined ? undefined : (body as object),
    });
    const json = res.body ? JSON.parse(res.body) : null;
    return { status: res.statusCode, body: json };
  };

  const createUser = async (opts: { anonymous?: boolean; email?: string } = {}) => {
    const id = randomUUID();
    const email = opts.anonymous ? null : (opts.email ?? `${id.slice(0, 8)}@example.test`);
    await db.query('insert into auth.users (id, email, is_anonymous) values ($1,$2,$3)', [id, email, !!opts.anonymous]);
    const token = await signLocalToken(SECRET, { id, email, isAnonymous: !!opts.anonymous });
    await api('GET', '/api/me', token);
    return { id, token };
  };

  /** Start a run, play it honestly (solver or autopilot), advance the clock, return a submit body. */
  const playRun = async (token: string, mode: string, opts: { pipes?: number; die?: boolean; start?: Record<string, unknown> } = {}) => {
    const start = await api('POST', '/api/runs/start', token, { mode, idempotencyKey: randomUUID(), ...opts.start });
    if (start.status !== 200) throw new Error(`start failed ${start.status} ${JSON.stringify(start.body)}`);
    const { sessionId, seed, config } = start.body as { sessionId: string; seed: number; config: ModeConfig };
    let flapFrames: number[];
    let endFrame: number;
    let clientEnd: 'death' | 'finish' | 'quit';
    let score: number;
    let coins: number;
    if (opts.die) {
      const sim = new FlightSim(config, seed);
      const limit = (opts.pipes ?? 0) > 0 ? opts.pipes! : 0;
      while (sim.running) sim.step(sim.score < limit ? autopilot(sim) : false);
      flapFrames = sim.getFlapFrames();
      endFrame = sim.frame;
      clientEnd = sim.finished ? 'finish' : 'death';
      score = sim.score;
      coins = sim.coinValue;
    } else {
      const r = solveRun(config, seed, opts.pipes ?? 5);
      const sim = new FlightSim(config, seed);
      let i = 0;
      while (sim.running && sim.frame < r.frames) {
        const f = r.flapFrames[i] === sim.frame;
        if (f) i++;
        sim.step(f);
      }
      flapFrames = r.flapFrames;
      endFrame = sim.frame;
      clientEnd = sim.finished ? 'finish' : sim.alive ? 'quit' : 'death';
      score = sim.score;
      coins = sim.coinValue;
    }
    clock = new Date(clock.getTime() + Math.ceil((endFrame * 1000) / 60) + 2000);
    return { sessionId, seed, config, body: { sessionId, flaps: encodeFlaps(flapFrames), endFrame, clientEnd, clientScore: score, clientCoins: coins }, score };
  };

  return {
    db,
    ctx,
    app,
    api,
    createUser,
    playRun,
    setClock: (d: Date) => {
      clock = d;
    },
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
    now: () => clock,
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof setup>>;
