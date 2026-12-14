/**
 * Server configuration. Secrets are only ever read from the server environment;
 * none of them are exposed to the browser bundle.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface Env {
  nodeEnv: string;
  port: number;
  host: string;
  corsOrigins: string[];
  trustProxy: boolean;
  /** Supabase Postgres connection string (server only). Absent => local PGlite sandbox. */
  databaseUrl: string | null;
  localDataDir: string;
  supabaseUrl: string | null;
  supabaseJwtSecret: string | null;
  supabaseServiceRoleKey: string | null;
  /**
   * Built-in email/guest auth (no Supabase): the zero-setup local sandbox, or - only when
   * AUTH_MODE=standalone is set explicitly - a production deployment without Supabase.
   */
  localAuth: boolean;
  /** 'supabase' | 'standalone' (production built-in auth) | 'sandbox' (development) */
  authMode: 'supabase' | 'standalone' | 'sandbox';
  localJwtSecret: string;
  /** Local sandbox only: emails that become admins on first sign-in. */
  localAdminEmails: string[];
  /** Polish coaching tips with Claude: on when ANTHROPIC_API_KEY is set, or LLM_COACH=true (uses an `ant auth login` profile). */
  llmCoach: boolean;
  anthropicModel: string;
  llmDailyLimitPerUser: number;
  runsPerMinute: number;
  runsPerDay: number;
}

const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function loadEnv(e: NodeJS.ProcessEnv = process.env): Env {
  const nodeEnv = e.NODE_ENV ?? 'development';
  // On Vercel the runtime is always production, even though NODE_ENV is left unset there
  // (setting it would make the install skip the devDependencies the build needs).
  const prod = nodeEnv === 'production' || Boolean(e.VERCEL);
  const databaseUrl = opt(e.DATABASE_URL);
  const supabaseUrl = opt(e.SUPABASE_URL)?.replace(/\/$/, '') ?? null;
  if (prod && !databaseUrl) throw new Error('DATABASE_URL is required in production');
  const standalone = !supabaseUrl && e.AUTH_MODE === 'standalone';
  if (prod && !supabaseUrl && !standalone) {
    throw new Error('Set SUPABASE_URL for Supabase Auth, or AUTH_MODE=standalone + AUTH_JWT_SECRET for the built-in auth');
  }
  const localDataDir = resolve(e.LOCAL_DATA_DIR ?? join(process.cwd(), '.data'));
  let localJwtSecret = opt(e.AUTH_JWT_SECRET) ?? opt(e.LOCAL_JWT_SECRET);
  if (standalone && (!localJwtSecret || localJwtSecret.length < 32)) {
    throw new Error('AUTH_MODE=standalone needs AUTH_JWT_SECRET: a random secret of at least 32 characters');
  }
  if (!supabaseUrl && !localJwtSecret) {
    // Persist a random sandbox secret so local sessions survive server restarts.
    mkdirSync(localDataDir, { recursive: true });
    const f = join(localDataDir, 'local-jwt-secret');
    if (existsSync(f)) localJwtSecret = readFileSync(f, 'utf8').trim();
    else {
      localJwtSecret = randomBytes(32).toString('hex');
      writeFileSync(f, localJwtSecret);
    }
  }
  return {
    nodeEnv,
    port: Number(e.PORT ?? 8787),
    host: e.HOST ?? '0.0.0.0',
    corsOrigins: (e.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustProxy: e.TRUST_PROXY === 'true',
    databaseUrl,
    localDataDir,
    supabaseUrl,
    supabaseJwtSecret: opt(e.SUPABASE_JWT_SECRET),
    supabaseServiceRoleKey: opt(e.SUPABASE_SERVICE_ROLE_KEY),
    localAuth: !supabaseUrl,
    authMode: supabaseUrl ? 'supabase' : standalone ? 'standalone' : 'sandbox',
    localJwtSecret: localJwtSecret ?? '',
    // Emails are not verified by the built-in auth, so auto-admin by email is sandbox-only.
    localAdminEmails: (standalone ? '' : (e.LOCAL_ADMIN_EMAILS ?? '')).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
    llmCoach: e.LLM_COACH === 'false' ? false : Boolean(opt(e.ANTHROPIC_API_KEY)) || e.LLM_COACH === 'true',
    anthropicModel: e.ANTHROPIC_MODEL ?? 'claude-opus-5-5',
    llmDailyLimitPerUser: Number(e.LLM_DAILY_LIMIT_PER_USER ?? 40),
    runsPerMinute: Number(e.RUNS_PER_MINUTE ?? 20),
    runsPerDay: Number(e.RUNS_PER_DAY ?? 1500),
  };
}
