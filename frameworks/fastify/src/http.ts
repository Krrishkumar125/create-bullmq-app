import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { FastifyAdapter } from '@bull-board/fastify';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { createRoutes, DASHBOARD_PATH, isAuthorized, UNAUTHORIZED, type AppDeps } from './routes.js';

export const FRAMEWORK = 'fastify';

/** Build the Fastify instance. Exported for tests (`app.inject`) and for adding your own plugins. */
export function createApp(deps: AppDeps) {
  const { logger, adminToken } = deps;
  // The service already logs with pino; Fastify's own request logging stays off to avoid duplicate lines.
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });

  const denied = (req: FastifyRequest, reply: FastifyReply) => {
    if (adminToken && !isAuthorized(req.headers.authorization, adminToken)) {
      void reply.code(UNAUTHORIZED.status).headers(UNAUTHORIZED.headers).send(UNAUTHORIZED.body);
      return true;
    }
    return false;
  };

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    logger.error({ err, path: req.url }, 'unhandled error');
    return reply.code(500).send({ error: 'internal_error' });
  });

  // API routes live in their own plugin so its raw text body parser does not leak into the dashboard.
  void app.register(async (api) => {
    api.removeAllContentTypeParsers();
    // Read bodies as text whatever the content type; the route parses JSON so bad input gets the same 400 everywhere.
    api.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    for (const route of createRoutes(deps)) {
      api.route({
        method: route.method,
        url: route.path,
        ...(route.admin
          ? {
              onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
                if (denied(req, reply)) return reply;
              },
            }
          : {}),
        handler: async (req, reply) => {
          const out = await route.handle({
            params: req.params as Record<string, string>,
            query: req.query as Record<string, string | undefined>,
            body: typeof req.body === 'string' ? req.body : '',
          });
          if (out.contentType) return reply.code(out.status).type(out.contentType).send(String(out.body));
          return reply.code(out.status).send(out.body);
        },
      });
    }
  });

  if (deps.dashboard) {
    const board = new FastifyAdapter();
    board.setBasePath(DASHBOARD_PATH);
    createBullBoard({ queues: [...deps.queues.values()].map((q) => new BullMQAdapter(q)), serverAdapter: board });
    void app.register(async (scope) => {
      scope.addHook('onRequest', async (req, reply) => {
        if (denied(req, reply)) return reply;
      });
      await scope.register(board.registerPlugin(), { prefix: DASHBOARD_PATH });
    });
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
  return {
    listen: async (port, host) => {
      // Fastify listens on localhost only unless told otherwise; containers need every interface.
      await app.listen({ port, host: host ?? '0.0.0.0' });
      const addr = app.server.address();
      return typeof addr === 'object' && addr ? addr.port : port;
    },
    close: () => app.close(),
  };
}
