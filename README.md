# create-bullmq-app

[![npm](https://img.shields.io/npm/v/create-bullmq-app)](https://www.npmjs.com/package/create-bullmq-app)
[![CI](https://github.com/Krrishkumar125/create-bullmq-app/actions/workflows/ci.yml/badge.svg)](https://github.com/Krrishkumar125/create-bullmq-app/actions/workflows/ci.yml)
[![downloads](https://img.shields.io/npm/dm/create-bullmq-app)](https://www.npmjs.com/package/create-bullmq-app)

Scaffold a **production-ready BullMQ + TypeScript service** in one command: an HTTP API (Hono, Express or Fastify) that validates and enqueues jobs, a separate worker process, a Bull Board dashboard, health checks, graceful shutdown, Docker with a queue Redis kept apart from the cache Redis, and CI that tests against real Redis.

```bash
npm create bullmq-app@latest my-service
npm create bullmq-app@latest my-service -- --framework fastify   # or express, default hono
# or just `npm create bullmq-app@latest` and answer a few questions
```

## The problem

Every team that adopts BullMQ rediscovers the same production lessons the hard way:

- **Deploys leave jobs stuck in `active`** because workers are killed instead of drained ([r/node](https://www.reddit.com/r/node/comments/1lb7bdx/do_you_folks_face_problem_with_bullmq_when_worker/), [r/node: "lessons learned the hard way"](https://www.reddit.com/r/node/comments/1sk55lc/migrating_from_cron_jobs_to_bull_queues_in/)).
- **Workers crash or hang** because the Redis connection doesn't use `maxRetriesPerRequest: null`, while API producers _should_ fail fast.
- **Duplicate jobs** on client retries, because nobody set a deterministic `jobId`.
- **Redis fills up** because completed/failed jobs are never trimmed, or silently loses jobs because `maxmemory-policy` isn't `noeviction`.
- **No probes**: orchestrators can't tell a draining worker from a healthy one.

The [BullMQ "Going to production" guide](https://docs.bullmq.io/guide/going-to-production) explains these, but there is no maintained starter that wires them all together and tests them. Most people copy snippets from blog posts.

## What you get

|                         |                                                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **API** (Hono, Express or Fastify) | `POST /jobs/:name` validates with Zod and enqueues (202), `GET /jobs/:name/:id` state, `GET /queues` counts. Routes are written once in `src/routes.ts`; `src/http.ts` adapts them to the framework you picked |
| **Dashboard**           | [Bull Board](https://github.com/felixmosh/bull-board) at `/admin/queues`, behind `ADMIN_TOKEN` (Basic auth so browsers can log in); in production it is only mounted when the token is set |
| **Worker**              | separate process, concurrency from env, structured events for completed/failed/stalled                                              |
| **Graceful shutdown**   | SIGINT/SIGTERM → readiness flips to 503 → HTTP server / workers drain → hard timeout                                                |
| **Health**              | `/health/live` and `/health/ready` on both API and worker                                                                           |
| **Failed jobs / retry** | `GET /queues/:name/failed` (dead-letter view), `POST /jobs/:name/:id/retry`, `POST /queues/:name/retry-failed`                      |
| **Metrics**             | `GET /metrics` in Prometheus format (`bullmq_jobs{queue,state}`), no extra dependency                                               |
| **Cron jobs**           | `schedule: { pattern, tz }` on a job, registered with `upsertJobScheduler` so N workers never duplicate it                          |
| **Parent/child flows**  | `src/flows/order.ts` example using `FlowProducer` (`charge` and `email` children run before the parent `order` job)                 |
| **Rate limits**         | `limiter: { max, duration }` per queue, enforced across all workers                                                                 |
| **Admin auth**          | set `ADMIN_TOKEN` to protect the dashboard, admin, metrics and retry routes (Bearer, or Basic with the token as password)          |
| **Idempotency**         | optional `idempotencyKey` becomes a deterministic `jobId`                                                                           |
| **Safe defaults**       | exponential backoff, attempts, bounded `removeOnComplete/Fail`, correct Redis options for producers vs workers, TLS via `rediss://` |
| **Typed config**        | Zod-validated env that fails fast with a readable list of errors                                                                    |
| **Logging**             | pino JSON logs with secret redaction                                                                                                |
| **Two Redis servers**   | queue Redis with `noeviction` and AOF, separate cache Redis with `allkeys-lru`; config refuses to point both at one server        |
| **Docker**              | multi-stage non-root image, compose with both Redis servers, 2 worker replicas, `stop_grace_period`                               |
| **Lint**                | ESLint with typescript-eslint and [eslint-plugin-bullmq](https://www.npmjs.com/package/eslint-plugin-bullmq), which catches BullMQ production pitfalls; runs in CI|
| **Tests + CI**          | Vitest unit tests plus integration tests against real Redis in GitHub Actions                                                       |

Adding a queue = one command: `npm run new:queue -- resize-image` writes `src/jobs/resize-image.ts` (name, payload schema, id, processor) and registers it.

## Options

```
npm create bullmq-app@latest [dir] [-y] [--framework hono|express|fastify] [--no-docker] [--no-ci] [--no-install] [--no-git] [--pm npm|pnpm|yarn|bun]
```

Every framework gets the same routes, tests, dashboard and pinned lockfile. CI scaffolds all three and runs their tests, lint and a smoke test against real Redis.

## Quickstart (generated project)

```bash
cd my-service
cp .env.example .env
docker compose up -d redis-queue redis-cache
npm run dev:api
npm run dev:worker
curl -X POST localhost:3000/jobs/email -H 'content-type: application/json' \
  -d '{"to":"you@example.com","subject":"Hi","body":"Hello","idempotencyKey":"welcome-1"}'
open http://localhost:3000/admin/queues
```

### Why two Redis servers

BullMQ needs `maxmemory-policy noeviction`: under memory pressure any other policy can delete job keys, and those jobs are lost without an error. A cache wants the opposite, an eviction policy such as `allkeys-lru`. The policy is set per server, so a second database number on the same server does not separate them. The compose file runs `redis-queue` and `redis-cache` as two servers, `REDIS_URL` and `CACHE_REDIS_URL` point at them, and the app exits at startup if both URLs name the same host and port. The cache is optional; if it is down, requests treat it as a miss.

## Compared with alternatives

|                                         | create-bullmq-app       | NestJS + `@nestjs/bullmq` | Bull Board examples                | BullMQ docs examples |
| --------------------------------------- | ----------------------- | ------------------------- | ---------------------------------- | -------------------- |
| Scaffolds a runnable queue service      | ✅                      | you add the queue module  | demo app, queue and worker in one process | ❌ snippets   |
| Separate API and worker processes       | ✅                      | you set it up             | ❌                                 | described            |
| HTTP framework                          | Hono, Express, Fastify  | Express or Fastify        | one per example                    | n/a                  |
| Dashboard                               | ✅ Bull Board, token protected | add `@bull-board/nestjs` | ✅ (it is the dashboard)     | ❌                   |
| Queue Redis apart from cache Redis      | ✅ compose and a startup check | ❌                 | ❌                                 | `noeviction` documented |
| Graceful drain and readiness flip       | ✅                      | partial (shutdown hooks)  | ❌                                 | snippet              |
| Producer vs worker Redis settings       | ✅                      | you configure it          | ❌                                 | documented           |
| Idempotent enqueue                      | ✅                      | you add it                | ❌                                 | documented           |
| Tested against real Redis in CI         | ✅                      | ❌                        | ❌                                 | ❌                   |

If you already run NestJS, use `@nestjs/bullmq`; this starter is for a small standalone queue service. Bull Board is a dependency here, not a competitor: the generated app mounts it.

## Related tools

- [eslint-plugin-bullmq](https://github.com/Krrishkumar125/eslint-plugin-bullmq): lint rules from BullMQ's going-to-production guide. Generated projects already pass them.
- [eslint-plugin-webhook-safety](https://github.com/Krrishkumar125/eslint-plugin-webhook-safety): lint rules for Stripe webhook handlers that enqueue jobs.
- [webhook-crash-lab](https://github.com/Krrishkumar125/webhook-crash-lab) and its [MCP server / agent plugin](https://github.com/Krrishkumar125/webhook-crash-lab-mcp): replay duplicate and out-of-order webhooks against your app.

## Roadmap

- [x] Interactive setup, `new:queue` generator, Prometheus `/metrics`, cron + rate-limit examples, failed-job retry endpoints
- [x] Bull Board dashboard at `/admin/queues`
- [x] Express and Fastify flavours (`--framework`)
- [x] Queue Redis kept apart from the cache Redis
- [x] Flow (parent/child) example
- [ ] OpenTelemetry tracing across producer → worker

## Development

```bash
npm test                                   # CLI tests
node bin/index.js /tmp/demo --framework express   # try the scaffolder locally
node scripts/sync-frameworks.mjs           # after changing template/package.json: regenerate framework package files and lockfiles
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, testing against Redis, and lockfile guidelines.

MIT © Krrish Kumar

## Sibling packages

Other tools by the same author:

- [secret-blast-radius](https://www.npmjs.com/package/secret-blast-radius): what a malicious npm install could steal, plus a rotation plan
- [zod-india](https://www.npmjs.com/package/zod-india): Zod schemas for GSTIN, PAN, IFSC, UPI and Aadhaar
- [webhook-crash-lab](https://www.npmjs.com/package/webhook-crash-lab): crash-test webhook handlers against duplicates and races
- [webhook-crash-lab-mcp](https://www.npmjs.com/package/webhook-crash-lab-mcp): MCP server so coding agents can run webhook-crash-lab
- [eslint-plugin-bullmq](https://www.npmjs.com/package/eslint-plugin-bullmq): lint rules for BullMQ production pitfalls
- [eslint-plugin-webhook-safety](https://www.npmjs.com/package/eslint-plugin-webhook-safety): lint rules for unsafe Stripe webhook handlers
