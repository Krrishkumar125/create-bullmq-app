# create-bullmq-app

## 0.4.0

### Minor Changes

- Added a parent/child `FlowProducer` example in `src/flows/order.ts` (an `order` parent job whose `charge` and `email` children finish first), with an end-to-end test in `test/integration.test.ts` and README documentation (#2).

### Patch Changes

- Declared `@bull-board/ui` explicitly in template dependencies so strict package managers resolve Bull Board cleanly.
- Refreshed all three pinned template lockfiles (Hono, Express, Fastify) to current compatible dependency versions, clearing the `hono` and `minimatch` advisories.
- Added `CONTRIBUTING.md` with local setup, testing, and lockfile rules (#7).

## 0.3.0

### Minor Changes

- `--framework hono|express|fastify` (also asked in the interactive setup). All three share the same routes in `src/routes.ts`, the same tests, which now start the real server and talk to it over HTTP, and their own pinned lockfile. Hono stays the default (#5).
- Bull Board dashboard at `/admin/queues` in every framework. `DASHBOARD=false` turns it off, and with `NODE_ENV=production` it is only mounted when `ADMIN_TOKEN` is set (#1).
- Admin routes and the dashboard accept HTTP Basic auth with `ADMIN_TOKEN` as the password, next to `Authorization: Bearer`, so a browser can open the dashboard. Tokens are compared in constant time.
- The compose file now runs two Redis servers: `redis-queue` with `noeviction` and AOF for BullMQ, and `redis-cache` with `allkeys-lru` and no persistence. The new optional `CACHE_REDIS_URL` must name a different host and port than `REDIS_URL`, or the app refuses to start. `src/lib/cache.ts` is a small cache client that treats errors as misses, and `GET /queues` uses it for 2 seconds.

### Patch Changes

- `npm run dev:api` and `dev:worker` now read `.env` (Node 20.12+). Before, the quickstart told you to copy `.env.example` to `.env` but nothing loaded it. Variables already set in the environment still win.
- Generated projects use eslint-plugin-bullmq 0.2.0.
- Without Docker, the next steps start Redis with `--maxmemory-policy noeviction`.

## 0.2.4

### Patch Changes

- Generated projects now ship current dependencies: BullMQ 6.7.8, ioredis 6, ESLint 10, typescript-eslint 8.73 and eslint-plugin-bullmq 0.1.3, with a regenerated lockfile that has a single copy of ioredis.
- README: the comparison table no longer uses dashes for empty cells.

## 0.2.3

### Patch Changes

- Generated projects rate-limit repeated Redis connection error logs instead of flooding the console. Thanks @Aaqibhafeezkhan (#6).

## 0.2.2

### Patch Changes

- Generated projects now include ESLint (`npm run lint`) with typescript-eslint and eslint-plugin-bullmq's recommended preset, and CI runs it.

## 0.2.1

### Patch Changes

- npm metadata: shorter description, focused keywords, homepage/bugs links; README links sibling packages.

## 0.2.0

- Bun support: `bunx create-bullmq-app` / `bun create bullmq-app` is detected, and `--pm bun` is accepted.
- pnpm, yarn and bun projects no longer ship the npm `package-lock.json`. Their generated CI workflow and README
  use that package manager (setup action, frozen install, `<pm> run ...`).
- Fix: `pnpm run new:queue -- <name>` (and yarn) failed because those package managers pass a literal `--`
  to the script. Next steps now print `<pm> run new:queue <name>` for non-npm managers.
- Tests run on Windows in CI, and generated pnpm/bun projects are typechecked, tested against Redis and built in CI.

## 0.1.1

- Fix: the CLI did nothing when run via `npm create` / `npx`, because the entry check compared the `.bin` symlink path with the real file. It now compares real paths (regression test added).
- Fix: scaffolding failed when the CLI was installed from npm, because the copy filter skipped every path containing `node_modules`, including the template itself. The filter now looks only at paths inside the template.

## 0.1.0

First public release.

- Scaffolds a BullMQ + TypeScript service: Hono API, separate worker, graceful shutdown, health checks, typed env, pino logs, Docker, CI against real Redis.
- Interactive prompts when run without a directory; `-y` and `--no-*` flags for CI.
- `npm run new:queue -- <name>` generator in generated projects.
- `GET /metrics` Prometheus endpoint, failed-job listing and retry endpoints, optional `ADMIN_TOKEN` bearer auth.
- Cron (`upsertJobScheduler`) and per-queue rate-limit examples.
