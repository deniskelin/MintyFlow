import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from './docker-build.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PROJECT_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export function testProjectName(repoRoot = root, env = process.env) {
  const configured = String(env.MINTYFLOW_TEST_PROJECT ?? '').trim();
  if (configured) {
    if (!PROJECT_PATTERN.test(configured)) {
      throw new Error('MINTYFLOW_TEST_PROJECT должен состоять из латинских букв, цифр, дефисов и подчёркиваний.');
    }
    return configured;
  }
  const digest = createHash('sha256').update(resolve(repoRoot)).digest('hex').slice(0, 8);
  return `mintyflow-test-${digest}`;
}

export function composeTaskArgs(project, ...args) {
  return [
    'compose',
    '-p',
    project,
    '-f',
    'compose.yaml',
    '-f',
    'infrastructure/compose/compose.test.yaml',
    ...args,
  ];
}

export function taskSteps(name, project, extraArgs = []) {
  if (name === 'lint')
    return [
      composeTaskArgs(project, 'build', 'checks'),
      composeTaskArgs(project, 'run', '--rm', '--no-deps', 'checks'),
    ];
  if (name === 'api') {
    const compose = (...args) => composeTaskArgs(project, ...args);
    const noBuild = extraArgs.includes('--no-build');
    const vitestArgs = extraArgs.filter((arg) => arg !== '--no-build');
    const command = vitestArgs.length
      ? ['pnpm', '--filter', '@mintyflow/api', 'exec', 'vitest', 'run', ...vitestArgs]
      : ['pnpm', '--filter', '@mintyflow/api', 'test:integration'];
    return [
      compose('down'),
      ...(noBuild ? [] : [compose('build', 'setup', 'api', 'web', 'test', 'migrate')]),
      compose('run', '--rm', 'test', ...command),
      compose('down'),
    ];
  }
  if (name === 'test') {
    const compose = (...args) => composeTaskArgs(project, ...args);
    return [
      compose('down'),
      compose('build'),
      compose('run', '--rm', '--no-deps', 'checks', 'pnpm', '--filter', '@mintyflow/core', 'test'),
      compose('run', '--rm', '--no-deps', 'checks', 'pnpm', '--filter', '@mintyflow/contracts', 'test'),
      compose('run', '--rm', '--no-deps', 'checks', 'pnpm', '--filter', '@mintyflow/web', 'test'),
      compose('run', '--rm', 'test'),
      compose(
        'run',
        '--rm',
        '--no-deps',
        'migrate',
        'node',
        'node_modules/prisma/build/index.js',
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ),
      compose('down'),
    ];
  }
  throw new Error(`Неизвестная задача Compose: ${name}`);
}

async function main() {
  const name = process.argv[2];
  const extraArgs = process.argv
    .slice(3)
    .filter((arg, index) => !(index === 0 && arg === '--'))
    .filter(Boolean);
  const project = testProjectName(root, process.env);
  const steps = taskSteps(name, project, extraArgs);
  mkdirSync(resolve(root, '.local'), { recursive: true });
  writeFileSync(resolve(root, '.local', 'test-compose-project.txt'), project + '\n');
  console.log(`Проект Compose: ${project}`);
  let completed = false;
  try {
    for (const args of steps) {
      const prefix = composeTaskArgs(project);
      if (args[prefix.length] === 'build') {
        const status = await build(prefix, args.slice(prefix.length + 1));
        if (status !== 0) {
          process.exitCode = status;
          return;
        }
        continue;
      }
      const result = spawnSync('docker', args, { cwd: root, stdio: 'inherit', env: process.env });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        console.error(`Команда docker ${args.join(' ')} завершилась с кодом ${result.status}.`);
        process.exitCode = result.status ?? 1;
        return;
      }
    }
    completed = true;
  } finally {
    if (!completed && (name === 'test' || name === 'api')) {
      console.error('Остановка контейнеров после ошибки...');
      spawnSync('docker', composeTaskArgs(project, 'down'), { cwd: root, stdio: 'inherit', env: process.env });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(`Ошибка задачи Compose: ${error.message}`);
    process.exitCode = 1;
  }
}
