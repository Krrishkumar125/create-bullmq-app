import type { Server } from 'node:http';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { createRoutes, DASHBOARD_PATH, isAuthorized, UNAUTHORIZED, type AppDeps } from './routes.js';

export const FRAMEWORK = 'express';

/** Build the Express app. Exported for tests and for mounting inside an existing Express server. */
export function createApp(deps: AppDeps) {
  const { logger, adminToken } = deps;
  const app = express();
  app.disable('x-powered-by');

  const requireAdmin: RequestHandler = (req, res, next) => {
    if (adminToken && !isAuthorized(req.get('authorization'), adminToken)) {
      res.status(UNAUTHORIZED.status).set(UNAUTHORIZED.headers).json(UNAUTHORIZED.body);
      return;
    }
    next();
  };
  // Read bodies as text whatever the content type; the route parses JSON so bad input gets the same 400 everywhere.
  const rawBody = express.text({ type: () => true, limit: '1mb' });

  for (const route of createRoutes(deps)) {
    const handlers: RequestHandler[] = [];
    if (route.admin) handlers.push(requireAdmin);
    if (route.method === 'POST') handlers.push(rawBody);
    handlers.push(async (req, res) => {
      const out = await route.handle({
        params: req.params as Record<string, string>,
        query: Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : undefined])),
        body: typeof req.body === 'string' ? req.body : '',
      });
      if (out.contentType) res.status(out.status).type(out.contentType).send(String(out.body));
      else res.status(out.status).json(out.body);
    });
    if (route.method === 'GET') app.get(route.path, ...handlers);
    else app.post(route.path, ...handlers);
  }

  if (deps.dashboard) {
    const board = new ExpressAdapter();
    board.setBasePath(DASHBOARD_PATH);
    createBullBoard({ queues: [...deps.queues.values()].map((q) => new BullMQAdapter(q)), serverAdapter: board });
    app.use(DASHBOARD_PATH, requireAdmin, board.getRouter());
    logger.info({ path: DASHBOARD_PATH }, 'dashboard mounted');
  }

  // Express 5 forwards rejected promises here.
  app.use((err: Error & { status?: number; type?: string }, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'payload_too_large' });
      return;
    }
    logger.error({ err, path: req.path }, 'unhandled error');
    res.status(500).json({ error: 'internal_error' });
  });

  return app;
}

export interface HttpServer {
  /** Resolves with the bound port (pass 0 for a random one). */
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createHttpServer(deps: AppDeps): HttpServer {
  const app = createApp(deps);
  let server: Server | undefined;
  return {
    listen: (port, host) =>
      new Promise((resolve, reject) => {
        const s = host ? app.listen(port, host) : app.listen(port);
        server = s;
        s.once('listening', () => {
          const addr = s.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
        s.once('error', reject);
      }),
    close: () =>
      new Promise<void>((res, rej) => {
        if (!server) return res();
        server.close((e) => (e ? rej(e) : res()));
      }),
  };
}
