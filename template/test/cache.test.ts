import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCache, type Cache } from '../src/lib/cache.js';

const silent = { warn: () => {} };

describe('cache', () => {
  it('treats an unreachable cache Redis as a miss instead of failing the request', async () => {
    const cache = createCache('redis://127.0.0.1:1', silent);
    await expect(cache.set('k', 'v', 5)).resolves.toBeUndefined();
    await expect(cache.get('k')).resolves.toBeNull();
    await cache.close();
  });
});

// Runs only when a cache Redis is available (the generated CI provides one on port 6380).
const url = process.env.CACHE_REDIS_URL;
describe.skipIf(!url)('cache (real Redis)', () => {
  let cache: Cache;
  beforeAll(() => {
    cache = createCache(url!, silent, `test-${Date.now()}:`);
  });
  afterAll(() => cache?.close());
  it('stores values with a TTL', async () => {
    // Commands fail fast (as a miss) until the client has connected, so wait for the first round trip.
    await vi.waitFor(async () => {
      await cache.set('counts', '{"a":1}', 5);
      expect(await cache.get('counts')).toBe('{"a":1}');
    });
    expect(await cache.get('missing')).toBeNull();
  });
});
