import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { build } from './docker-build.mjs';

const project = 'mintyflow-e2e-linux-' + randomUUID();
const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const env = { ...process.env, PLAYWRIGHT_VERSION: devDependencies['@playwright/test'] };
const files = [
  'compose.yaml',
  'infrastructure/compose/compose.test.yaml',
  'infrastructure/compose/compose.linux-e2e.yaml',
];
const prefix = ['compose', '-p', project, ...files.flatMap((f) => ['-f', f])];
function compose(...args) {
  execFileSync('docker', [...prefix, ...args], {
    env,
    stdio: 'inherit',
  });
}

try {
  if (await build(prefix, ['api', 'web', 'migrate', 'browser'], env)) throw new Error('Сборка E2E не удалась.');
  compose('up', '--detach', '--wait', '--wait-timeout', '120', 'web');
  compose('run', '--rm', '--no-deps', '-T', 'browser', '--reporter=list', ...process.argv.slice(2));
} catch (error) {
  process.exitCode = error.status || 1;
  console.error(error.message);
} finally {
  compose('down', '--volumes', '--rmi', 'local');
}
