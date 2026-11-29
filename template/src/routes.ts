import { createHash, timingSafeEqual } from 'node:crypto';
import type { Queue } from 'bullmq';
import { jobs } from './jobs/index.js';
import type { Cache } from './lib/cache.js';
import type { Logger } from './lib/logger.js';
import { renderMetrics } from './metrics.js';

export interface AppDeps {
  queues: Map<string, Queue>;
  logger: Logger;
  isShuttingDown: () => boolean;
  /** When set, admin routes and the dashboard require the token (Bearer, or Basic with the token as password). */
  adminToken?: string | undefined;
  /** Mount the Bull Board dashboard at /admin/queues. */
  dashboard?: boolean;
  /** Optional cache Redis client wrapper. Never the queue Redis. */
  cache?: Cache | undefined;
}

export interface RouteRequest {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  /** Raw request body; routes that take JSON parse it themselves so every framework answers the same way. */
  body: string;
}

export interface RouteResponse {
  status: number;
  body: unknown;
  /** Set for non JSON responses such as /metrics. */
  contentType?: string;
}

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  admin: boolean;
  handle: (req: RouteRequest) => Promise<RouteResponse>;
}

export const DASHBOARD_PATH = '/admin/queues';
const COUNTS_CACHE_SECONDS = 2;

const json = (status: number, body: unknown): RouteResponse => ({ status, body });

/** The HTTP API as plain data, so the Hono, Express and Fastify adapters stay thin and behave identically. */
export function createRoutes({ queues, logger, isShuttingDown, cache }: AppDeps): Route[] {
  const queueOr404 = (name: string | undefined) => (name ? queues.get(name) : undefined);

  return [
    /** Liveness: process is up. Never touches Redis. */
    { method: 'GET', path: '/health/live', admin: false, handle: async () => json(200, { status: 'ok' }) },

    /** Readiness: queue Redis reachable and not draining. The cache Redis is optional and never affects readiness. */
    {
      method: 'GET',
      path: '/health/ready',
      admin: false,
      handle: async () => {
        if (isShuttingDown()) return json(503, { status: 'shutting_down' });
        try {
          const first = queues.values().next().value as Queue | undefined;
          // A cheap real round trip to Redis; fails fast because producers disable the offline queue.
          if (first) await withTimeout(first.getJobCounts('waiting'), 2000);
          return json(200, { status: 'ok' });
        } catch (err) {
          logger.warn({ err }, 'readiness check failed');
          return json(503, { status: 'redis_unavailable' });
        }
      },
    },

    /** Enqueue a job: POST /jobs/:name with a JSON payload validated by the job's schema. */
    {
      method: 'POST',
      path: '/jobs/:name',
      admin: false,
      handle: async ({ params, body }) => {
        const name = params.name ?? '';
        const def = jobs[name];
        const queue = queues.get(name);
        if (!def || !queue) return json(404, { error: 'unknown_queue', name });
        let payload: unknown;
        try {
          payload = JSON.parse(body);
        } catch {
          return json(400, { error: 'invalid_json' });
        }
        const parsed = def.payload.safeParse(payload);
        if (!parsed.success) return json(422, { error: 'validation_failed', issues: parsed.error.issues });
        const jobId = def.jobId(parsed.data);
        const job = await queue.add(name, parsed.data, jobId ? { jobId } : undefined);
        return json(202, { id: job.id, queue: name });
      },
    },

    /** Inspect a job's state. */
    {
      method: 'GET',
      path: '/jobs/:name/:id',
      admin: false,
      handle: async ({ params }) => {
        const queue = queueOr404(params.name);
        if (!queue) return json(404, { error: 'unknown_queue' });
        const job = await queue.getJob(params.id ?? '');
        if (!job) return json(404, { error: 'not_found' });
        return json(200, {
          id: job.id,
          state: await job.getState(),
          attemptsMade: job.attemptsMade,
          progress: job.progress,
          result: job.returnvalue ?? null,
          failedReason: job.failedReason ?? null,
        });
      },
    },

    /** Retry one failed job (manual dead letter handling). */
    {
      method: 'POST',
      path: '/jobs/:name/:id/retry',
      admin: true,
      handle: async ({ params }) => {
        const queue = queueOr404(params.name);
        if (!queue) return json(404, { error: 'unknown_queue' });
        const job = await queue.getJob(params.id ?? '');
        if (!job) return json(404, { error: 'not_found' });
        if ((await job.getState()) !== 'failed') return json(409, { error: 'not_failed' });
        await job.retry('failed');
        return json(202, { id: job.id, retried: true });
      },
    },

    /** Failed jobs that used up every attempt: the dead letter view. */
    {
      method: 'GET',
      path: '/queues/:name/failed',
      admin: true,
      handle: async ({ params, query }) => {
        const queue = queueOr404(params.name);
        if (!queue) return json(404, { error: 'unknown_queue' });
        const limit = Math.min(Math.max(Number(query.limit ?? 20) || 20, 1), 100);
        const failed = await queue.getFailed(0, limit - 1);
        return json(
          200,
          failed.map((j) => ({ id: j.id, attemptsMade: j.attemptsMade, failedReason: j.failedReason, finishedOn: j.finishedOn ?? null, data: j.data })),
        );
      },
    },

    /** Re-queue every failed job in a queue, e.g. after fixing a downstream outage. */
    {
      method: 'POST',
      path: '/queues/:name/retry-failed',
      admin: true,
      handle: async ({ params }) => {
        const queue = queueOr404(params.name);
        if (!queue) return json(404, { error: 'unknown_queue' });
        await queue.retryJobs({ state: 'failed' });
        return json(202, { queue: queue.name, retried: true });
      },
    },

    /** Prometheus scrape endpoint. */
    {
      method: 'GET',
      path: '/metrics',
      admin: true,
      handle: async () => ({ status: 200, body: await renderMetrics(queues), contentType: 'text/plain; version=0.0.4' }),
    },

    /** Queue counts for dashboards and alerts. Cached for a moment in the cache Redis when one is configured. */
    {
      method: 'GET',
      path: '/queues',
      admin: true,
      handle: async () => {
        const cached = await cache?.get('queue-counts');
        if (cached) return json(200, JSON.parse(cached));
        const out: Record<string, unknown> = {};
        for (const [name, q] of queues) out[name] = await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
        await cache?.set('queue-counts', JSON.stringify(out), COUNTS_CACHE_SECONDS);
        return json(200, out);
      },
    },
  ];
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Accepts `Bearer <token>` (scripts, Prometheus) or HTTP Basic with the token as the password
 * (browsers, so the dashboard can prompt). Compares in constant time.
 */
export function isAuthorized(header: string | undefined, token: string): boolean {
  if (!header) return false;
  let given: string | undefined;
  const [scheme, value = ''] = header.split(' ', 2);
  if (scheme?.toLowerCase() === 'bearer') given = value;
  else if (scheme?.toLowerCase() === 'basic') {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    const i = decoded.indexOf(':');
    given = i === -1 ? undefined : decoded.slice(i + 1);
  }
  return given !== undefined && timingSafeEqual(digest(given), digest(token));
}

export const UNAUTHORIZED = {
  status: 401,
  body: { error: 'unauthorized' },
  headers: { 'www-authenticate': 'Basic realm="admin", charset="UTF-8"' },
} as const;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<never>((_, rej) => {
      t = setTimeout(() => rej(new Error(`timed out after ${ms}ms`)), ms);
    }),
  ]);
}
