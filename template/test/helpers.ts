import { request as httpRequest } from 'node:http';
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
  return (path: string, init?: RequestInit) => send(port, path, init);
}

/**
 * Like fetch, but every request uses its own connection that closes afterwards. With fetch's
 * keep-alive pool, closing the server waits for idle sockets and slow CI runners hit the hook timeout.
 */
function send(port: number, path: string, init: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === 'string' ? init.body : undefined;
    if (body !== undefined && !headers['content-type']) headers['content-type'] = 'text/plain;charset=UTF-8';
    const req = httpRequest({ host: '127.0.0.1', port, path, method: init.method ?? 'GET', headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const status = res.statusCode ?? 500;
        const out = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : v);
        resolve(new Response([204, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers: out }));
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

export const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
