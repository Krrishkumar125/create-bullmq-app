#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, realpathSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = join(ROOT, 'template');
const FRAMEWORK_DIR = join(ROOT, 'frameworks');
/** HTTP frameworks a project can use. The template ships Hono; the others overlay src/http.ts and the package files. */
export const FRAMEWORKS = Object.keys(JSON.parse(readFileSync(join(FRAMEWORK_DIR, 'frameworks.json'), 'utf8')));
const HELP = `Usage: npm create bullmq-app@latest [dir] [options]

Run without a directory in a terminal to answer a few questions instead.

Options:
  -y, --yes        accept defaults, never prompt (for CI and scripts)
  --framework <name>  HTTP framework: hono | express | fastify (default: hono)
  --no-docker      skip Dockerfile and docker-compose.yml
  --no-ci          skip the GitHub Actions workflow
  --no-install     do not install dependencies
  --no-git         do not run git init
  --pm <name>      package manager: npm | pnpm | yarn | bun (default: detected)
  -h, --help       show this help
`;

export function validName(name) {
  return /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name) && name.length <= 214;
}

export function detectPm(ua = process.env.npm_config_user_agent ?? '') {
  if (ua.startsWith('pnpm')) return 'pnpm';
  if (ua.startsWith('yarn')) return 'yarn';
  if (ua.startsWith('bun')) return 'bun';
  return 'npm';
}

/** Copy the template into `target` and apply options. Pure filesystem; no installs. */
export const PMS = ['npm', 'pnpm', 'yarn', 'bun'];

/** How to run a package.json script with each package manager. */
export const runCmd = (pm) => (pm === 'npm' ? 'npm run' : `${pm} run`);

const CI_SETUP = {
  npm: { setup: '', install: 'npm ci' },
  pnpm: { setup: '      - uses: pnpm/action-setup@v4\n        with: { version: 9 }\n', install: 'pnpm install --frozen-lockfile' },
  yarn: { setup: '      - run: corepack enable\n', install: 'yarn install --immutable' },
  bun: { setup: '      - uses: oven-sh/setup-bun@v2\n', install: 'bun install --frozen-lockfile' },
};

const COMPOSE_UP = 'docker compose up -d redis-queue redis-cache';
const NO_DOCKER_REDIS = 'docker run -d -p 6379:6379 redis:7-alpine redis-server --maxmemory-policy noeviction';

export function scaffold(target, opts = {}) {
  const { docker = true, ci = true, pm = 'npm', framework = 'hono' } = opts;
  if (!PMS.includes(pm)) throw new Error(`Unknown package manager: ${pm}`);
  if (!FRAMEWORKS.includes(framework)) throw new Error(`Unknown framework: ${framework} (use ${FRAMEWORKS.join(', ')})`);
  const name = basename(resolve(target)).toLowerCase();
  if (!validName(name)) throw new Error(`"${name}" is not a valid npm package name`);
  if (existsSync(target) && readdirSync(target).length > 0) throw new Error(`Directory ${target} is not empty`);

  cpSync(TEMPLATE, target, {
    recursive: true,
    // Test against the path inside the template: the template itself lives under node_modules when installed.
    filter: (src) => !/(^|[\\/])(node_modules|dist|coverage)([\\/]|$)/.test(relative(TEMPLATE, src)),
  });
  if (framework !== 'hono') cpSync(join(FRAMEWORK_DIR, framework), target, { recursive: true, force: true });
  renameSync(join(target, '_gitignore'), join(target, '.gitignore'));
  // Pinned lockfile: reproducible installs and avoids an npm 10 peer-resolution crash.
  renameSync(join(target, '_package-lock.json'), join(target, 'package-lock.json'));
  if (ci) renameSync(join(target, '_github'), join(target, '.github'));
  else rmSync(join(target, '_github'), { recursive: true });
  if (!docker) for (const f of ['Dockerfile', 'docker-compose.yml', '.dockerignore']) rmSync(join(target, f));

  for (const f of ['package.json', 'package-lock.json', 'README.md']) {
    const p = join(target, f);
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll('__APP_NAME__', name));
  }
  if (pm !== 'npm') {
    // The pinned npm lockfile would sit next to pnpm-lock.yaml / yarn.lock / bun.lock and drift.
    rmSync(join(target, 'package-lock.json'));
    const run = runCmd(pm);
    const readme = join(target, 'README.md');
    writeFileSync(
      readme,
      readFileSync(readme, 'utf8')
        .replaceAll('npm run new:queue -- ', `${run} new:queue `)
        .replaceAll('npm run ', `${run} `)
        .replaceAll('npm install', `${pm} install`)
        .replaceAll('npm ci', `${pm} install`),
    );
    if (ci) {
      const wf = join(target, '.github', 'workflows', 'ci.yml');
      const { setup, install } = CI_SETUP[pm];
      writeFileSync(
        wf,
        readFileSync(wf, 'utf8')
          .replace('      - uses: actions/setup-node@v4', `${setup}      - uses: actions/setup-node@v4`)
          .replace('npm ci', install)
          .replaceAll('npm run ', `${run} `)
          .replace('npm test', `${run} test`),
      );
    }
  }
  if (!docker) {
    // Without compose there is no cache Redis, so the cache stays off until the user points CACHE_REDIS_URL at one.
    const p = join(target, 'README.md');
    writeFileSync(p, readFileSync(p, 'utf8').replace(COMPOSE_UP, NO_DOCKER_REDIS));
    const env = join(target, '.env.example');
    writeFileSync(env, readFileSync(env, 'utf8').replace(/^CACHE_REDIS_URL=/m, '# CACHE_REDIS_URL='));
  }
  return { name, framework };
}

/** Ask the setup questions on a TTY. `ask` is injectable for tests. */
export async function prompt(ask, defaults = {}) {
  const yes = async (q, def) => {
    const a = (await ask(`${q} (${def ? 'Y/n' : 'y/N'}) `)).trim().toLowerCase();
    return a ? a.startsWith('y') : def;
  };
  let dir = defaults.dir;
  while (!dir) {
    dir = (await ask('Project name: (my-bullmq-app) ')).trim() || 'my-bullmq-app';
    if (!validName(basename(dir).toLowerCase())) {
      console.log('  Use lowercase letters, digits, - . _ ~');
      dir = undefined;
    }
  }
  let framework = defaults.framework;
  while (!framework) {
    const a = (await ask(`HTTP framework? (${FRAMEWORKS.join('/')}) (hono) `)).trim().toLowerCase() || 'hono';
    if (FRAMEWORKS.includes(a)) framework = a;
    else console.log(`  Choose one of: ${FRAMEWORKS.join(', ')}`);
  }
  return {
    dir,
    framework,
    docker: await yes('Add Dockerfile + docker-compose?', defaults.docker ?? true),
    ci: await yes('Add GitHub Actions CI?', defaults.ci ?? true),
    install: await yes('Install dependencies now?', defaults.install ?? true),
    git: await yes('Initialise a git repo?', defaults.git ?? true),
  };
}

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  return r.status === 0;
}

async function main(argv) {
  // Node 20's parseArgs has no allowNegative, so map --no-<flag> ourselves.
  const toggles = ['docker', 'ci', 'install', 'git'];
  const off = new Set(argv.filter((a) => toggles.some((t) => a === `--no-${t}`)).map((a) => a.slice(5)));
  const { values, positionals } = parseArgs({
    args: argv.filter((a) => !toggles.some((t) => a === `--no-${t}`)),
    allowPositionals: true,
    options: {
      pm: { type: 'string' },
      framework: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      yes: { type: 'boolean', short: 'y' },
    },
  });
  for (const t of toggles) values[t] = !off.has(t);
  if (values.help) return void process.stdout.write(HELP);
  let dir = positionals[0];
  if (!dir && !values.yes && process.stdin.isTTY && process.stdout.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answers = await prompt((q) => rl.question(q), {
        ...(off.size ? Object.fromEntries([...off].map((k) => [k, false])) : {}),
        ...(values.framework ? { framework: values.framework } : {}),
      });
      dir = answers.dir;
      Object.assign(values, { framework: answers.framework, docker: answers.docker, ci: answers.ci, install: answers.install, git: answers.git });
    } finally {
      rl.close();
    }
  }
  if (!dir && values.yes) dir = 'my-bullmq-app';
  if (!dir) {
    process.stderr.write(HELP);
    process.exitCode = 1;
    return;
  }
  const pm = values.pm ?? detectPm();
  if (!PMS.includes(pm)) throw new Error(`Unknown package manager: ${pm}`);

  const target = resolve(dir);
  const { name, framework } = scaffold(target, { ...values, pm });
  console.log(`\n✔ Created ${name} (${framework}) in ${target}`);

  if (values.git) run('git', ['init', '-q'], target);
  if (values.install) {
    console.log(`\nInstalling dependencies with ${pm}...`);
    if (!run(pm, ['install'], target)) console.warn(`\n⚠ Install failed. Run "${pm} install" yourself.`);
  }
  const r = runCmd(pm);
  console.log(`\nNext steps:
  cd ${dir}
  cp .env.example .env\n  ${values.docker ? COMPOSE_UP : NO_DOCKER_REDIS}${values.install ? '' : `\n  ${pm} install`}
  ${r} dev:api      # in one terminal
  ${r} dev:worker   # in another

Add a queue:   ${r} new:queue ${pm === 'npm' ? '-- ' : ''}<name>
Dashboard:     http://localhost:3000/admin/queues (Bull Board)
Metrics:       GET /metrics (Prometheus)   Failed jobs: GET /queues/<name>/failed
`);
}

// npm/npx run bins through a symlink in node_modules/.bin, so compare real paths.
const isMain = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`✖ ${err.message}`);
    process.exitCode = 1;
  });
}
