import { loadConfig, loadDotEnv } from './config.js';
import { createHttpServer, FRAMEWORK } from './http.js';
import { createCache } from './lib/cache.js';
import { createLogger } from './lib/logger.js';
import { onShutdown } from './lib/shutdown.js';
import { createQueues } from './queues.js';

loadDotEnv();
const config = loadConfig();
const logger = createLogger(config, 'api');
const { queues, closeAll } = createQueues(config, logger);
const cache = config.CACHE_REDIS_URL ? createCache(config.CACHE_REDIS_URL, logger) : undefined;
let draining = false;

// The dashboard can delete and retry jobs, so production only gets it behind ADMIN_TOKEN.
const dashboard = config.DASHBOARD && (config.NODE_ENV !== 'production' || !!config.ADMIN_TOKEN);
if (config.DASHBOARD && !dashboard) logger.warn('dashboard disabled: set ADMIN_TOKEN to use it in production');

const server = createHttpServer({ queues, logger, isShuttingDown: () => draining, adminToken: config.ADMIN_TOKEN, dashboard, cache });
const port = await server.listen(config.PORT);
logger.info({ port, framework: FRAMEWORK, dashboard }, 'api listening');

onShutdown(
  [
    { name: 'readiness', close: async () => { draining = true; } },
    { name: 'http', close: () => server.close() },
    { name: 'queues+redis', close: closeAll },
    { name: 'cache', close: async () => cache?.close() },
  ],
  { logger, timeoutMs: config.SHUTDOWN_TIMEOUT_MS },
);
