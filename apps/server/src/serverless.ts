/**
 * Vercel serverless entry: the same Fastify app, handed each request by Vercel's Node runtime.
 * The app is built once per warm instance and reused across requests.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from './bootstrap.js';

const ready = createServer({ logger: false }).then(async ({ app }) => {
  await app.ready();
  return app;
});

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await ready;
  app.server.emit('request', req, res);
}
