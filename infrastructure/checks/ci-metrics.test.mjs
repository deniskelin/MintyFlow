import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pullNumber, runMode, statistics, statisticsByMode, usage } from './ci-metrics.mjs';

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
test('Метрики считаются отдельно для режимов full, docs и release', () => {
  assert.equal(
    runMode([
      { name: 'docs_check', conclusion: 'success' },
      { name: 'release_check', conclusion: 'skipped' },
    ]),
    'docs',
  );
  assert.equal(
    runMode([
      { name: 'docs_check', conclusion: 'skipped' },
      { name: 'release_check', conclusion: 'success' },
    ]),
    'release',
  );
  assert.equal(
    runMode([
      { name: 'docs_check', conclusion: 'skipped' },
      { name: 'release_check', conclusion: 'skipped' },
      { name: 'backend', conclusion: 'success' },
    ]),
    'full',
  );
  const stats = statisticsByMode([
    { mode: 'docs', run: run(1) },
    { mode: 'docs', run: run(2) },
    { mode: 'full', run: run(10) },
    { mode: 'full', run: run(11) },
    { mode: 'full', run: run(12) },
  ]);
  assert.deepEqual(stats.docs, { n: 2, median: 1.5, p95: 2 });
  assert.deepEqual(stats.full, { n: 3, median: 11, p95: 12 });
  assert.equal(stats.release, null);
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
