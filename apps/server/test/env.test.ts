import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.js';

const SECRET = 'x'.repeat(40);

describe('production auth configuration', () => {
  it('requires Supabase or an explicit standalone auth mode', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://db/x' })).toThrow(/AUTH_MODE=standalone/);
  });

  it('standalone mode needs a long random secret', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://db/x', AUTH_MODE: 'standalone', AUTH_JWT_SECRET: 'short' })).toThrow(/32 characters/);
    const env = loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://db/x', AUTH_MODE: 'standalone', AUTH_JWT_SECRET: SECRET });
    expect(env.authMode).toBe('standalone');
    expect(env.localAuth).toBe(true);
    expect(env.localJwtSecret).toBe(SECRET);
  });

  it('never auto-grants admin by (unverified) email in standalone mode', () => {
    const env = loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://db/x', AUTH_MODE: 'standalone', AUTH_JWT_SECRET: SECRET, LOCAL_ADMIN_EMAILS: 'boss@example.com' });
    expect(env.localAdminEmails).toEqual([]);
  });

  it('Supabase mode', () => {
    const env = loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://db/x', SUPABASE_URL: 'https://abc.supabase.co/' });
    expect(env.authMode).toBe('supabase');
    expect(env.localAuth).toBe(false);
    expect(env.supabaseUrl).toBe('https://abc.supabase.co');
  });
});
