# Contributing

Contributions are welcome. Keep pull requests focused on one change and include tests when you add or change behavior.

## Requirements

- Node.js 20 or newer

## Local setup

Clone the repository and run the CLI tests (the scaffolder itself has no runtime dependencies to install):

```bash
npm test
```

This runs the unit tests in `test/cli.test.js` and `test/package-metadata.test.js`. You do not need Redis for these tests.

## Trying the scaffolder locally

Generate a project into a temporary folder without running install or git init:

```bash
node bin/index.js /tmp/demo --no-install --no-git
```

You can also pass `--framework hono`, `--framework express`, or `--framework fastify`, and `--pm npm|pnpm|yarn|bun`.

## Testing a generated project

In CI (`.github/workflows/ci.yml`), the `generated-app` and `generated-app-other-pms` jobs scaffold projects and run lint, typecheck, tests, `new:queue`, and build against a real Redis server. To run the same checks locally on a generated project:

```bash
cd /tmp/demo
npm ci
npm run lint
npm run typecheck
REDIS_URL=redis://127.0.0.1:6379 npm test
npm run build
```

## Pinned lockfiles

`template/_package-lock.json` (and the Express and Fastify overlays in `frameworks/`) are pinned lockfiles for the default `npm` path. Do not refresh template dependencies in a docs-only or unrelated pull request.

When you intentionally change dependencies in `template/package.json` or `frameworks/frameworks.json`, regenerate the overlays and lockfiles with:

```bash
node scripts/sync-frameworks.mjs
```

## Pull request checklist

- Run `npm test` and confirm all tests pass.
- If you changed files under `template/` or `frameworks/`, scaffold a project and run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`.
- Keep documentation and commit messages plain and direct.
