import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from './docker-build.mjs';

const root = resolve(import.meta.dirname, '../..');

export function exitCodeForSignal(signal) {
  if (signal === 'SIGINT') return 130;
  if (signal === 'SIGTERM') return 143;
  if (signal === 'SIGHUP') return 129;
  return 1;
}

export function runWithSignalCleanup({
  run,
  cleanup,
  onSignal = () => {},
  processRef = process,
  signals = ['SIGHUP', 'SIGINT', 'SIGTERM'],
}) {
  let interrupted = null;
  let cleaned = null;
  const clean = () => {
    cleaned ??= Promise.resolve()
      .then(cleanup)
      .catch((error) => {
        console.error(error.message);
      });
    return cleaned;
  };
  const handlers = new Map();
  for (const signal of signals) {
    const handler = () => {
      if (interrupted) return;
      interrupted = signal;
      onSignal(signal);
      void clean();
    };
    handlers.set(signal, handler);
    processRef.on(signal, handler);
  }
  return (async () => {
    try {
      return await run();
    } finally {
      for (const [signal, handler] of handlers) processRef.removeListener(signal, handler);
      await clean();
      if (interrupted) processRef.exitCode = exitCodeForSignal(interrupted);
    }
  })();
}

export async function runLinuxE2e({
  args = process.argv.slice(2),
  env = process.env,
  project = 'mintyflow-e2e-linux-' + randomUUID(),
  buildImpl = build,
  spawnImpl = spawn,
  processRef = process,
} = {}) {
  const { devDependencies } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const buildEnv = { ...env, PLAYWRIGHT_VERSION: devDependencies['@playwright/test'] };
  const files = [
    'compose.yaml',
    'infrastructure/compose/compose.test.yaml',
    'infrastructure/compose/compose.linux-e2e.yaml',
  ];
  if (env.MINTYFLOW_LAYER_CACHE === '1' && env.MINTYFLOW_BUILDX_BUILDER) {
    files.push('infrastructure/compose/compose.linux-e2e.cache.yaml');
  }
  const prefix = ['compose', '-p', project, ...files.flatMap((file) => ['-f', file])];
  function quietCompose(...composeArgs) {
    try {
      return execFileSync('docker', [...prefix, ...composeArgs], {
        encoding: 'utf8',
        env: buildEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 10 * 1024 * 1024,
      });
    } catch (error) {
      if (error.stdout) process.stderr.write(error.stdout);
      if (error.stderr) process.stderr.write(error.stderr);
      throw error;
    }
  }
  let activeChild = null;
  let interrupted = false;
  return runWithSignalCleanup({
    processRef,
    cleanup: () => {
      try {
        quietCompose('down', '--volumes', '--rmi', 'local');
      } catch (error) {
        console.error(error.message);
      }
    },
    onSignal: (signal) => {
      interrupted = true;
      if (activeChild && !activeChild.killed) activeChild.kill(signal);
    },
    run: async () => {
      if (await buildImpl(prefix, ['setup', 'api', 'web', 'migrate', 'browser'], buildEnv))
        throw new Error('Сборка E2E не удалась.');
      if (interrupted) return;
      quietCompose('up', '--detach', '--wait', '--wait-timeout', '120', 'web');
      if (interrupted) return;
      const browserArgs = [...args];
      if (!browserArgs.some((arg) => arg.startsWith('--reporter'))) browserArgs.unshift('--reporter=list');
      const status = await new Promise((resolveStatus, rejectStatus) => {
        const child = spawnImpl(
          'docker',
          [...prefix, 'run', '--rm', '--no-deps', '-T', 'browser', ...browserArgs],
          {
            env: buildEnv,
            stdio: 'inherit',
          },
        );
        activeChild = child;
        child.once('error', rejectStatus);
        child.once('close', (code, signal) => resolveStatus(code ?? (signal ? 1 : 0)));
      }).finally(() => {
        activeChild = null;
      });
      if (status !== 0) processRef.exitCode = status;
    },
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Использование: node infrastructure/checks/linux-e2e.mjs [аргументы Playwright]');
    console.log('Например: mise run e2e-linux -- e2e/ux-scale.spec.mjs -g "плотность" --reporter=line');
    return;
  }
  try {
    await runLinuxE2e({ args });
  } catch (error) {
    console.error(error.message);
    if (!process.exitCode) process.exitCode = error.status || 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
