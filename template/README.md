# __APP_NAME__

BullMQ + TypeScript service scaffolded with `create-bullmq-app`.

```bash
cp .env.example .env
docker compose up -d redis-queue redis-cache
npm run dev:api      # http://localhost:3000
npm run dev:worker
curl -X POST localhost:3000/jobs/email -H 'content-type: application/json' \
  -d '{"to":"you@example.com","subject":"Hi","body":"Hello","idempotencyKey":"welcome-1"}'
```

Open http://localhost:3000/admin/queues for the Bull Board dashboard.

Add a queue: `npm run new:queue -- resize-image` creates `src/jobs/resize-image.ts` and registers it.

Per-queue options live next to the processor in each job file:

- `limiter: { max: 10, duration: 1000 }`: rate limit across all workers (see `email.ts`).
- `schedule: { pattern: '0 9 * * *', tz: 'Asia/Kolkata', data }`: cron job, registered idempotently on worker start (see `daily-report.ts`).
- `concurrency`: per-queue override of `WORKER_CONCURRENCY`.

## Parent/child flows (`FlowProducer`)

`src/flows/order.ts` shows how to model a parent/child workflow with BullMQ's `FlowProducer`. Calling `enqueueOrderFlow(flowProducer, { orderId, amountCents, customerEmail })` creates an `order` parent job whose children (`charge` and `email`) run first. Once both children complete, `processOrder` reads their return values with `await job.getChildrenValues()`. See `test/integration.test.ts` for the end-to-end test against Redis.

## Two Redis servers

| | `REDIS_URL` (queue) | `CACHE_REDIS_URL` (cache, optional) |
| --- | --- | --- |
| Holds | BullMQ jobs, schedules, locks | short-lived values that can be recomputed |
| `maxmemory-policy` | `noeviction` (BullMQ requires it; an evicted job key is a lost job) | `allkeys-lru` |
| Persistence | AOF | none |
| When it is down | readiness fails, enqueue fails | cache misses, requests still work |

The app refuses to start if both URLs point at the same host and port, because the eviction policy is set per server, so a separate database number does not help. `src/lib/cache.ts` is the cache client; `GET /queues` uses it to cache counts for 2 seconds. Leave `CACHE_REDIS_URL` unset to run without a cache.

## Dashboard and admin routes

Bull Board is mounted at `/admin/queues` (set `DASHBOARD=false` to turn it off). It can retry, promote and delete jobs, so with `NODE_ENV=production` it is only mounted when `ADMIN_TOKEN` is set.

With `ADMIN_TOKEN` set, the dashboard, `/queues*`, `/metrics` and the retry endpoints need either `Authorization: Bearer <token>` or HTTP Basic auth with the token as the password (any username), so a browser can open the dashboard.

| Endpoint | Purpose |
| --- | --- |
| `GET /health/live` | liveness (no Redis) |
| `GET /health/ready` | readiness (queue Redis ping, 503 while draining) |
| `POST /jobs/:name` | validate + enqueue (202) |
| `GET /jobs/:name/:id` | job state, attempts, result |
| `GET /queues` | job counts per queue |
| `GET /queues/:name/failed?limit=20` | failed jobs that used up every retry (dead-letter view) |
| `POST /jobs/:name/:id/retry` | retry one failed job |
| `POST /queues/:name/retry-failed` | retry every failed job in a queue |
| `GET /metrics` | Prometheus metrics (`bullmq_jobs{queue,state}`) |
| `GET /admin/queues` | Bull Board dashboard |

## Where the HTTP code lives

`src/routes.ts` holds every route as plain data and handlers. `src/http.ts` adapts them to the web framework this project was created with and mounts the dashboard. Add new routes to `routes.ts`. The tests in `test/app.test.ts` and `test/admin.test.ts` start the real server and talk to it over HTTP, so they do not depend on the framework.
