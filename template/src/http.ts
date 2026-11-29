import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { HonoAdapter } from '@bull-board/hono';
import { serve, type ServerType } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type MiddlewareHandler } from 'hono';
import { createRoutes, DASHBOARD_PATH, isAuthorized, UNAUTHORIZED, type AppDeps } from './routes.js';

export const FRAMEWORK = 'hono';

/** Build the Hono app. Exported for tests and for running on other runtimes. */
export function createApp(deps: AppDeps) {
  const { logger, adminToken } = deps;
  const app = new Hono();

  app.onError((err, c) => {
    deps.logger.error({ err, path: c.req.path }, 'unhandled error');
    return c.json({ error: 'internal_error' }, 500);
  });

  const requireAdmin: MiddlewareHandler = async (c, next) => {
    if (adminToken && !isAuthorized(c.req.header('authorization'), adminToken)) {
      return c.json(UNAUTHORIZED.body, UNAUTHORIZED.status, UNAUTHORIZED.headers);
    }
    await next();
  };

  for (const route of createRoutes(deps)) {
    app.on(route.method, route.path, async (c) => {
      if (route.admin && adminToken && !isAuthorized(c.req.header('authorization'), adminToken)) {
        return c.json(UNAUTHORIZED.body, UNAUTHORIZED.status, UNAUTHORIZED.headers);
      }
      const res = await route.handle({
        params: c.req.param() as Record<string, string>,
        query: c.req.query(),
        body: route.method === 'POST' ? await c.req.text() : '',
      });
      if (res.contentType) return c.body(String(res.body), res.status as 200, { 'content-type': res.contentType });
      return c.json(res.body, res.status as 200);
    });
  }

  if (deps.dashboard) {
    const board = new HonoAdapter(serveStatic);
    createBullBoard({ queues: [...deps.queues.values()].map((q) => new BullMQAdapter(q)), serverAdapter: board });
    board.setBasePath(DASHBOARD_PATH);
    app.use(DASHBOARD_PATH, requireAdmin);
    app.use(`${DASHBOARD_PATH}/*`, requireAdmin);
    app.route(DASHBOARD_PATH, board.registerPlugin());
    logger.info({ path: DASHBOARD_PATH }, 'dashboard mounted');
  }

  return app;
}

export interface HttpServer {
  /** Resolves with the bound port (pass 0 for a random one). */
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createHttpServer(deps: AppDeps): HttpServer {
  const app = createApp(deps);
  let server: ServerType | undefined;
  return {
    listen: (port, host) =>
      new Promise((resolve) => {
        server = serve({ fetch: app.fetch, port, ...(host ? { hostname: host } : {}) }, (info) => resolve(info.port));
      }),
    close: () =>
      new Promise<void>((res, rej) => {
        if (!server) return res();
        server.close((e) => (e ? rej(e) : res()));
      }),
  };
}
