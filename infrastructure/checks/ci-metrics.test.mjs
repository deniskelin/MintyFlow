import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pullNumber, statistics, usage } from './ci-metrics.mjs';

const time = (seconds) => new Date(seconds * 1000).toISOString();
const run = (seconds) => ({
  created_at: time(0),
  updated_at: time(seconds),
  conclusion: 'success',
  run_attempt: 1,
});
test('Медиана и P95 учитывают только 20 последних успешных запусков без повторов', () => {
  const rows = Array.from({ length: 21 }, (_, i) => run(i + 1));
  assert.deepEqual(statistics([{ ...run(90), conclusion: 'cancelled' }, { ...run(99), run_attempt: 2 }, ...rows]), {
    n: 20,
    median: 10.5,
    p95: 19,
  });
  assert.equal(statistics([]), null);
  assert.deepEqual(statistics([run(7)]), { n: 1, median: 7, p95: 7 });
});
test('Параллельные задания, отмены и повторы расходуют время, пропуски не учитываются', () => {
  const job = { started_at: time(0), completed_at: time(31) };
  assert.equal(
    usage([
      job,
      { ...job, conclusion: 'cancelled' },
      { ...job, conclusion: 'skipped' },
      { ...job, completed_at: null },
    ]),
    62,
  );
});
test('Если связь с PR исчезла после слияния, номер остаётся в имени запуска', () => {
  assert.equal(pullNumber({ pull_requests: [{ number: 42 }] }), 42);
  assert.equal(pullNumber({ display_title: 'PR #42 · CI' }), 42);
  assert.ok(Number.isNaN(pullNumber({ display_title: 'CI' })));
});
