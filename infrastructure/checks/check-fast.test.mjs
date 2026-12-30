import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { fastChecks } from './check-fast.mjs';

function run(t, failures = [], quiet = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'fast-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'infrastructure', 'checks');
  mkdirSync(dir, { recursive: true });
  for (const name of ['check-fast.mjs', 'pnpm.mjs']) copyFileSync(join(import.meta.dirname, name), join(dir, name));
  const win = process.platform === 'win32';
  const args = win ? '%*' : '$*';
  const script = [
    win ? '@echo off' : '#!/bin/sh',
    `echo verbose-output ${args}`,
    `echo diagnostic ${args} 1>&2`,
    ...failures.map((command) => (win ? `if "%*"=="${command}" exit /b 7` : `[ "$*" = "${command}" ] && exit 7`)),
    win ? 'exit /b 0' : 'exit 0',
    '',
  ];
  writeFileSync(join(cwd, win ? 'pnpm.cmd' : 'pnpm'), script.join(win ? '\r\n' : '\n'), { mode: 0o755 });
  const result = spawnSync(process.execPath, [join(dir, 'check-fast.mjs'), ...(quiet ? ['--quiet'] : [])], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PATH: cwd + delimiter + process.env.PATH },
  });
  return {
    ...result,
    log: () => {
      const logs = join(cwd, '.local', 'checks');
      const files = readdirSync(logs);
      assert.equal(files.length, 1);
      return readFileSync(join(logs, files[0]), 'utf8');
    },
  };
}
test('quiet mode keeps successful output only in the log', (t) => {
  const r = run(t);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /verbose-output/);
  assert.match(r.stdout, new RegExp(`${fastChecks.length}/${fastChecks.length} пройдено`));
  assert.equal(r.log().match(/verbose-output/g).length, fastChecks.length);
  assert.match(r.log(), /diagnostic/);
});
test('prepare Prisma before running API unit tests on a clean checkout', () => {
  const prepare = fastChecks.findIndex(([, args]) => args.includes('prepare:api'));
  const unit = fastChecks.findIndex(([, args]) => args.includes('@mintyflow/api') && args.includes('test:unit'));
  assert.ok(prepare >= 0 && unit > prepare);
});
test('quiet mode stops at the failed step and prints diagnostics', (t) => {
  const r = run(t, ['--filter @mintyflow/core build']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /diagnostic/);
  assert.match(r.stderr, /Сборка ядра.*7/);
  assert.equal(r.log().match(/verbose-output/g).length, 1);
});
const webBuild = '--filter @mintyflow/web build';
const afterWeb = [
  'run prepare:api',
  '--filter @mintyflow/api test:unit',
  'run test:scripts:fast',
  'lint',
  'typecheck',
];

function commands(output) {
  return Array.from(output.matchAll(/^verbose-output (.+)$/gm), (match) => match[1]);
}

test('web build failure keeps a single log and runs independent checks in order', (t) => {
  const r = run(t, [webBuild]);
  assert.equal(r.status, 1);
  assert.deepEqual(commands(r.log()).slice(-6), [webBuild, ...afterWeb]);
  assert.match(r.stderr, /diagnostic --filter @mintyflow\/web build/);
  assert.doesNotMatch(r.stderr, /diagnostic lint/);
  assert.match(r.stderr, /Сборка веб-клиента и бюджет.*7/);
  assert.doesNotMatch(r.stdout, /verbose-output|✓ Сборка веб|пройдено/);
});

test('multiple failures are reported even when the final step passes', (t) => {
  const r = run(t, [webBuild, 'lint'], false);
  assert.equal(r.status, 1);
  assert.deepEqual(commands(r.stdout).slice(-6), [webBuild, ...afterWeb]);
  assert.match(r.stderr, /Сборка веб-клиента и бюджет.*7/);
  assert.match(r.stderr, /Форматирование и ESLint.*7/);
  assert.doesNotMatch(r.stdout, /проверки пройдены/);
});

test('missing Prisma client skips API tests and still runs independent steps', (t) => {
  const r = run(t, ['run prepare:api']);
  assert.equal(r.status, 1);
  assert.deepEqual(commands(r.log()).slice(-5), [webBuild, 'run prepare:api', ...afterWeb.slice(2)]);
  assert.match(r.stderr, /Пропуск.*Тесты модулей API/);
});

test('contracts build failure stops dependent checks', (t) => {
  const r = run(t, ['--filter @mintyflow/contracts build']);
  assert.equal(r.status, 1);
  assert.deepEqual(commands(r.log()), [
    '--filter @mintyflow/core build',
    '--filter @mintyflow/core test',
    '--filter @mintyflow/contracts build',
  ]);
});
