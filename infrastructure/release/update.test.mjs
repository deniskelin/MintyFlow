import assert from 'node:assert/strict';
import test from 'node:test';
import { update } from './update.mjs';

function fixture({ latest = 'v0.10.0', fail, mode = 'https' } = {}) {
  const calls = [];
  function run(binary, args) {
    const command = [binary, ...args].join(' ');
    calls.push(command);
    if (fail && command.includes(fail)) throw new Error(fail);
    if (binary === 'gh') return latest;
    if (command.includes('git describe')) return 'v0.9.9';
    if (command.includes('ps -q api')) return 'test-api';
    if (command.includes('docker inspect')) return 'compose.yaml,compose.' + mode + '.yaml';
    if (command.includes('backup before-update')) return 'before-update-2026-12-12-120000.age';
    return '';
  }
  return { calls, start: () => update(run) };
}

test('up-to-date installations and invalid releases leave the stack alone', () => {
  for (const latest of ['v0.9.9', 'v0.8.0']) {
    const { start, calls } = fixture({ latest });
    start();
    assert(!calls.some((command) => command.startsWith('docker ')));
  }
  assert.throws(fixture({ latest: 'v0.9.10-rc1' }).start);
});

test('backup failure resumes the unchanged version without a fetch, build or migration', () => {
  const { start, calls } = fixture({ fail: 'backup before-update' });
  assert.throws(start);
  assert.equal(calls.at(-1), 'docker start test-api');
  assert(!calls.some((command) => /git (fetch|switch)| up | run .*migrate/.test(command)));
});

test('migrations must succeed before the new application starts', () => {
  const { start, calls } = fixture({ fail: 'run --rm --no-deps migrate' });
  assert.throws(start);
  assert(!calls.some((command) => command.includes(' up ') || command.endsWith('start test-api')));
});

test('a failed build restores the original checkout and starts the old API', () => {
  const { start, calls } = fixture({ fail: 'compose.https.yaml build' });
  assert.throws(start);
  assert.equal(calls.at(-2), 'git switch --detach v0.9.9');
  assert.equal(calls.at(-1), 'docker start test-api');
});

test('failed health checks leave the API stopped after migrations', () => {
  const { start, calls } = fixture({ fail: 'up --detach --wait' });
  assert.throws(start);
  assert(calls.at(-1).endsWith('stop api'));
});

test('external mode publishes static assets only after the new API is ready', () => {
  const { start, calls } = fixture({ mode: 'external' });
  start();
  assert(calls.at(-2).endsWith('up --detach --wait --wait-timeout 120 api'));
  assert(calls.at(-1).endsWith('run --rm --no-deps web'));
});

test('new stable tag preserves HTTPS, runs migrations and waits for readiness', () => {
  const { start, calls } = fixture();
  start();
  let position = -1;
  for (const expected of [
    'backup before-update',
    'restore before-update-',
    'git fetch',
    'git switch --detach v0.10.0',
    'build',
    'run --rm --no-deps migrate',
    'up --detach --wait',
  ]) {
    const next = calls.findIndex((call, index) => index > position && call.includes(expected));
    assert(next > position, expected);
    position = next;
  }
  assert(calls[position].includes('compose.https.yaml'));
});

test('failed archive restore restarts only the old container', () => {
  const { start, calls } = fixture({ fail: 'restore before-update-' });
  assert.throws(start);
  assert.equal(calls.at(-1), 'docker start test-api');
  assert(!calls.some((command) => command.startsWith('git fetch')));
});

test('registry installations fetch the tagged images without a source build', () => {
  const { start, calls } = fixture({ mode: 'images' });
  start();
  assert(calls.some((command) => command.endsWith('compose.images.yaml pull api web migrate')));
  assert(!calls.some((command) => command.endsWith(' build')));
});
