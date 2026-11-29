import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('applies defaults', () => {
    const c = loadConfig({});
    expect(c.PORT).toBe(3000);
    expect(c.REDIS_URL).toBe('redis://localhost:6379');
    expect(c.WORKER_CONCURRENCY).toBe(5);
  });
  it('coerces numbers', () => {
    expect(loadConfig({ PORT: '8080', JOB_ATTEMPTS: '3' })).toMatchObject({ PORT: 8080, JOB_ATTEMPTS: 3 });
  });
  it('fails fast with readable errors', () => {
    expect(() => loadConfig({ PORT: 'abc', REDIS_URL: 'nope' })).toThrow(/PORT[\s\S]*REDIS_URL|REDIS_URL[\s\S]*PORT/);
  });
});

describe('separate cache Redis', () => {
  it('accepts a cache on another server', () => {
    expect(loadConfig({ REDIS_URL: 'redis://queue:6379', CACHE_REDIS_URL: 'redis://cache:6379' }).CACHE_REDIS_URL).toBe('redis://cache:6379');
    expect(loadConfig({}).CACHE_REDIS_URL).toBeUndefined();
  });
  it('rejects the queue Redis as the cache, even on another database', () => {
    expect(() => loadConfig({ REDIS_URL: 'redis://localhost:6379', CACHE_REDIS_URL: 'redis://localhost:6379/1' })).toThrow(/CACHE_REDIS_URL/);
    expect(() => loadConfig({ CACHE_REDIS_URL: 'redis://user:pw@localhost' })).toThrow(/different Redis/);
  });
});

describe('dashboard flag', () => {
  it('defaults on and parses false', () => {
    expect(loadConfig({}).DASHBOARD).toBe(true);
    expect(loadConfig({ DASHBOARD: 'false' }).DASHBOARD).toBe(false);
    expect(() => loadConfig({ DASHBOARD: 'yes' })).toThrow(/DASHBOARD/);
  });
});
