import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BROWSER_SHARD_COUNT } from './browser-groups.mjs';
import { build } from './docker-build.mjs';

const root = resolve(import.meta.dirname, '../..');
export const PARALLEL_FLAG = '--parallel';
const BUILT_SERVICES = ['setup', 'api', 'web', 'migrate', 'browser'];
const TARGETED_ARG =
  /^(?:-g|--grep(?:-invert)?(?:=|$)|--project(?:=|$)|--shard(?:=|$)|--test-list(?:=|$)|--output(?:=|$)|--update-snapshots|--list$|--last-failed$|--only-changed$|-h$|--help$)/;

export function exitCodeForSignal(signal) {
  if (signal === 'SIGINT') return 130;
  if (signal === 'SIGTERM') return 143;
  if (signal === 'SIGHUP') return 129;
  return 1;
}

export function groupProjectName(project, index) {
  return project + '-g' + index;
}

// Полный прогон можно разложить на пять групп, как в CI. Фильтры, точечные
// файлы и обновление эталонов всегда идут в одном стенде.
export function shouldRunParallel(args, env = {}) {
  if (!args.includes(PARALLEL_FLAG) || env.E2E_GROUP) return false;
  const rest = args.filter((arg) => arg !== PARALLEL_FLAG);
  return rest.every((arg) => arg.startsWith('-') && !TARGETED_ARG.test(arg));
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
  const composeArgs = (projectName, ...composeCommand) => [
    'compose',
    '-p',
    projectName,
    ...files.flatMap((file) => ['-f', file]),
    ...composeCommand,
  ];
  const cleanupProjects = new Set([project]);
  function quietCompose(projectName, ...composeCommand) {
    try {
      return execFileSync('docker', composeArgs(projectName, ...composeCommand), {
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
  const activeChildren = new Set();
  let interrupted = false;

  function runChild(command, commandArgs, { childEnv = buildEnv, capture = false } = {}) {
    return new Promise((resolveStatus, rejectStatus) => {
      const child = spawnImpl(command, commandArgs, {
        env: childEnv,
        stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      });
      activeChildren.add(child);
      let stdout = '';
      let stderr = '';
      if (capture) {
        child.stdout?.setEncoding('utf8').on('data', (data) => (stdout += data));
        child.stderr?.setEncoding('utf8').on('data', (data) => (stderr += data));
      }
      child.once('error', (error) => {
        activeChildren.delete(child);
        rejectStatus(error);
      });
      child.once('close', (code, signal) => {
        activeChildren.delete(child);
        resolveStatus({ status: code ?? (signal ? 1 : 0), stdout, stderr });
      });
    });
  }

  function forwardPrefixed(stream, target, prefix) {
    if (!stream) return;
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(prefix + line + '\n');
    });
    stream.on('end', () => {
      if (buffer) target.write(prefix + buffer + '\n');
    });
  }

  return runWithSignalCleanup({
    processRef,
    cleanup: () => {
      for (const projectName of cleanupProjects) {
        try {
          quietCompose(projectName, 'down', '--volumes', '--rmi', 'local');
        } catch (error) {
          console.error(error.message);
        }
      }
    },
    onSignal: (signal) => {
      interrupted = true;
      for (const child of activeChildren) {
        if (!child.killed) child.kill(signal);
      }
    },
    run: async () => {
      if (await buildImpl(composeArgs(project), BUILT_SERVICES, buildEnv))
        throw new Error('Сборка E2E не удалась.');
      if (interrupted) return;
      const playwrightArgs = args.filter((arg) => arg !== PARALLEL_FLAG);
      if (!playwrightArgs.some((arg) => arg.startsWith('--reporter'))) playwrightArgs.unshift('--reporter=list');

      if (shouldRunParallel(args, env)) {
        const groups = Array.from({ length: BROWSER_SHARD_COUNT }, (_, offset) => {
          const index = offset + 1;
          const groupProject = groupProjectName(project, index);
          cleanupProjects.add(groupProject);
          return {
            index,
            project: groupProject,
            env: { ...buildEnv, E2E_GROUP: String(index) },
          };
        });
        for (const group of groups) {
          for (const service of BUILT_SERVICES) {
            execFileSync('docker', ['tag', `${project}-${service}`, `${group.project}-${service}`], {
              cwd: root,
              env: buildEnv,
              stdio: 'ignore',
            });
          }
        }
        const starts = await Promise.all(
          groups.map(async (group) => {
            try {
              const started = await runChild(
                'docker',
                composeArgs(group.project, 'up', '--detach', '--wait', '--wait-timeout', '120', 'web'),
                { childEnv: group.env, capture: true },
              );
              if (started.status !== 0) {
                process.stderr.write(
                  `[группа ${group.index}] стенд не запущен:\n${started.stderr || started.stdout}\n`,
                );
              }
              return started.status;
            } catch (error) {
              console.error(error.message);
              return 1;
            }
          }),
        );
        const statuses = await Promise.all(
          groups.map((group, offset) => {
            if (starts[offset] !== 0) return Promise.resolve(starts[offset] || 1);
            return new Promise((resolveStatus, rejectStatus) => {
              const child = spawnImpl(
                'docker',
                composeArgs(group.project, 'run', '--rm', '--no-deps', '-T', 'browser', ...playwrightArgs),
                { env: group.env, stdio: ['ignore', 'pipe', 'pipe'] },
              );
              activeChildren.add(child);
              forwardPrefixed(child.stdout, process.stdout, `[группа ${group.index}] `);
              forwardPrefixed(child.stderr, process.stderr, `[группа ${group.index}] `);
              child.once('error', (error) => {
                activeChildren.delete(child);
                rejectStatus(error);
              });
              child.once('close', (code, signal) => {
                activeChildren.delete(child);
                resolveStatus(code ?? (signal ? 1 : 0));
              });
            }).catch((error) => {
              console.error(error.message);
              return 1;
            });
          }),
        );
        const failed = statuses.find((status) => status !== 0);
        if (failed !== undefined) processRef.exitCode = failed;
        return;
      }

      quietCompose(project, 'up', '--detach', '--wait', '--wait-timeout', '120', 'web');
      if (interrupted) return;
      const result = await runChild(
        'docker',
        composeArgs(project, 'run', '--rm', '--no-deps', '-T', 'browser', ...playwrightArgs),
      );
      if (result.status !== 0) processRef.exitCode = result.status;
    },
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Использование: node infrastructure/checks/linux-e2e.mjs [--parallel] [аргументы Playwright]');
    console.log(
      '--parallel — полный набор в 5 параллельных группах; при фильтрах и обновлении эталонов игнорируется.',
    );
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
