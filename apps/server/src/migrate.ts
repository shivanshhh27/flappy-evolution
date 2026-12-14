/**
 * Migration runner. Applies supabase/migrations/*.sql in order and records them in
 * supabase_migrations.schema_migrations - the same table the Supabase CLI uses -
 * so `supabase db push` and `npm run db:migrate` are interchangeable.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Db } from './db.js';

// MIGRATIONS_DIR env > the repository's supabase/migrations (source checkout) > ./migrations beside
// a bundled build (the Vercel function ships a copy there).
export const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ??
  [new URL('../../../supabase/migrations', import.meta.url), new URL('./migrations', import.meta.url)].map((u) => fileURLToPath(u)).find((p) => existsSync(p)) ??
  fileURLToPath(new URL('../../../supabase/migrations', import.meta.url));

export async function runMigrations(db: Db, dir = MIGRATIONS_DIR, log: (m: string) => void = () => undefined): Promise<string[]> {
  await db.exec(`
    create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (
      version text primary key,
      statements text[],
      name text
    );
  `);
  const applied = new Set(
    (await db.query<{ version: string }>('select version from supabase_migrations.schema_migrations')).rows.map((r) => r.version),
  );
  const files = readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  const ran: string[] = [];
  for (const file of files) {
    const [version, ...rest] = file.replace(/\.sql$/, '').split('_');
    if (applied.has(version!)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    log(`applying ${file}`);
    await db.exec(`begin;\n${sql}\n;insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${rest.join('_')}');\ncommit;`);
    ran.push(file);
  }
  return ran;
}
