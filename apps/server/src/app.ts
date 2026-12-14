/**
 * HTTP API. All input is validated with zod; all economy logic lives in services/*.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { z, ZodError } from 'zod';
import {
  DIFFICULTY_LIMITS,
  MODE_IDS,
  LEVELS,
  levelInfo,
  MODE_INFO,
  RANKED_MODES,
  buildModeConfig,
  dailyChallengeFor,
  dayKey,
  nextDayReset,
  nextWeekReset,
} from '@flappy/core';
import { AuthError, bearer, type AuthUser, type Verifier } from './auth.js';
import { ApiError, type Ctx } from './services/common.js';
import { ensurePlayer, getBundle, updateProfile } from './services/player.js';
import { getCatalog, selectCosmetic, unlockCosmetic } from './services/cosmetics.js';
import { getHistory, startRun, submitRun } from './services/runs.js';
import { getLevels } from './services/levels.js';
import { claimMission, listMissions } from './services/missions.js';
import { getLeaderboard } from './services/leaderboard.js';
import { getAiProfile } from './services/brain.js';
import { getDashboard } from './services/analytics.js';
import { deleteAccount, exportData, mergeGuest } from './services/account.js';
import * as admin from './services/admin.js';
import { registerLocalAuth } from './localAuth.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export interface AppOptions {
  ctx: Ctx;
  verify: Verifier;
  logger?: boolean;
  /** HTTP-level rate limiting (per IP/route). Disabled in integration tests; DB-level per-player limits always apply. */
  httpRateLimit?: boolean;
}

const StartBody = z.object({
  mode: z.enum(MODE_IDS),
  idempotencyKey: z.string().min(8).max(64),
  level: z.number().int().min(1).max(50).optional(),
  rival: z.enum(['easy', 'matched', 'hard']).optional(),
});
const SubmitBody = z.object({
  sessionId: z.string().uuid(),
  flaps: z.array(z.number().int().min(0).max(200_000)).max(40_000),
  endFrame: z.number().int().min(1).max(10_000_000),
  clientEnd: z.enum(['death', 'finish', 'quit']),
  clientScore: z.number().int().min(0).max(100_000),
  clientCoins: z.number().int().min(0).max(1_000_000),
});
const ProfilePatch = z.object({
  displayName: z.string().max(40).optional(),
  avatarId: z.string().max(40).optional(),
  settings: z.record(z.string(), z.union([z.number(), z.boolean()])).optional(),
});
const Cosmetic = z.object({ kind: z.enum(['bird', 'theme', 'trail']), id: z.string().regex(/^[a-z0-9_]{2,40}$/) });

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const { ctx, verify } = opts;
  const app = Fastify({
    logger: opts.logger ? { level: 'info', redact: ['req.headers.authorization'] } : false,
    trustProxy: ctx.env.trustProxy,
    bodyLimit: 512 * 1024,
  });

  // Allowed: no Origin (same-origin GETs, server-to-server), the page's own host (the web app and
  // API deployed together, e.g. on Vercel), and anything listed in CORS_ORIGINS.
  const originAllowed = (origin: string | undefined, hosts: Array<string | string[] | undefined>) => {
    if (!origin) return true;
    if (ctx.env.corsOrigins.includes('*') || ctx.env.corsOrigins.includes(origin)) return true;
    try {
      const o = new URL(origin).host;
      return hosts.some((h) => (Array.isArray(h) ? h : [h]).some((x) => x && x.split(',')[0]!.trim() === o));
    } catch {
      return false;
    }
  };
  await app.register(cors, {
    delegator: (req, cb) => {
      if (!originAllowed(req.headers.origin, [req.headers.host, req.headers['x-forwarded-host']])) return cb(new Error('Origin not allowed'), { origin: false });
      cb(null, { origin: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] });
    },
  });
  if (opts.httpRateLimit !== false) await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    if (err instanceof AuthError) return reply.status(401).send({ error: { code: 'unauthorized', message: err.message } });
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'invalid_input', message: 'Invalid request', details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: { code: 'request_error', message: (err as Error).message } });
    req.log.error(err);
    return reply.status(500).send({ error: { code: 'server_error', message: 'Something went wrong on our side. Please retry.' } });
  });

  const auth = async (req: FastifyRequest) => {
    const token = bearer(req.headers.authorization);
    if (!token) throw new AuthError('Sign in required');
    const user = await verify(token);
    await ensurePlayer(ctx, user);
    req.user = user;
  };
  const optionalAuth = async (req: FastifyRequest) => {
    const token = bearer(req.headers.authorization);
    if (!token) return;
    try {
      req.user = await verify(token);
    } catch {
      /* anonymous */
    }
  };
  const adminOnly = async (req: FastifyRequest) => {
    await auth(req);
    await admin.requireAdmin(ctx, req.user!.id);
  };
  const uid = (req: FastifyRequest) => req.user!.id;

  // ------------------------------------------------------------------ public
  app.get('/api/health', async () => {
    await ctx.db.query('select 1');
    return { ok: true, db: ctx.db.kind, auth: ctx.env.authMode, llm: !!ctx.polisher, time: ctx.now().toISOString() };
  });

  app.get('/api/config', async () => {
    const now = ctx.now();
    const daily = dailyChallengeFor(dayKey(now));
    const catalog = await getCatalog(ctx);
    const cfg = await ctx.db.query<{ mode: string; overrides: Record<string, unknown>; enabled: boolean }>('select mode, overrides, enabled from public.game_config');
    return {
      modes: MODE_IDS.map((m) => {
        const row = cfg.rows.find((r) => r.mode === m);
        return { id: m, ...MODE_INFO[m], ranked: RANKED_MODES.includes(m), enabled: row?.enabled ?? true, config: buildModeConfig(m, row?.overrides ?? {}) };
      }),
      daily: { day: daily.day, name: daily.name, courseLength: daily.courseLength, objectives: daily.objectives },
      levels: LEVELS.map(levelInfo),
      difficultyLimits: DIFFICULTY_LIMITS,
      catalog,
      auth: { mode: ctx.env.localAuth ? 'local' : 'supabase' },
      serverTime: now.toISOString(),
      resets: { daily: nextDayReset(now).toISOString(), weekly: nextWeekReset(now).toISOString(), timezone: 'UTC' },
    };
  });

  app.get('/api/leaderboard', { preHandler: optionalAuth }, async (req) => {
    const q = z
      .object({
        board: z.enum(['global', 'weekly', 'daily']).default('global'),
        mode: z.string().default('classic'),
        page: z.coerce.number().int().default(1),
        pageSize: z.coerce.number().int().default(20),
        period: z.string().max(12).optional(),
      })
      .parse(req.query);
    return getLeaderboard(ctx, req.user?.id ?? null, q);
  });

  // ------------------------------------------------------------------ player
  app.get('/api/me', { preHandler: auth }, async (req) => getBundle(ctx, uid(req)));
  app.patch('/api/me', { preHandler: auth }, async (req) => {
    await updateProfile(ctx, uid(req), ProfilePatch.parse(req.body));
    return getBundle(ctx, uid(req));
  });
  app.get('/api/levels', { preHandler: auth }, async (req) => getLevels(ctx, uid(req)));
  app.get('/api/stats', { preHandler: auth }, async (req) => getDashboard(ctx, uid(req)));
  app.get('/api/ai/profile', { preHandler: auth }, async (req) => getAiProfile(ctx, uid(req)));

  app.post('/api/runs/start', { preHandler: auth, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) =>
    startRun(ctx, uid(req), StartBody.parse(req.body)),
  );
  app.post('/api/runs/submit', { preHandler: auth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) =>
    submitRun(ctx, uid(req), SubmitBody.parse(req.body)),
  );
  app.get('/api/runs/history', { preHandler: auth }, async (req) => {
    const q = z.object({ before: z.string().datetime().optional(), limit: z.coerce.number().int().default(20), mode: z.string().optional() }).parse(req.query);
    return getHistory(ctx, uid(req), q);
  });

  app.get('/api/missions', { preHandler: auth }, async (req) => listMissions(ctx, uid(req)));
  app.post('/api/missions/:id/claim', { preHandler: auth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) =>
    claimMission(ctx, uid(req), (req.params as { id: string }).id),
  );

  app.post('/api/cosmetics/unlock', { preHandler: auth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const b = Cosmetic.parse(req.body);
    return unlockCosmetic(ctx, uid(req), b.kind, b.id);
  });
  app.post('/api/cosmetics/select', { preHandler: auth }, async (req) => {
    const b = Cosmetic.parse(req.body);
    return selectCosmetic(ctx, uid(req), b.kind, b.id);
  });

  // ------------------------------------------------------------------ account
  app.post('/api/account/merge-guest', { preHandler: auth, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const b = z.object({ guestToken: z.string().min(20).max(4000) }).parse(req.body);
    if (req.user!.isAnonymous) throw new ApiError(400, 'guest_account', 'Sign in to a full account before merging guest progress');
    return mergeGuest(ctx, uid(req), b.guestToken, verify);
  });
  app.get('/api/account/export', { preHandler: auth, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    reply.header('content-disposition', 'attachment; filename="flappy-evolution-data.json"');
    return exportData(ctx, uid(req));
  });
  app.delete('/api/account', { preHandler: auth, config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (req) => {
    z.object({ confirm: z.literal('DELETE') }).parse(req.body);
    return deleteAccount(ctx, uid(req));
  });

  // ------------------------------------------------------------------ admin
  app.get('/api/admin/overview', { preHandler: adminOnly }, async () => admin.overview(ctx));
  app.get('/api/admin/missions', { preHandler: adminOnly }, async () => admin.listMissionTemplates(ctx));
  app.put('/api/admin/missions/:id', { preHandler: adminOnly }, async (req) =>
    admin.updateMissionTemplate(ctx, uid(req), (req.params as { id: string }).id, z.record(z.string(), z.unknown()).parse(req.body)),
  );
  app.get('/api/admin/cosmetics', { preHandler: adminOnly }, async () => admin.listCosmetics(ctx));
  app.put('/api/admin/cosmetics/:kind/:id', { preHandler: adminOnly }, async (req) => {
    const p = req.params as { kind: string; id: string };
    const body = z
      .object({
        name: z.string().min(1).max(40).optional(),
        description: z.string().max(200).optional(),
        required_level: z.number().int().min(1).max(100).optional(),
        price: z.number().int().min(0).max(100000).optional(),
        active: z.boolean().optional(),
        required_achievement: z.string().nullable().optional(),
      })
      .parse(req.body);
    return admin.updateCosmetic(ctx, uid(req), p.kind, p.id, body);
  });
  app.get('/api/admin/config', { preHandler: adminOnly }, async () => admin.listConfig(ctx));
  app.put('/api/admin/config/:mode', { preHandler: adminOnly }, async (req) =>
    admin.updateConfig(ctx, uid(req), (req.params as { mode: string }).mode, z.object({ overrides: z.unknown(), enabled: z.boolean().optional() }).parse(req.body)),
  );
  app.get('/api/admin/results', { preHandler: adminOnly }, async (req) => {
    const q = z.object({ status: z.string().default('suspicious'), limit: z.coerce.number().int().default(50) }).parse(req.query);
    return admin.listResults(ctx, q.status, q.limit);
  });
  app.post('/api/admin/results/:id/review', { preHandler: adminOnly }, async (req) => {
    const b = z.object({ action: z.enum(['approve', 'reject']), note: z.string().max(300).optional() }).parse(req.body);
    return admin.reviewResult(ctx, uid(req), (req.params as { id: string }).id, b.action, b.note);
  });
  app.get('/api/admin/audit', { preHandler: adminOnly }, async () => admin.auditLog(ctx));

  if (ctx.env.localAuth) registerLocalAuth(app, ctx.db, ctx.env.localJwtSecret, verify);
  return app;
}
