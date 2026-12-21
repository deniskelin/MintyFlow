import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const project = 'mintyflow-e2e-linux-' + randomUUID();
const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const env = { ...process.env, PLAYWRIGHT_VERSION: devDependencies['@playwright/test'] };
const files = ['compose.yaml', 'compose.test.yaml', 'compose.linux-e2e.yaml'];
function compose(...args) {
  execFileSync('docker', ['compose', '-p', project, ...files.flatMap((f) => ['-f', f]), ...args], {
    env,
    stdio: 'inherit',
  });
}

try {
  const proxyArgs = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']
    .filter((key) => env[key])
    .flatMap((key) => ['--build-arg', key]);
  compose('build', ...proxyArgs, 'setup', 'api', 'web', 'migrate', 'browser');
  compose('up', '--detach', '--wait', '--wait-timeout', '120', 'web');
  compose('run', '--rm', '--no-deps', '-T', 'browser', '--reporter=list', ...process.argv.slice(2));
} catch (error) {
  process.exitCode = error.status || 1;
  console.error(error.message);
} finally {
  compose('down', '--volumes', '--rmi', 'local');
}
