import { createServer } from 'node:net';
import { describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { findFreePort, generateProjectName, resolveE2eEnv, runE2e, slugify } from './e2e-run.mjs';

describe('e2e-run', () => {
  test('генерирует уникальное безопасное имя Compose-проекта', () => {
    let sequence = 0;
    const random = () => `ab${++sequence}`.padEnd(6, '0');
    const first = generateProjectName({ root: 'C:/worktrees/MintyFlow/demo', branch: 'opencode/demo', random });
    const second = generateProjectName({ root: 'C:/worktrees/MintyFlow/demo', branch: 'opencode/demo', random });
    assert.match(first, /^mintyflow-e2e-opencode-demo-[a-z0-9]+$/);
    assert.match(first, /^[a-z0-9][a-z0-9_-]*$/);
    assert.ok(first.length <= 63);
    assert.notEqual(first, second);
    assert.equal(slugify('Feature/Foo  Bar!!'), 'feature-foo-bar');
    assert.equal(slugify('Кириллица'), '');
    const fallback = generateProjectName({ root: '/tmp/My Worktree', branch: 'HEAD', random: () => 'fff111' });
    assert.equal(fallback, 'mintyflow-e2e-my-worktree-fff111');
  });

  test('сохраняет явные MINTYFLOW_E2E_PROJECT и MINTYFLOW_E2E_PORT', async () => {
    const env = {
      MINTYFLOW_E2E_PROJECT: 'custom-project',
      MINTYFLOW_E2E_PORT: '15173',
      PATH: '/usr/bin',
    };
    let portLookups = 0;
    const resolved = await resolveE2eEnv({
      env,
      branch: 'opencode/demo',
      findFreePort: async () => {
        portLookups += 1;
        return 39999;
      },
      random: () => 'abc123',
    });
    assert.equal(resolved.project, 'custom-project');
    assert.equal(resolved.port, '15173');
    assert.equal(portLookups, 0);
    assert.equal(resolved.env.MINTYFLOW_E2E_PROJECT, 'custom-project');
    assert.equal(resolved.env.MINTYFLOW_E2E_PORT, '15173');
    assert.equal(resolved.env.PATH, '/usr/bin');
    assert.equal('MINTYFLOW_E2E_ORIGIN' in resolved.env, false);
  });

  test('подставляет сгенерированные значения и выбирает свободный порт', async () => {
    const resolved = await resolveE2eEnv({
      env: { MINTYFLOW_E2E_ORIGIN: 'http://localhost:9999' },
      branch: 'opencode/demo',
      findFreePort: async () => 23456,
      random: () => 'abc123',
    });
    assert.equal(resolved.project, 'mintyflow-e2e-opencode-demo-abc123');
    assert.equal(resolved.port, '23456');
    assert.equal(resolved.env.MINTYFLOW_E2E_PROJECT, 'mintyflow-e2e-opencode-demo-abc123');
    assert.equal(resolved.env.MINTYFLOW_E2E_PORT, '23456');
    assert.equal(resolved.env.MINTYFLOW_E2E_ORIGIN, 'http://localhost:9999');
  });

  test('уважает частичный override и генерирует только недостающее значение', async () => {
    const fromProject = await resolveE2eEnv({
      env: { MINTYFLOW_E2E_PROJECT: 'only-project' },
      branch: 'opencode/demo',
      findFreePort: async () => 24567,
      random: () => 'aaa111',
    });
    assert.equal(fromProject.project, 'only-project');
    assert.equal(fromProject.port, '24567');

    const fromPort = await resolveE2eEnv({
      env: { MINTYFLOW_E2E_PORT: '27173' },
      branch: 'opencode/demo',
      findFreePort: async () => 29999,
      random: () => 'bbb222',
    });
    assert.equal(fromPort.project, 'mintyflow-e2e-opencode-demo-bbb222');
    assert.equal(fromPort.port, '27173');
  });

  test('передаёт аргументы Playwright без искажений и пробрасывает exit code', async () => {
    const calls = [];
    let exitCode = 0;
    const spawn = (args, options) => {
      calls.push({ args, options });
      return { status: exitCode };
    };
    const logs = [];
    const args = ['e2e/ux-scale.spec.mjs', '-g', 'увеличение текста', '--reporter=line'];
    const ok = await runE2e({
      args,
      env: { MINTYFLOW_E2E_PROJECT: 'custom', MINTYFLOW_E2E_PORT: '15173' },
      repoRoot: 'C:/worktrees/MintyFlow/demo',
      spawn,
      findFreePort: async () => 1,
      log: (line) => logs.push(line),
    });
    assert.equal(ok.exitCode, 0);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args, ['exec', 'playwright', 'test', ...args]);
    assert.equal(calls[0].options.cwd, 'C:/worktrees/MintyFlow/demo');
    assert.equal(calls[0].options.stdio, 'inherit');
    assert.equal(calls[0].options.env.MINTYFLOW_E2E_PROJECT, 'custom');
    assert.equal(calls[0].options.env.MINTYFLOW_E2E_PORT, '15173');
    assert.equal('MINTYFLOW_E2E_ORIGIN' in calls[0].options.env, false);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /custom/);
    assert.match(logs[0], /15173/);

    exitCode = 3;
    const failed = await runE2e({
      args: ['--list'],
      env: {},
      repoRoot: 'C:/worktrees/MintyFlow/demo',
      spawn,
      findFreePort: async () => 25080,
      random: () => 'abc123',
      log: () => {},
    });
    assert.equal(failed.exitCode, 3);
    assert.equal(calls[1].options.env.MINTYFLOW_E2E_PORT, '25080');
    assert.equal(calls[1].args.includes('--list'), true);

    const errored = await runE2e({
      args: [],
      env: { MINTYFLOW_E2E_PROJECT: 'custom', MINTYFLOW_E2E_PORT: '15173' },
      repoRoot: 'C:/worktrees/MintyFlow/demo',
      spawn: () => ({ error: new Error('spawn pnpm ENOENT'), status: null }),
      log: (line) => logs.push(line),
    });
    assert.equal(errored.exitCode, 1);
    assert.match(logs.at(-1), /spawn pnpm ENOENT/);
  });

  test('findFreePort возвращает свободный локальный порт', async () => {
    const port = await findFreePort();
    assert.equal(Number.isInteger(port), true);
    assert.ok(port > 0 && port < 65536);
    const server = createServer();
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, '127.0.0.1', resolveListen);
    });
    await new Promise((resolveClose) => server.close(resolveClose));
  });
});
