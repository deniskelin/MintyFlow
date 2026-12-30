import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { build } from './docker-build.mjs';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Использование: node infrastructure/checks/linux-e2e.mjs [аргументы Playwright]');
  console.log('Например: mise run e2e-linux -- e2e/ux-scale.spec.mjs -g "плотность" --reporter=line');
  process.exit(0);
}

const project = 'mintyflow-e2e-linux-' + randomUUID();
const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const env = { ...process.env, PLAYWRIGHT_VERSION: devDependencies['@playwright/test'] };
const files = [
  'compose.yaml',
  'infrastructure/compose/compose.test.yaml',
  'infrastructure/compose/compose.linux-e2e.yaml',
];
if (process.env.MINTYFLOW_LAYER_CACHE === '1' && process.env.MINTYFLOW_BUILDX_BUILDER) {
  files.push('infrastructure/compose/compose.linux-e2e.cache.yaml');
}
const prefix = ['compose', '-p', project, ...files.flatMap((f) => ['-f', f])];
function compose(...args) {
  execFileSync('docker', [...prefix, ...args], { env, stdio: 'inherit' });
}
function quietCompose(...args) {
  try {
    return execFileSync('docker', [...prefix, ...args], {
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    if (error.stdout) process.stderr.write(error.stdout);
    if (error.stderr) process.stderr.write(error.stderr);
    throw error;
  }
}

try {
  if (await build(prefix, ['setup', 'api', 'web', 'migrate', 'browser'], env))
    throw new Error('Сборка E2E не удалась.');
  quietCompose('up', '--detach', '--wait', '--wait-timeout', '120', 'web');
  if (!args.some((arg) => arg.startsWith('--reporter'))) args.unshift('--reporter=list');
  compose('run', '--rm', '--no-deps', '-T', 'browser', ...args);
} catch (error) {
  process.exitCode = error.status || 1;
  console.error(error.message);
} finally {
  quietCompose('down', '--volumes', '--rmi', 'local');
}
