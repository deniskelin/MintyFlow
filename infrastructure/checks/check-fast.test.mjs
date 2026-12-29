import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';

function run(t, fail = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'fast-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'infrastructure', 'checks');
  mkdirSync(dir, { recursive: true });
  for (const name of ['check-fast.mjs', 'pnpm.mjs']) copyFileSync(join(import.meta.dirname, name), join(dir, name));
  const win = process.platform === 'win32';
  writeFileSync(
    join(cwd, win ? 'pnpm.cmd' : 'pnpm'),
    (win ? '@echo off\r\n' : '#!/bin/sh\n') +
      'echo verbose-output\necho diagnostic 1>&2\nexit ' +
      (fail ? 7 : 0) +
      '\n',
    { mode: 0o755 },
  );
  const result = spawnSync(process.execPath, [join(dir, 'check-fast.mjs'), '--quiet'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PATH: cwd + delimiter + process.env.PATH },
  });
  return {
    ...result,
    log: () => {
      const logs = join(cwd, '.local', 'checks');
      return readFileSync(join(logs, readdirSync(logs)[0]), 'utf8');
    },
  };
}
test('quiet mode keeps successful output only in the log', (t) => {
  const r = run(t);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /verbose-output/);
  assert.match(r.stdout, /10\/10/);
  assert.equal(r.log().match(/verbose-output/g).length, 10);
  assert.match(r.log(), /diagnostic/);
});
test('quiet mode stops at the failed step and prints diagnostics', (t) => {
  const r = run(t, true);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /diagnostic/);
  assert.match(r.stderr, /Сборка ядра.*7/);
  assert.equal(r.log().match(/verbose-output/g).length, 1);
});
