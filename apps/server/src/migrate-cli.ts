/** CLI: `npm run db:migrate` - apply pending SQL migrations to DATABASE_URL (or a direct, unpooled URL when one is set). */
import { createPgDb, LOCAL_AUTH_BOOTSTRAP } from './db.js';
import { MIGRATIONS_DIR, runMigrations } from './migrate.js';

// Schema changes go over a direct connection where the host offers one (e.g. Neon on Vercel).
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. See .env.example.');
  process.exit(1);
}
const db = createPgDb(url);
try {
  // Without Supabase there is no `auth` schema: create the minimal one the built-in auth uses.
  if (!process.env.SUPABASE_URL && process.env.AUTH_MODE === 'standalone') {
    await db.exec(LOCAL_AUTH_BOOTSTRAP);
    console.log('Prepared the auth schema for AUTH_MODE=standalone.');
  }
  const ran = await runMigrations(db, MIGRATIONS_DIR, console.log);
  console.log(ran.length ? `Applied ${ran.length} migration(s).` : 'Database is up to date.');
} finally {
  await db.close();
}
