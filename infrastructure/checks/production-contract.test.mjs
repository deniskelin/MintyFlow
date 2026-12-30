import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { operationsCompose, operationsEnvironment, operationsSteps } from './check-operations.mjs';

const root = resolve(import.meta.dirname, '../..');
const bash =
  process.platform === 'win32' && existsSync('C:\\Program Files\\Git\\bin\\bash.exe')
    ? 'C:\\Program Files\\Git\\bin\\bash.exe'
    : 'bash';

function resolveImages(env) {
  const result = spawnSync(
    bash,
    [
      '-euo',
      'pipefail',
      '-c',
      'source infrastructure/production/test-env.sh && printf "%s\\n" "$API_IMAGE" "$WEB_IMAGE" "$MIGRATE_IMAGE"',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        MINTYFLOW_TEST_PROJECT: '',
        API_IMAGE: '',
        WEB_IMAGE: '',
        MIGRATE_IMAGE: '',
        ...env,
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\r?\n/);
}

test('operations suite covers every production shell test', () => {
  const expected = readdirSync(join(root, 'infrastructure/production'))
    .filter((name) => name.endsWith('.test.sh') || name === 'test.sh' || name === 'test-bundle.sh')
    .map((name) => `infrastructure/production/${name}`)
    .sort();
  const actual = operationsSteps.map(([, script]) => script).sort();
  assert.deepEqual(actual, expected);
});

test('operations environment derives image names from the Compose project', () => {
  const env = operationsEnvironment('proj-1', {});
  assert.equal(env.MINTYFLOW_TEST_PROJECT, 'proj-1');
  assert.equal(env.API_IMAGE, 'proj-1-api');
  assert.equal(env.WEB_IMAGE, 'proj-1-web');
  assert.equal(env.MIGRATE_IMAGE, 'proj-1-migrate');
  assert.deepEqual(operationsCompose('proj-1'), [
    'compose',
    '-p',
    'proj-1',
    '-f',
    'compose.yaml',
    '-f',
    'infrastructure/compose/compose.test.yaml',
  ]);
  const explicit = operationsEnvironment('proj-2', { API_IMAGE: 'custom-api' });
  assert.equal(explicit.API_IMAGE, 'custom-api');
  assert.equal(explicit.WEB_IMAGE, 'proj-2-web');
});

test('production test images follow MINTYFLOW_TEST_PROJECT and keep overrides', () => {
  assert.deepEqual(resolveImages({ MINTYFLOW_TEST_PROJECT: 'proj-3' }), [
    'proj-3-api',
    'proj-3-web',
    'proj-3-migrate',
  ]);
  assert.deepEqual(resolveImages({ MINTYFLOW_TEST_PROJECT: '' }), [
    'mintyflow-test-api',
    'mintyflow-test-web',
    'mintyflow-test-migrate',
  ]);
  assert.deepEqual(resolveImages({ MINTYFLOW_TEST_PROJECT: 'proj-4', WEB_IMAGE: 'custom-web' }), [
    'proj-4-api',
    'custom-web',
    'proj-4-migrate',
  ]);
});
