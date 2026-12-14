/**
 * Vercel build (Build Output API v3): one project serves the game and its API.
 *
 *   .vercel/output/static/              the built web app (Vite)
 *   .vercel/output/functions/api.func/  the Fastify API bundled into one serverless function
 *   .vercel/output/config.json          routes: /api/* -> function, everything else -> the app
 *
 * When DATABASE_URL is available at build time, pending database migrations run first.
 * Run locally with: node scripts/build-vercel.mjs
 */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const OUT = '.vercel/output';
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

rmSync(OUT, { recursive: true, force: true });

// 1. Database migrations (idempotent).
if (process.env.DATABASE_URL) {
  console.log('> Applying database migrations');
  run('npx tsx apps/server/src/migrate-cli.ts');
} else {
  console.warn('! DATABASE_URL is not set at build time - skipping migrations');
}

// 2. Web app.
console.log('> Building the web app');
run('npm run build -w @flappy/web');
cpSync('apps/web/dist', `${OUT}/static`, { recursive: true });

// 3. API function.
console.log('> Bundling the API function');
const fn = `${OUT}/functions/api.func`;
mkdirSync(fn, { recursive: true });
await build({
  entryPoints: ['apps/server/src/serverless.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // PGlite is only for the local sandbox; pg-native is an optional pg add-on we never use.
  external: ['@electric-sql/pglite', 'pg-native'],
  // Some bundled dependencies are CommonJS and call require().
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
});
// Ship the SQL migrations with the function (used when AUTO_MIGRATE=true).
cpSync('supabase/migrations', `${fn}/migrations`, { recursive: true });
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 30 }, null, 2),
);

// 4. Routing.
writeFileSync(
  `${OUT}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
        { src: '^/api(/.*)?$', dest: '/api' },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index.html' },
      ],
    },
    null,
    2,
  ),
);
console.log(`> Done: ${OUT}`);
