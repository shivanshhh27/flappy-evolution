/**
 * Flappy Evolution API server entry point (long-running Node server).
 * See bootstrap.ts for how the database and auth are chosen.
 */
import { createServer } from './bootstrap.js';

const { app, db, env, ctx } = await createServer({ logger: true });
await app.listen({ port: env.port, host: env.host });
console.log(`Flappy Evolution API listening on http://localhost:${env.port}  (AI coach LLM: ${ctx.polisher ? 'on' : 'rule-based only'})`);

const shutdown = async () => {
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
