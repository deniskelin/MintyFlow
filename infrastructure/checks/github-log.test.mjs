import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { sanitizeLog, failedJobs, fetchFailureLogs, ghEnvironment, parseArgs, withRetry } from './github-log.mjs';

test('parses run id, output directory and tail options', () => {
  assert.deepEqual(parseArgs(['123']), { runId: '123', out: '.local/github-logs', tail: 80 });
  assert.deepEqual(parseArgs(['456', '--out', 'logs', '--tail', '0']), {
    runId: '456',
    out: 'logs',
    tail: 0,
  });
  assert.deepEqual(parseArgs(['--help']), { help: true });
  assert.throws(() => parseArgs(['0']), /положительный ID/);
  assert.throws(() => parseArgs(['12', '--tail', '-1']), /неотрицательным/);
  assert.throws(() => parseArgs(['12', '--unknown']), /Неизвестный аргумент/);
});

test('enables GODEBUG http2client=0 without dropping existing flags', () => {
  assert.equal(ghEnvironment({}).GODEBUG, 'http2client=0');
  assert.equal(ghEnvironment({ GODEBUG: 'http2client=0' }).GODEBUG, 'http2client=0');
  assert.equal(ghEnvironment({ GODEBUG: 'gctrace=1' }).GODEBUG, 'gctrace=1,http2client=0');
});

test('retries transient failures with linear backoff', () => {
  const sleeps = [];
  let attempts = 0;
  const result = withRetry(
    () => {
      attempts += 1;
      if (attempts < 3) throw new Error('TLS handshake timeout');
      return 'ok';
    },
    { attempts: 4, delayMs: 10, sleep: (ms) => sleeps.push(ms) },
  );
  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(sleeps, [10, 20]);
  assert.throws(
    () =>
      withRetry(
        () => {
          throw new Error('boom');
        },
        { attempts: 2, delayMs: 1, sleep: () => {} },
      ),
    /boom/,
  );
});

test('filters failed jobs and downloads logs with retries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mintyflow-github-log-'));
  try {
    assert.deepEqual(
      failedJobs([
        { id: 1, name: 'ok', conclusion: 'success' },
        { id: 2, name: 'checks', conclusion: 'failure' },
        { id: 3, name: 'skipped', conclusion: 'skipped' },
        { id: 4, name: 'timeout', conclusion: 'timed_out' },
      ]).map((job) => job.id),
      [2, 4],
    );
    let failures = 0;
    const calls = [];
    const gh = (args) => {
      calls.push(args);
      if (args[1].endsWith('/jobs')) {
        return JSON.stringify({
          jobs: [
            { id: 2, name: 'checks', conclusion: 'failure' },
            { id: 3, name: 'other', conclusion: 'success' },
          ],
        });
      }
      failures += 1;
      if (failures === 1) throw new Error('TLS handshake timeout');
      return '\u001b[31mline 1\u001b[0m\r\n\u001b]0;title\u0007line 2\n\u0000line 3\n';
    };
    const result = fetchFailureLogs('77', { out: directory, tail: 2, gh, sleep: () => {}, attempts: 2 });
    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].jobId, 2);
    assert.equal(result.files[0].job, 'checks');
    assert.deepEqual(result.files[0].tail, ['line 2', 'line 3']);
    assert.equal(readFileSync(join(directory, 'run-77-job-2.log'), 'utf8'), 'line 1\r\nline 2\nline 3\n');
    assert.equal(failures, 2);
    for (const args of calls.filter((item) => item[1].includes('/logs'))) {
      assert.ok(args.includes('--allow-escape-sequences'), 'gh api должен разрешить ANSI в логах API');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('strips terminal control sequences before saving and printing logs', () => {
  assert.equal(
    sanitizeLog('\u001b[1;32mok\u001b[0m\u001b[2K\n\u001b]8;;url\u0007link\u001b]8;;\u0007\u0007\r\n'),
    'ok\nlink\r\n',
  );
});
