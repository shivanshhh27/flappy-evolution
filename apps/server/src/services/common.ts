import type { Db, Queryable } from '../db.js';
import type { Env } from '../env.js';
import type { TipPolisher } from '../llm.js';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface Ctx {
  db: Db;
  env: Env;
  polisher: TipPolisher | null;
  /** injectable clock for tests */
  now: () => Date;
  /** deletes the auth user (Supabase admin API / local auth); optional */
  deleteAuthUser?: (userId: string) => Promise<boolean>;
}

export async function one<T>(q: Queryable, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await q.query<T>(sql, params);
  return r.rows[0] ?? null;
}

export async function many<T>(q: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await q.query<T>(sql, params)).rows;
}

export const json = (v: unknown) => JSON.stringify(v);

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

export function toIso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}

/** Normalise a SQL date (select it as ::text where possible) to YYYY-MM-DD. */
export function toDay(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}
