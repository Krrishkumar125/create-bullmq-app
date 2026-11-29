import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Queue Redis. Must run with maxmemory-policy noeviction. */
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  /** Optional cache Redis with an eviction policy. Must not be the queue Redis. */
  CACHE_REDIS_URL: z.string().url().optional(),
  QUEUE_PREFIX: z.string().min(1).default('app'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(1000).default(5),
  JOB_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(5),
  JOB_BACKOFF_MS: z.coerce.number().int().min(0).default(2000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(25000),
  /** Optional. Protects /queues*, /metrics and retry endpoints with a bearer token. */
  ADMIN_TOKEN: z.string().min(16).optional(),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  /** Bull Board at /admin/queues. In production it is only mounted when ADMIN_TOKEN is set. */
  DASHBOARD: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
}).refine((c) => !c.CACHE_REDIS_URL || sameRedis(c.CACHE_REDIS_URL, c.REDIS_URL) === false, {
  path: ['CACHE_REDIS_URL'],
  message: 'must point at a different Redis than REDIS_URL (the cache evicts keys, the queue must not)',
});

/** maxmemory-policy is per server, so two databases on one host and port still share it. */
function sameRedis(a: string, b: string): boolean {
  const key = (s: string) => {
    const u = new URL(s);
    return `${u.hostname}:${u.port || '6379'}`;
  };
  return key(a) === key(b);
}

export type Config = z.infer<typeof EnvSchema>;

/**
 * Load `.env` from the working directory when it exists (Node 20.12+). Variables already set in the
 * environment win, so containers and CI keep full control.
 */
export function loadDotEnv(path = '.env'): void {
  try {
    process.loadEnvFile?.(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/** Parse and validate env. Fails fast with a readable list of problems. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
