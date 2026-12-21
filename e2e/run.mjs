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
  'compose.test.yaml',
  '-f',
  'compose.e2e.yaml',
];
const compose = (...args) =>
  execFileSync('docker', [...stack, ...args], {
    stdio: 'inherit',
    env: { ...process.env, MINTYFLOW_E2E_PORT: E2E_PORT, MINTYFLOW_E2E_ORIGIN: BASE_URL },
  });
export default async function setup() {
  rmSync(ADMIN_STATE, { force: true });
  if (E2E_EXTERNAL) {
    return async () => {
      rmSync(ADMIN_STATE, { force: true });
    };
  }
  compose('down');
  try {
    // Пересобираем все сервисы приложения, чтобы e2e не подхватил старые образы api/web/migrate.
    compose('build', 'setup', 'migrate', 'api', 'web');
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
