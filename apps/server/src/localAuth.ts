/**
 * LOCAL SANDBOX AUTH - development only.
 * Lets the whole stack run with zero credentials: email/password and guest accounts
 * stored in the embedded database's auth.users table, tokens signed with a local secret.
 * Production always uses Supabase Auth (enforced in env.ts).
 */
import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { signLocalToken, type Verifier } from './auth.js';
import type { Db } from './db.js';
import { ApiError, one } from './services/common.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [, saltHex, keyHex] = stored.split('$');
  if (!saltHex || !keyHex) return false;
  const key = await scrypt(pw, Buffer.from(saltHex, 'hex'), 32);
  return timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
}

const Creds = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
  guestToken: z.string().max(4000).optional(),
});

export function registerLocalAuth(app: FastifyInstance, db: Db, secret: string, verify: Verifier) {
  const issue = async (id: string, email: string | null, isAnonymous: boolean) => ({
    accessToken: await signLocalToken(secret, { id, email, isAnonymous }),
    user: { id, email, isAnonymous },
  });

  app.post('/api/local-auth/guest', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async () => {
    const id = randomUUID();
    await db.query('insert into auth.users (id, is_anonymous) values ($1, true)', [id]);
    return issue(id, null, true);
  });

  app.post('/api/local-auth/signup', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = Creds.parse(req.body);
    const taken = await one(db, 'select 1 from auth.users where email = $1', [body.email]);
    if (taken) throw new ApiError(409, 'email_taken', 'An account with this email already exists - sign in instead');
    const hash = await hashPassword(body.password);
    if (body.guestToken) {
      // Account linking: upgrade the guest in place so its id (and all progress) is kept.
      const guest = await verify(body.guestToken).catch(() => null);
      if (guest?.isAnonymous) {
        await db.query('update auth.users set email = $2, encrypted_password = $3, is_anonymous = false where id = $1', [guest.id, body.email, hash]);
        return issue(guest.id, body.email, false);
      }
    }
    const id = randomUUID();
    await db.query('insert into auth.users (id, email, encrypted_password, is_anonymous) values ($1,$2,$3,false)', [id, body.email, hash]);
    return issue(id, body.email, false);
  });

  app.post('/api/local-auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = Creds.omit({ guestToken: true }).parse(req.body);
    const u = await one<{ id: string; encrypted_password: string | null }>(db, 'select id, encrypted_password from auth.users where email = $1', [body.email]);
    if (!u || !u.encrypted_password || !(await checkPassword(body.password, u.encrypted_password))) {
      throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect');
    }
    return issue(u.id, body.email, false);
  });
}

export async function deleteLocalAuthUser(db: Db, id: string): Promise<boolean> {
  await db.query('delete from auth.users where id = $1', [id]);
  return true;
}
