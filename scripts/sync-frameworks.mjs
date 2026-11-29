// Regenerates frameworks/<name>/package.json and every pinned lockfile from template/package.json.
// Run after changing template dependencies: node scripts/sync-frameworks.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const frameworks = JSON.parse(readFileSync(join(root, 'frameworks', 'frameworks.json'), 'utf8'));
const base = JSON.parse(readFileSync(join(root, 'template', 'package.json'), 'utf8'));

export function packageFor(name) {
  const strip = (deps, key) =>
    Object.fromEntries(Object.entries(deps).filter(([d]) => !Object.values(frameworks).some((f) => d in f[key])));
  const sort = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  return {
    ...base,
    dependencies: sort({ ...strip(base.dependencies, 'dependencies'), ...frameworks[name].dependencies }),
    devDependencies: sort({ ...strip(base.devDependencies, 'devDependencies'), ...frameworks[name].devDependencies }),
  };
}

function lock(pkg, dest) {
  const dir = mkdtempSync(join(tmpdir(), 'cba-lock-'));
  try {
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    cpSync(join(dir, 'package-lock.json'), dest);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const name of Object.keys(frameworks)) {
    const pkg = packageFor(name);
    const dir = name === 'hono' ? join(root, 'template') : join(root, 'frameworks', name);
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    lock(pkg, join(dir, '_package-lock.json'));
    console.log(`synced ${name}`);
  }
}
