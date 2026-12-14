/**
 * Database access. Production uses node-postgres against Supabase Postgres.
 * Tests and the zero-credential local sandbox use PGlite (embedded Postgres 17 in WASM),
 * running the exact same migrations.
 */
import pg from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  kind: 'pg' | 'pglite';
  /** Run fn inside a transaction (BEGIN/COMMIT, ROLLBACK on throw). */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Run a multi-statement SQL script (no parameters). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

// int8 / numeric come back as strings from node-postgres; parse them to JS numbers
// (all our bigint values stay far below 2^53).
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
// Keep SQL `date` values as plain YYYY-MM-DD strings (no timezone shifting).
pg.types.setTypeParser(1082, (v) => v);

export function createPgDb(connectionString: string): Db {
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  });
  return {
    kind: 'pg',
    async query(sql, params) {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows };
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn({
          query: async (sql, params) => ({ rows: (await client.query(sql, params as unknown[])).rows }),
        });
        await client.query('commit');
        return result;
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = dataDir ? await PGlite.create(dataDir) : await PGlite.create();
  const norm = (rows: unknown[]) =>
    rows.map((r) => {
      const o = r as Record<string, unknown>;
      for (const k of Object.keys(o)) if (typeof o[k] === 'bigint') o[k] = Number(o[k]);
      return o;
    });
  return {
    kind: 'pglite',
    async query(sql, params) {
      const r = await db.query(sql, params as unknown[]);
      return { rows: norm(r.rows) as never[] };
    },
    async tx(fn) {
      return db.transaction(async (t) =>
        fn({
          query: async (sql, params) => {
            const r = await t.query(sql, params as unknown[]);
            return { rows: norm(r.rows) as never[] };
          },
        }),
      );
    },
    async exec(sql) {
      await db.exec(sql);
    },
    async close() {
      await db.close();
    },
  };
}

/**
 * Minimal stand-in for Supabase's `auth` schema and roles, used for PGlite (tests + local
 * sandbox) and for AUTH_MODE=standalone on a plain Postgres. Never run against Supabase.
 */
export const LOCAL_AUTH_BOOTSTRAP = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    begin create role service_role nologin bypassrls;
    exception when insufficient_privilege then create role service_role nologin; -- hosted Postgres without superuser
    end;
  end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  is_anonymous boolean not null default false,
  encrypted_password text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create or replace function auth.uid() returns uuid language sql stable as $fn$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$fn$;
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
`;
