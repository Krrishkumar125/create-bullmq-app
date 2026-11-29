import { Redis } from 'ioredis';
import type { Logger } from './logger.js';
import { attachRedisErrorListener, connectionFromUrl } from './redis.js';

/** A small get/set wrapper over the cache Redis. Cache failures are logged and treated as a miss. */
export interface Cache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  close(): Promise<void>;
}

/**
 * The cache lives in its own Redis (CACHE_REDIS_URL), configured with an eviction policy such as allkeys-lru.
 * Queue data must never share that instance: BullMQ needs maxmemory-policy noeviction, or Redis may drop job keys.
 */
export function createCache(url: string, logger: Pick<Logger, 'warn'>, prefix = 'cache:'): Cache {
  const client = new Redis({ ...connectionFromUrl(url), maxRetriesPerRequest: 1, enableOfflineQueue: false, keyPrefix: prefix });
  attachRedisErrorListener(client, logger);
  return {
    async get(key) {
      try {
        return await client.get(key);
      } catch (err) {
        logger.warn({ err: (err as Error).message, key }, 'cache read failed');
        return null;
      }
    },
    async set(key, value, ttlSeconds) {
      try {
        await client.set(key, value, 'EX', ttlSeconds);
      } catch (err) {
        logger.warn({ err: (err as Error).message, key }, 'cache write failed');
      }
    },
    async close() {
      await client.quit().catch(() => client.disconnect());
    },
  };
}
