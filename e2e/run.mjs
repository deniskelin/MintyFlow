import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { ADMIN_STATE } from './config.mjs';

const stack = [
  'compose',
  '-p',
  'mintyflow-e2e',
  '-f',
  'compose.yaml',
  '-f',
  'compose.test.yaml',
  '-f',
  'compose.e2e.yaml',
];
const compose = (...args) => execFileSync('docker', [...stack, ...args], { stdio: 'inherit' });
export default async function setup() {
  rmSync(ADMIN_STATE, { force: true });
  compose('down');
  try {
    compose('up', '--build', '--detach', '--wait', '--wait-timeout', '120', 'web');
  } catch (error) {
    compose('down');
    throw error;
  }
  return async () => {
    compose('down');
    rmSync(ADMIN_STATE, { force: true });
  };
}
