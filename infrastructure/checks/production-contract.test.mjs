import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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

test('production install retries only transient SSH connection failures', () => {
  const workflow = readFileSync(join(root, '.github/workflows/production.yml'), 'utf8');
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => line === '          retry_ssh_preflight() {');
  assert.notEqual(start, -1, 'В production.yml нет функции retry_ssh_preflight');
  const end = lines.findIndex((line, index) => index > start && line === '          }');
  assert.notEqual(end, -1, 'Функция retry_ssh_preflight не закрыта');
  const retry = lines
    .slice(start, end + 1)
    .map((line) => line.slice(10))
    .join('\n');

  const local = join(root, '.local');
  mkdirSync(local, { recursive: true });
  const dir = mkdtempSync(join(local, 'ssh-retry-'));
  try {
    const relativeDir = relative(root, dir).replaceAll('\\', '/');
    writeFileSync(
      join(dir, 'fake.sh'),
      [
        '#!/bin/bash',
        'set -eu',
        'mode="$1"',
        'state="$0.$mode.attempts"',
        'echo attempt >> "$state"',
        'attempt=$(wc -l < "$state")',
        'line=$(cat)',
        'if [[ $mode == transient && $attempt -lt 3 ]]; then',
        "  echo 'ssh: connect to host example.test port 8341: Connection timed out' >&2",
        '  exit 255',
        'fi',
        'if [[ $mode == always-transient ]]; then',
        "  echo 'ssh: connect to host example.test port 8341: Connection timed out' >&2",
        '  exit 255',
        'fi',
        'if [[ $mode == auth ]]; then',
        "  echo 'Permission denied (publickey).' >&2",
        '  exit 255',
        'fi',
        'printf \'ok:%s\\n\' "$line"',
        '',
      ].join('\n'),
    );
    writeFileSync(join(dir, 'retry.sh'), retry + '\n');
    const run = (mode) => {
      const harness = [
        'set -euo pipefail',
        'sleep() { :; }',
        `remote=(bash "${relativeDir}/fake.sh" "${mode}")`,
        `dir="${relativeDir}"`,
        'source "$dir/retry.sh"',
        "out=$(printf 'preflight\\n' | retry_ssh_preflight | tail -1)",
        'printf \'%s\' "$out"',
      ].join('\n');
      return spawnSync(bash, ['-euo', 'pipefail', '-c', harness], {
        cwd: root,
        encoding: 'utf8',
      });
    };
    const attempts = (mode) =>
      readFileSync(join(dir, `fake.sh.${mode}.attempts`), 'utf8')
        .trim()
        .split(/\r?\n/).length;

    const transient = run('transient');
    assert.equal(transient.status, 0, transient.stderr);
    assert.equal(transient.stdout, 'ok:preflight');
    assert.equal(attempts('transient'), 3);

    const exhausted = run('always-transient');
    assert.equal(exhausted.status, 255);
    assert.equal(attempts('always-transient'), 3);
    assert.match(exhausted.stderr, /повтор 2\/3/);
    assert.match(exhausted.stderr, /повтор 3\/3/);

    const auth = run('auth');
    assert.equal(auth.status, 255);
    assert.equal(attempts('auth'), 1);
    assert.match(auth.stderr, /Permission denied/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
