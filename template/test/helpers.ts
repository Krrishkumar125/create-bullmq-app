import { afterEach } from 'vitest';
import pino from 'pino';
import { createHttpServer } from '../src/http.js';
import type { AppDeps } from '../src/routes.js';

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
});

/**
 * Start the real HTTP server (Hono, Express or Fastify, whichever this project uses) on a random port.
 * Tests talk to it over HTTP, so the same tests cover every framework.
 */
export async function start(deps: Pick<AppDeps, 'queues'> & Partial<AppDeps>) {
  const server = createHttpServer({ logger: pino({ level: 'silent' }), isShuttingDown: () => false, ...deps });
  const port = await server.listen(0, '127.0.0.1');
  open.push(() => server.close());
  return (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);
}

export const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
