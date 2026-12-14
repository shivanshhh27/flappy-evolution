/**
 * Builds the API (database, auth, context, Fastify app). Shared by the long-running
 * server (index.ts) and the Vercel serverless function (serverless.ts).
 *
 *  - DATABASE_URL + SUPABASE_URL: production against Supabase.
 *  - DATABASE_URL + AUTH_MODE=standalone: production Postgres with the built-in email/guest auth.
 *  - Neither (development only): embedded Postgres (PGlite) in ./.data and local auth.
 */
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { createLocalVerifier, createSupabaseVerifier } from './auth.js';
import { createPgDb, createPgliteDb, LOCAL_AUTH_BOOTSTRAP, type Db } from './db.js';
import { loadEnv, type Env } from './env.js';
import { createTipPolisher } from './llm.js';
import { deleteLocalAuthUser } from './localAuth.js';
import { runMigrations } from './migrate.js';
import type { Ctx } from './services/common.js';

export async function createServer(opts: { logger: boolean }): Promise<{ app: FastifyInstance; db: Db; env: Env; ctx: Ctx }> {
  const env = loadEnv();
  let db: Db;
  if (env.databaseUrl) {
    db = createPgDb(env.databaseUrl);
    if (process.env.AUTO_MIGRATE === 'true') {
      if (env.authMode === 'standalone') await db.exec(LOCAL_AUTH_BOOTSTRAP);
      await runMigrations(db, undefined, (m) => console.log('[migrate]', m));
    }
  } else {
    const dir = join(env.localDataDir, 'pglite');
    console.log(`[sandbox] No DATABASE_URL - using embedded Postgres at ${dir}`);
    db = await createPgliteDb(dir);
    await db.exec(LOCAL_AUTH_BOOTSTRAP);
    await runMigrations(db, undefined, (m) => console.log('[migrate]', m));
  }

  const verify = env.supabaseUrl ? createSupabaseVerifier(env.supabaseUrl, env.supabaseJwtSecret) : createLocalVerifier(env.localJwtSecret);
  if (env.authMode === 'sandbox') console.log('[sandbox] No SUPABASE_URL - using local development auth');

  const deleteAuthUser = env.supabaseUrl
    ? env.supabaseServiceRoleKey
      ? async (id: string) => {
          const res = await fetch(`${env.supabaseUrl}/auth/v1/admin/users/${id}`, {
            method: 'DELETE',
            headers: { apikey: env.supabaseServiceRoleKey!, authorization: `Bearer ${env.supabaseServiceRoleKey}` },
          });
          return res.ok;
        }
      : undefined
    : (id: string) => deleteLocalAuthUser(db, id);

  const ctx: Ctx = {
    db,
    env,
    polisher: createTipPolisher(env.llmCoach, env.anthropicModel, env.llmDailyLimitPerUser),
    now: () => new Date(),
    deleteAuthUser,
  };
  const app = await buildApp({ ctx, verify, logger: opts.logger });
  return { app, db, env, ctx };
}
