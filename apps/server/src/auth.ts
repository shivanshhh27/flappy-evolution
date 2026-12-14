/**
 * Authentication: verifies Supabase-issued JWTs (asymmetric JWKS keys or the
 * legacy HS256 project secret), or sandbox tokens in local development.
 */
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, SignJWT, type JWTPayload } from 'jose';

export interface AuthUser {
  id: string;
  email: string | null;
  isAnonymous: boolean;
}

export type Verifier = (token: string) => Promise<AuthUser>;

export class AuthError extends Error {
  status = 401;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toUser(p: JWTPayload): AuthUser {
  const sub = p.sub;
  if (!sub || !UUID.test(sub)) throw new AuthError('Invalid token subject');
  if (p.role && p.role !== 'authenticated') throw new AuthError('Invalid token role');
  return {
    id: sub.toLowerCase(),
    email: typeof p.email === 'string' && p.email ? p.email : null,
    isAnonymous: p.is_anonymous === true,
  };
}

export function createSupabaseVerifier(supabaseUrl: string, jwtSecret: string | null): Verifier {
  const issuer = `${supabaseUrl}/auth/v1`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  const secret = jwtSecret ? new TextEncoder().encode(jwtSecret) : null;
  return async (token) => {
    try {
      const { alg } = decodeProtectedHeader(token);
      if (alg === 'HS256') {
        if (!secret) throw new AuthError('HS256 token but SUPABASE_JWT_SECRET is not configured');
        const { payload } = await jwtVerify(token, secret, { issuer, audience: 'authenticated' });
        return toUser(payload);
      }
      const { payload } = await jwtVerify(token, jwks, { issuer, audience: 'authenticated' });
      return toUser(payload);
    } catch (e) {
      if (e instanceof AuthError) throw e;
      throw new AuthError('Invalid or expired session');
    }
  };
}

export const LOCAL_ISSUER = 'flappy-evolution-local';

export function createLocalVerifier(secret: string): Verifier {
  const key = new TextEncoder().encode(secret);
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, key, { issuer: LOCAL_ISSUER, audience: 'authenticated' });
      return toUser(payload);
    } catch {
      throw new AuthError('Invalid or expired session');
    }
  };
}

export async function signLocalToken(secret: string, user: AuthUser, ttlSeconds = 60 * 60 * 24 * 7): Promise<string> {
  return new SignJWT({ email: user.email ?? undefined, is_anonymous: user.isAnonymous, role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(LOCAL_ISSUER)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(new TextEncoder().encode(secret));
}

export function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m ? m[1]!.trim() : null;
}
