import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { detectPm, FRAMEWORKS, prompt, scaffold, validName } from '../bin/index.js';
import { packageFor } from '../scripts/sync-frameworks.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'cba-'));

test('scaffolds a full project', () => {
  const dir = join(tmp(), 'my-svc');
  scaffold(dir);
  for (const f of ['.gitignore', '.github/workflows/ci.yml', 'Dockerfile', 'docker-compose.yml', 'src/api.ts', 'src/worker.ts', '.env.example']) {
    assert.ok(existsSync(join(dir, f)), f);
  }
  assert.ok(!existsSync(join(dir, '_gitignore')));
  assert.equal(JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).name, 'my-svc');
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name, 'my-svc');
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /^# my-svc/);
});

test('--no-docker and --no-ci remove files', () => {
  const dir = join(tmp(), 'lean');
  scaffold(dir, { docker: false, ci: false });
  assert.ok(!existsSync(join(dir, 'Dockerfile')));
  assert.ok(!existsSync(join(dir, '.github')));
  assert.ok(!existsSync(join(dir, '_github')));
  assert.doesNotMatch(readFileSync(join(dir, 'README.md'), 'utf8'), /docker compose/);
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /maxmemory-policy noeviction/);
  assert.match(readFileSync(join(dir, '.env.example'), 'utf8'), /^# CACHE_REDIS_URL=/m, 'no cache Redis without compose');
});

test('refuses non-empty directories and bad names', () => {
  const dir = join(tmp(), 'full');
  mkdirSync(dir);
  writeFileSync(join(dir, 'x'), '');
  assert.throws(() => scaffold(dir), /not empty/);
  assert.throws(() => scaffold(join(tmp(), 'Bad Name!')), /valid npm package name/);
});

test('validName and detectPm', () => {
  assert.ok(validName('ok-name'));
  assert.ok(validName('@scope/pkg'));
  assert.ok(!validName('.hidden'));
  assert.equal(detectPm('pnpm/9.0.0 npm/? node/v22'), 'pnpm');
  assert.equal(detectPm('yarn/4'), 'yarn');
  assert.equal(detectPm(''), 'npm');
});

test('CLI end to end with --help and without install', () => {
  const bin = fileURLToPath(new URL('../bin/index.js', import.meta.url));
  const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--no-docker/);
  const cwd = tmp();
  const r = spawnSync(process.execPath, [bin, 'svc', '--no-install', '--no-git'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cwd, 'svc', 'src', 'jobs', 'email.ts')));
  const missing = spawnSync(process.execPath, [bin], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
});

test('interactive prompt uses answers and defaults', async () => {
  const answers = ['Bad Name!', 'svc-a', 'koa', 'Fastify', 'n', '', 'no', 'y'];
  const asked = [];
  const r = await prompt(async (q) => (asked.push(q), answers.shift()));
  assert.deepEqual(r, { dir: 'svc-a', framework: 'fastify', docker: false, ci: true, install: false, git: true });
  assert.equal(asked.length, 8);
  const d = await prompt(async () => '', { dir: 'x', docker: false });
  assert.deepEqual(d, { dir: 'x', framework: 'hono', docker: false, ci: true, install: true, git: true });
});

test('--yes without a dir uses the default name', () => {
  const bin = fileURLToPath(new URL('../bin/index.js', import.meta.url));
  const cwd = tmp();
  const r = spawnSync(process.execPath, [bin, '-y', '--no-install', '--no-git'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cwd, 'my-bullmq-app', 'scripts', 'new-queue.mjs')));
  assert.match(r.stdout, /new:queue/);
});

test('runs when invoked through a symlink (npx / node_modules/.bin)', () => {
  const bin = fileURLToPath(new URL('../bin/index.js', import.meta.url));
  const cwd = tmp();
  const link = join(cwd, 'create-bullmq-app');
  symlinkSync(bin, link);
  const r = spawnSync(process.execPath, [link, 'svc', '--no-install', '--no-git'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cwd, 'svc', 'package.json')));
});

test('detectPm recognises bun', () => {
  assert.equal(detectPm('bun/1.2.0 npm/? node/v22.6.0 linux x64'), 'bun');
});

test('new:queue accepts the name after a literal "--" (pnpm/yarn pass it through)', () => {
  const dir = join(tmp(), 'q-svc');
  scaffold(dir);
  const script = join(dir, 'scripts', 'new-queue.mjs');
  const r = spawnSync(process.execPath, [script, '--', 'resize-image'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'src', 'jobs', 'resize-image.ts')));
});

for (const pm of ['pnpm', 'yarn', 'bun']) {
  test(`scaffold for ${pm}: no npm lockfile and CI uses ${pm}`, () => {
    const dir = join(tmp(), `svc-${pm}`);
    scaffold(dir, { pm });
    assert.ok(!existsSync(join(dir, 'package-lock.json')));
    const ci = readFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'utf8');
    assert.doesNotMatch(ci, /npm ci/);
    assert.match(ci, new RegExp(`${pm} (run )?typecheck`));
    if (pm === 'bun') assert.match(ci, /oven-sh\/setup-bun/);
    if (pm === 'pnpm') assert.match(ci, /pnpm\/action-setup/);
  });
}

test('scaffold for npm keeps the pinned lockfile and npm ci', () => {
  const dir = join(tmp(), 'svc-npm');
  scaffold(dir, { pm: 'npm' });
  assert.ok(existsSync(join(dir, 'package-lock.json')));
  assert.match(readFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'utf8'), /npm ci/);
});

test('--pm bun is accepted on the CLI and next steps use bun', () => {
  const bin = fileURLToPath(new URL('../bin/index.js', import.meta.url));
  const cwd = tmp();
  const r = spawnSync(process.execPath, [bin, 'bsvc', '--no-install', '--no-git', '--pm', 'bun'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /bun run dev:api/);
  assert.match(r.stdout, /bun run new:queue <name>/);
});

test('generated project lints with the eslint-plugin-bullmq preset in CI', () => {
  const dir = join(tmp(), 'lint-svc');
  scaffold(dir);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.lint, 'eslint .');
  assert.ok(pkg.devDependencies['eslint-plugin-bullmq']);
  assert.match(readFileSync(join(dir, 'eslint.config.js'), 'utf8'), /bullmq\.configs\.recommended/);
  assert.match(readFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'utf8'), /npm run lint/);
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  assert.ok(lock.packages['node_modules/eslint-plugin-bullmq'], 'lockfile pins the plugin');
});

test('generated project pins current majors and the lockfile agrees with package.json', () => {
  const dir = join(tmp(), 'pin-svc');
  scaffold(dir);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  const major = (name) => Number(lock.packages[`node_modules/${name}`].version.split('.')[0]);
  assert.equal(major('bullmq'), 6);
  assert.equal(major('ioredis'), 6);
  assert.equal(major('eslint'), 10);
  assert.match(lock.packages['node_modules/eslint-plugin-bullmq'].version, /^0\.([2-9]|\d{2,})\./);
  const nested = Object.keys(lock.packages).filter((k) => k.endsWith('/node_modules/ioredis'));
  assert.deepEqual(nested, [], 'one copy of ioredis, so BullMQ and the app share types');
  const root = lock.packages[''];
  for (const section of ['dependencies', 'devDependencies']) {
    assert.deepEqual(root[section], pkg[section], `${section} in the lockfile match package.json`);
  }
});

const FRAMEWORK_DEPS = { hono: ['hono', '@hono/node-server', '@bull-board/hono'], express: ['express', '@bull-board/express'], fastify: ['fastify', '@bull-board/fastify'] };

test('offers hono, express and fastify', () => {
  assert.deepEqual([...FRAMEWORKS].sort(), ['express', 'fastify', 'hono']);
  assert.throws(() => scaffold(join(tmp(), 'koa-svc'), { framework: 'koa' }), /Unknown framework: koa/);
});

for (const framework of ['hono', 'express', 'fastify']) {
  test(`--framework ${framework}: adapter, dependencies and a matching lockfile`, () => {
    const dir = join(tmp(), `fw-${framework}`);
    assert.equal(scaffold(dir, { framework }).framework, framework);
    const http = readFileSync(join(dir, 'src', 'http.ts'), 'utf8');
    assert.match(http, new RegExp(`export const FRAMEWORK = '${framework}'`));
    assert.match(http, /createBullBoard/);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    assert.equal(pkg.name, `fw-${framework}`);
    for (const [fw, deps] of Object.entries(FRAMEWORK_DEPS)) {
      for (const d of deps) assert.equal(d in pkg.dependencies, fw === framework, `${d} in ${framework} project`);
    }
    assert.ok(pkg.dependencies['@bull-board/api']);
    const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
    assert.equal(lock.name, `fw-${framework}`);
    for (const section of ['dependencies', 'devDependencies']) assert.deepEqual(lock.packages[''][section], pkg[section], section);
    assert.deepEqual(Object.keys(lock.packages).filter((k) => k.endsWith('/node_modules/ioredis')), [], 'one copy of ioredis');
    assert.ok(!existsSync(join(dir, 'frameworks.json')));
  });
}

test('framework overlays stay in sync with the template package.json', () => {
  for (const framework of ['express', 'fastify']) {
    const overlay = JSON.parse(readFileSync(new URL(`../frameworks/${framework}/package.json`, import.meta.url), 'utf8'));
    assert.deepEqual(overlay, packageFor(framework), `run node scripts/sync-frameworks.mjs (${framework})`);
  }
  const template = JSON.parse(readFileSync(new URL('../template/package.json', import.meta.url), 'utf8'));
  assert.deepEqual(template, packageFor('hono'));
});

test('compose keeps the queue Redis (noeviction) apart from the cache Redis', () => {
  const dir = join(tmp(), 'compose-svc');
  scaffold(dir);
  const compose = readFileSync(join(dir, 'docker-compose.yml'), 'utf8').replace(/\r\n/g, '\n');
  const service = (name) => compose.split(/\n  (?=[a-z-]+:\n)/).find((b) => b.startsWith(`${name}:`)) ?? '';
  assert.match(service('redis-queue'), /--maxmemory-policy", "noeviction"/);
  assert.match(service('redis-queue'), /--appendonly", "yes"/);
  assert.match(service('redis-cache'), /--maxmemory-policy", "allkeys-lru"/);
  assert.doesNotMatch(service('redis-cache'), /noeviction/);
  assert.match(service('api'), /REDIS_URL: redis:\/\/redis-queue:6379/);
  assert.match(service('api'), /CACHE_REDIS_URL: redis:\/\/redis-cache:6379/);
  assert.match(service('worker'), /REDIS_URL: redis:\/\/redis-queue:6379/);
  assert.doesNotMatch(service('worker'), /redis-cache/);
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /docker compose up -d redis-queue redis-cache/);
});

test('--framework on the CLI', () => {
  const bin = fileURLToPath(new URL('../bin/index.js', import.meta.url));
  const cwd = tmp();
  const r = spawnSync(process.execPath, [bin, 'esvc', '--framework', 'express', '--no-install', '--no-git'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Created esvc \(express\)/);
  assert.match(r.stdout, /admin\/queues/);
  assert.match(readFileSync(join(cwd, 'esvc', 'src', 'http.ts'), 'utf8'), /@bull-board\/express/);
  const bad = spawnSync(process.execPath, [bin, 'ksvc', '--framework', 'koa', '--no-install', '--no-git'], { cwd, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Unknown framework: koa/);
});
