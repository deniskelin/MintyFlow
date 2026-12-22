import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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

export function taskSteps(name, project) {
  if (name === 'lint')
    return [
      composeTaskArgs(project, 'build', 'checks'),
      composeTaskArgs(project, 'run', '--rm', '--no-deps', 'checks'),
    ];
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
  const project = testProjectName(root, process.env);
  const steps = taskSteps(name, project);
  console.log(`Проект Compose: ${project}`);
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
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(`Ошибка задачи Compose: ${error.message}`);
    process.exitCode = 1;
  }
}
