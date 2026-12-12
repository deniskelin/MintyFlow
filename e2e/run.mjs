import { execFileSync } from 'node:child_process';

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
  compose('down');
  try {
    compose('up', '--build', '--detach', '--wait', '--wait-timeout', '120', 'web');
  } catch (error) {
    compose('down');
    throw error;
  }
  return async () => {
    compose('down');
  };
}
