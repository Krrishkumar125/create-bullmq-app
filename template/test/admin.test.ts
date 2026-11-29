import { afterEach, describe, expect, it, vi } from 'vitest';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { renderMetrics } from '../src/metrics.js';
import { isAuthorized } from '../src/routes.js';
import type { Cache } from '../src/lib/cache.js';
import { start } from './helpers.js';

function fakeQueue(state = 'failed') {
  const job = { id: '7', attemptsMade: 5, failedReason: 'boom', finishedOn: 1, data: { a: 1 }, getState: vi.fn(async () => state), retry: vi.fn(async () => {}) };
  return {
    job,
    name: 'email',
    opts: {},
    getJob: vi.fn(async (id: string) => (id === '7' ? job : undefined)),
    getFailed: vi.fn(async () => [job]),
    retryJobs: vi.fn(async () => {}),
    getJobCounts: vi.fn(async () => ({ waiting: 2, failed: 1 })),
  };
}
const setup = async (opts: { state?: string; token?: string; dashboard?: boolean; cache?: Cache; queue?: Queue } = {}) => {
  const q = fakeQueue(opts.state);
  const request = await start({
    queues: new Map([['email', opts.queue ?? (q as unknown as Queue)]]),
    adminToken: opts.token,
    dashboard: opts.dashboard ?? false,
    cache: opts.cache,
  });
  return { request, q };
};
const POST = { method: 'POST' };

describe('dead-letter + retry', () => {
  it('lists failed jobs with a bounded limit', async () => {
    const { request, q } = await setup();
    const res = await request('/queues/email/failed?limit=1000');
    expect(res.status).toBe(200);
    expect(q.getFailed).toHaveBeenCalledWith(0, 99);
    expect(await res.json()).toEqual([{ id: '7', attemptsMade: 5, failedReason: 'boom', finishedOn: 1, data: { a: 1 } }]);
    expect((await request('/queues/nope/failed')).status).toBe(404);
  });
  it('retries one failed job, 409 if not failed, 404 if missing', async () => {
    const { request, q } = await setup();
    expect((await request('/jobs/email/7/retry', POST)).status).toBe(202);
    expect(q.job.retry).toHaveBeenCalledWith('failed');
    expect((await request('/jobs/email/8/retry', POST)).status).toBe(404);
    expect((await request('/jobs/nope/7/retry', POST)).status).toBe(404);
    expect((await (await setup({ state: 'active' })).request('/jobs/email/7/retry', POST)).status).toBe(409);
  });
  it('retries all failed jobs in a queue', async () => {
    const { request, q } = await setup();
    expect((await request('/queues/email/retry-failed', POST)).status).toBe(202);
    expect(q.retryJobs).toHaveBeenCalledWith({ state: 'failed' });
    expect((await request('/queues/nope/retry-failed', POST)).status).toBe(404);
  });
});

describe('metrics', () => {
  it('renders Prometheus text', async () => {
    const q = fakeQueue();
    const text = await renderMetrics(new Map([['email', q as unknown as Queue]]));
    expect(text).toContain('# TYPE bullmq_jobs gauge');
    expect(text).toContain('bullmq_jobs{queue="email",state="waiting"} 2');
    expect(text).toContain('bullmq_jobs{queue="email",state="active"} 0');
  });
  it('serves /metrics', async () => {
    const res = await (await setup()).request('/metrics');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/plain/);
    expect(await res.text()).toContain('bullmq_jobs{queue="email",state="waiting"} 2');
  });
});

describe('queue counts cache', () => {
  it('serves repeat /queues reads from the cache Redis', async () => {
    const store = new Map<string, string>();
    const cache: Cache = {
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => void store.set(k, v)),
      close: async () => {},
    };
    const { request, q } = await setup({ cache });
    const first = await (await request('/queues')).json();
    const second = await (await request('/queues')).json();
    expect(second).toEqual(first);
    expect(q.getJobCounts).toHaveBeenCalledTimes(1);
    expect(cache.set).toHaveBeenCalledWith('queue-counts', JSON.stringify(first), 2);
  });
});

describe('admin token', () => {
  const token = 'a-very-long-admin-token';
  const basic = (pw: string) => `Basic ${Buffer.from(`admin:${pw}`).toString('base64')}`;
  it('protects admin routes but not health or enqueue', async () => {
    const { request } = await setup({ token });
    for (const [path, method] of [['/metrics', 'GET'], ['/queues', 'GET'], ['/queues/email/failed', 'GET'], ['/jobs/email/7/retry', 'POST']] as const) {
      const denied = await request(path, { method });
      expect(denied.status, path).toBe(401);
      expect(denied.headers.get('www-authenticate'), path).toMatch(/^Basic/);
      expect((await request(path, { method, headers: { authorization: `Bearer ${token}` } })).status, path).not.toBe(401);
      expect((await request(path, { method, headers: { authorization: basic(token) } })).status, path).not.toBe(401);
      expect((await request(path, { method, headers: { authorization: 'Bearer wrong-token-value' } })).status, path).toBe(401);
    }
    expect((await request('/health/live')).status).toBe(200);
  });
  it('checks Bearer and Basic credentials', () => {
    expect(isAuthorized(`Bearer ${token}`, token)).toBe(true);
    expect(isAuthorized(basic(token), token)).toBe(true);
    expect(isAuthorized(basic('nope'), token)).toBe(false);
    expect(isAuthorized(`Bearer ${token}x`, token)).toBe(false);
    expect(isAuthorized(undefined, token)).toBe(false);
    expect(isAuthorized('Basic !!!', token)).toBe(false);
  });
});

describe('dashboard (Bull Board)', () => {
  const token = 'a-very-long-admin-token';
  // Bull Board only accepts real BullMQ queues. This one points at a closed port and never retries,
  // which is enough to render the UI without a Redis server.
  const queues: Queue[] = [];
  const offlineQueue = () => {
    const connection = new Redis({ host: '127.0.0.1', port: 1, lazyConnect: true, maxRetriesPerRequest: null, retryStrategy: () => null });
    connection.on('error', () => {});
    const q = new Queue('email', { connection });
    q.on('error', () => {});
    queues.push(q);
    return q;
  };
  afterEach(async () => {
    await Promise.all(queues.splice(0).map((q) => q.close().catch(() => {})));
  });
  it('serves the UI and its assets at /admin/queues', async () => {
    const { request } = await setup({ dashboard: true, queue: offlineQueue() });
    const page = await request('/admin/queues');
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toMatch(/<div id="root"/);
    const base = html.match(/<base href="([^"]+)"/)?.[1] ?? '/admin/queues/';
    const asset = html.match(/src="([^"]+\.js)"/)?.[1];
    expect(asset).toBeDefined();
    const res = await request(new URL(asset!, `http://x${base}`).pathname);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/javascript/);
  });
  it('requires the admin token when one is set', async () => {
    const { request } = await setup({ dashboard: true, token, queue: offlineQueue() });
    const denied = await request('/admin/queues');
    expect(denied.status).toBe(401);
    expect(denied.headers.get('www-authenticate')).toMatch(/^Basic/);
    expect((await request('/admin/queues/api/queues')).status).toBe(401);
    const ok = await request('/admin/queues', { headers: { authorization: `Basic ${Buffer.from(`admin:${token}`).toString('base64')}` } });
    expect(ok.status).toBe(200);
  });
  it('is not mounted when disabled', async () => {
    expect((await (await setup({ dashboard: false })).request('/admin/queues')).status).toBe(404);
  });
});
