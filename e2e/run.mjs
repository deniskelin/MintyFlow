import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { ADMIN_STATE, BASE_URL, E2E_EXTERNAL, E2E_PORT, E2E_PROJECT } from './config.mjs';

const stack = [
  'compose',
  '-p',
  E2E_PROJECT,
  '-f',
  'compose.yaml',
  '-f',
  'infrastructure/compose/compose.test.yaml',
  '-f',
  'infrastructure/compose/compose.e2e.yaml',
];
const env = { ...process.env, MINTYFLOW_E2E_PORT: E2E_PORT, MINTYFLOW_E2E_ORIGIN: BASE_URL };
const compose = (...args) => {
  try {
    return execFileSync('docker', [...stack, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    if (error.stdout) process.stderr.write(error.stdout);
    if (error.stderr) process.stderr.write(error.stderr);
    throw error;
  }
};
export default async function setup() {
  rmSync(ADMIN_STATE, { force: true });
  if (E2E_EXTERNAL) {
    return async () => {
      rmSync(ADMIN_STATE, { force: true });
    };
  }
  const { build } = await import('../infrastructure/checks/docker-build.mjs');
  compose('down');
  try {
    if (await build(stack, ['setup', 'api', 'web', 'migrate'], env)) throw new Error('Сборка E2E не удалась.');
    compose('up', '--no-build', '--detach', '--wait', '--wait-timeout', '120', 'web');
  } catch (error) {
    compose('down');
    throw error;
  }
  return async () => {
    compose('down');
    rmSync(ADMIN_STATE, { force: true });
  };
}
