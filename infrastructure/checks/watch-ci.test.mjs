import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseWatchArgs, runWatch } from './watch-ci.mjs';

const script = resolve(dirname(fileURLToPath(import.meta.url)), 'watch-ci.mjs');
const directories = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function tempLog() {
  const directory = mkdtempSync(join(tmpdir(), 'mintyflow-watch-ci-'));
  directories.push(directory);
  return join(directory, '.local', 'ci-watch.log');
}

function fakeClock() {
  let time = 0;
  const sleeps = [];
  return {
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
    sleeps,
  };
}

function createPrinter() {
  const lines = [];
  return { lines, print: (line) => lines.push(line) };
}

describe('watch-ci', () => {
  test('успешный run пишет детали в лог и только сводку в stdout', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    const calls = [];
    const responses = [
      {
        status: 'in_progress',
        conclusion: null,
        name: 'Проверки MintyFlow',
        headSha: 'abc1234567890',
        jobs: [
          {
            name: 'checks',
            status: 'in_progress',
            conclusion: null,
            steps: [
              { name: 'Set up', status: 'completed', conclusion: 'success' },
              { name: 'Lint', status: 'in_progress', conclusion: null },
            ],
          },
        ],
      },
      {
        status: 'completed',
        conclusion: 'success',
        name: 'Проверки MintyFlow',
        headSha: 'abc1234567890',
        jobs: [
          {
            name: 'checks',
            status: 'completed',
            conclusion: 'success',
            steps: [
              { name: 'Set up', status: 'completed', conclusion: 'success' },
              { name: 'Lint', status: 'completed', conclusion: 'success' },
            ],
          },
          { name: 'publish', status: 'completed', conclusion: 'skipped', steps: [] },
        ],
      },
    ];
    const gh = async (args) => {
      calls.push(args);
      return responses[Math.min(calls.length - 1, responses.length - 1)];
    };
    const result = await runWatch({
      target: 'run',
      id: '42',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });

    assert.equal(result.exitCode, 0);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], ['run', 'view', '42', '--json', 'status,conclusion,name,jobs,headSha']);
    assert.deepEqual(clock.sleeps, [30_000]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /run 42/);
    assert.match(lines[0], /Проверки MintyFlow/);
    assert.match(lines[0], /headSha=abc1234567890/);
    assert.match(lines[0], /status=COMPLETED/);
    assert.match(lines[0], /conclusion=SUCCESS/);
    assert.match(lines[0], /checks:COMPLETED\/SUCCESS/);
    assert.equal(lines[0].includes('Set up'), false);
    assert.equal(lines[0].includes('Lint'), false);
    assert.equal(lines[0].includes('старт:'), false);

    const log = readFileSync(logPath, 'utf8');
    assert.match(log, /старт: режим=run id=42/);
    assert.match(log, /состояние run:/);
    assert.match(log, /job checks: IN_PROGRESS/);
    assert.match(log, /шаг checks\/Set up: COMPLETED\/SUCCESS/);
    assert.match(log, /~ шаг checks\/Lint: IN_PROGRESS -> COMPLETED\/SUCCESS/);
    assert.match(log, /\+ job publish: COMPLETED\/SKIPPED/);
    assert.match(log, /финал: run 42/);
  });

  test('failed run завершается кодом 1 и перечисляет упавшие job', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    const data = {
      status: 'completed',
      conclusion: 'failure',
      name: 'Проверки MintyFlow',
      headSha: 'badc0de',
      jobs: [
        { name: 'checks', status: 'completed', conclusion: 'failure', steps: [] },
        { name: 'test', status: 'completed', conclusion: 'success', steps: [] },
      ],
    };
    const result = await runWatch({
      target: 'run',
      id: 9,
      logPath,
      gh: async () => data,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /conclusion=FAILURE/);
    assert.match(lines[0], /checks:COMPLETED\/FAILURE/);
    assert.match(lines[0], /failed: checks:FAILURE/);
    assert.match(readFileSync(logPath, 'utf8'), /финал: run 9:.*failed: checks:FAILURE/);
  });

  test('успешный PR с mixed SKIPPED и SUCCESS завершается кодом 0', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    const calls = [];
    const responses = [
      {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'CLEAN',
        statusCheckRollup: [{ __typename: 'CheckRun', name: 'tests', status: 'IN_PROGRESS', conclusion: '' }],
      },
      {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'CLEAN',
        statusCheckRollup: [
          { __typename: 'CheckRun', name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' },
          { __typename: 'CheckRun', name: 'tests', status: 'COMPLETED', conclusion: 'SUCCESS' },
          { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SKIPPED' },
        ],
      },
    ];
    const gh = async (args) => {
      calls.push(args);
      return responses[Math.min(calls.length - 1, responses.length - 1)];
    };
    const result = await runWatch({
      target: 'pr',
      id: '77',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(calls[0], [
      'pr',
      'view',
      '77',
      '--json',
      'state,headRefOid,mergeStateStatus,reviewDecision,statusCheckRollup',
    ]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /PR #77/);
    assert.match(lines[0], /headSha=deadbeef/);
    assert.match(lines[0], /mergeState=CLEAN/);
    assert.match(lines[0], /tests:SUCCESS/);
    assert.match(lines[0], /lint:SKIPPED/);
    assert.equal(lines[0].includes('failed'), false);
    const log = readFileSync(logPath, 'utf8');
    assert.match(log, /проверки \(1\): tests:IN_PROGRESS/);
    assert.match(log, /~ проверка tests: IN_PROGRESS -> COMPLETED\/SUCCESS/);
    assert.match(log, /\+ проверка lint: COMPLETED\/SKIPPED/);
  });

  test('PR ждёт обязательные проверки, если в rollup уже завершились только title и docs', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      if (calls === 1)
        return {
          state: 'OPEN',
          headRefOid: 'deadbeef',
          mergeStateStatus: 'BLOCKED',
          reviewDecision: '',
          statusCheckRollup: [
            { __typename: 'CheckRun', name: 'title', status: 'COMPLETED', conclusion: 'SKIPPED' },
            { __typename: 'CheckRun', name: 'docs', status: 'COMPLETED', conclusion: 'SUCCESS' },
          ],
        };
      return {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'CLEAN',
        reviewDecision: '',
        statusCheckRollup: [{ __typename: 'CheckRun', name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      };
    };
    const result = await runWatch({
      target: 'pr',
      id: '492',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(calls, 2);
    assert.deepEqual(clock.sleeps, [30_000]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /checks:SUCCESS/);
  });

  test('PR ждёт обязательную проверку checks даже при mergeState CLEAN', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      if (calls === 1)
        return {
          state: 'OPEN',
          headRefOid: 'deadbeef',
          mergeStateStatus: 'CLEAN',
          reviewDecision: '',
          statusCheckRollup: [
            { __typename: 'CheckRun', name: 'title', status: 'COMPLETED', conclusion: 'SUCCESS' },
            { __typename: 'CheckRun', name: 'docs', status: 'COMPLETED', conclusion: 'SUCCESS' },
          ],
        };
      return {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'CLEAN',
        reviewDecision: '',
        statusCheckRollup: [{ __typename: 'CheckRun', name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      };
    };
    const result = await runWatch({
      target: 'pr',
      id: '90',
      interval: 5,
      timeout: 20,
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(calls, 2);
    assert.deepEqual(clock.sleeps, [5000]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /checks:SUCCESS/);
    assert.match(lines[0], /mergeState=CLEAN/);
  });

  test('PR, заблокированный ожиданием ревью, не ждёт бесконечно', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const result = await runWatch({
      target: 'pr',
      id: '493',
      logPath,
      gh: async () => {
        calls += 1;
        return {
          state: 'OPEN',
          headRefOid: 'cafebabe',
          mergeStateStatus: 'BLOCKED',
          reviewDecision: 'REVIEW_REQUIRED',
          statusCheckRollup: [
            { __typename: 'CheckRun', name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' },
          ],
        };
      },
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(calls, 1);
    assert.deepEqual(clock.sleeps, []);
    assert.match(lines[0], /checks:SUCCESS/);
  });

  test('failed PR завершается кодом 1 и явно перечисляет failed', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    const data = {
      state: 'OPEN',
      headRefOid: 'cafebabe',
      mergeStateStatus: 'UNSTABLE',
      statusCheckRollup: [
        { __typename: 'CheckRun', name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' },
        { __typename: 'CheckRun', name: 'tests', status: 'COMPLETED', conclusion: 'FAILURE' },
        { __typename: 'StatusContext', context: 'legacy', state: 'SUCCESS' },
      ],
    };
    const result = await runWatch({
      target: 'pr',
      id: '12',
      logPath,
      gh: async () => data,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /mergeState=UNSTABLE/);
    assert.match(lines[0], /tests:FAILURE/);
    assert.match(lines[0], /legacy:SUCCESS/);
    assert.match(lines[0], /failed: tests:FAILURE/);
    assert.match(readFileSync(logPath, 'utf8'), /финал: PR #12.*failed: tests:FAILURE/);
  });

  test('повторяет запрос после временной ошибки gh', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let attempt = 0;
    const gh = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('TLS handshake timeout');
      return {
        status: 'completed',
        conclusion: 'success',
        name: 'Проверки MintyFlow',
        headSha: 'abc',
        jobs: [{ name: 'checks', status: 'completed', conclusion: 'success', steps: [] }],
      };
    };
    const result = await runWatch({
      target: 'run',
      id: '7',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(attempt, 2);
    assert.deepEqual(clock.sleeps, [30_000]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /run 7/);
    const log = readFileSync(logPath, 'utf8');
    assert.match(log, /ошибка gh: TLS handshake timeout/);
    assert.match(log, /финал: run 7/);
  });

  test('таймаут при отсутствии проверок PR завершается кодом 1', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      return { state: 'OPEN', headRefOid: 'abc', mergeStateStatus: 'BLOCKED', statusCheckRollup: [] };
    };
    const result = await runWatch({
      target: 'pr',
      id: '88',
      interval: 5,
      timeout: 10,
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(calls, 2);
    assert.deepEqual(clock.sleeps, [5000, 5000]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /таймаут ожидания PR #88 \(10 с\)/);
    assert.match(lines[0], /проверки не появились \(state=OPEN\)/);
    const log = readFileSync(logPath, 'utf8');
    assert.match(log, /финал: Ошибка: таймаут ожидания PR #88/);
  });

  test('таймаут при постоянных ошибках gh показывает последнюю ошибку', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      throw new Error('network down');
    };
    const result = await runWatch({
      target: 'run',
      id: '5',
      interval: 30,
      timeout: 60,
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(calls, 2);
    assert.deepEqual(clock.sleeps, [30_000, 30_000]);
    assert.match(lines[0], /таймаут ожидания run 5 \(60 с\): последняя ошибка gh: network down/);
    assert.equal(lines.length, 1);
    const log = readFileSync(logPath, 'utf8');
    assert.equal((log.match(/\] ошибка gh: network down$/gm) || []).length, 2);
    assert.match(log, /финал: Ошибка: таймаут ожидания run 5/);
  });

  test('закрытый или слитый PR без проверок не зависает', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    const result = await runWatch({
      target: 'pr',
      id: '15',
      logPath,
      gh: async () => ({ state: 'MERGED', headRefOid: 'abc', mergeStateStatus: 'UNKNOWN', statusCheckRollup: [] }),
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.deepEqual(clock.sleeps, []);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /PR #15 \(MERGED\)/);
    assert.match(lines[0], /закрыт или слит до появления проверок/);
    assert.match(readFileSync(logPath, 'utf8'), /финал: PR #15 \(MERGED\)/);
  });

  test('долгое ожидание печатает одну строку прогресса', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls++;
      if (calls < 3)
        return {
          state: 'OPEN',
          headRefOid: 'deadbeef',
          mergeStateStatus: 'BLOCKED',
          statusCheckRollup: [{ name: 'checks', status: 'IN_PROGRESS', conclusion: null }],
        };
      return {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'CLEAN',
        statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      };
    };
    const result = await runWatch({
      target: 'pr',
      id: '88',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
      interval: 10,
      progressAfter: 10,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(calls, 3);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /Ожидание CI \(PR #88\): прошло 10 с/);
    assert.match(lines[0], /ожидает проверок=1/);
    assert.match(lines[1], /PR #88 .*checks: checks:SUCCESS/);
    assert.match(readFileSync(logPath, 'utf8'), /прогресс \(10 с\)/);
  });

  test('--sha игнорирует старый head PR и ждёт проверки нового коммита', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      if (calls < 3)
        return {
          state: 'OPEN',
          headRefOid: 'deadbeef',
          mergeStateStatus: 'UNSTABLE',
          statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'FAILURE' }],
        };
      return {
        state: 'OPEN',
        headRefOid: 'abc1234567',
        mergeStateStatus: 'CLEAN',
        statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      };
    };
    const result = await runWatch({
      target: 'pr',
      id: '99',
      expectedSha: 'abc1234',
      logPath,
      progressAfter: 1,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(calls, 3);
    assert.match(lines.at(-1), /headSha=abc1234567/);
    assert.match(lines.at(-1), /checks:SUCCESS/);
    assert.match(readFileSync(logPath, 'utf8'), /ожидание head abc1234/);
  });

  test('--sha завершается ошибкой, если ожидаемый head не появился за 90 секунд', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      return {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'BLOCKED',
        statusCheckRollup: [{ name: 'checks', status: 'IN_PROGRESS', conclusion: null }],
      };
    };
    const result = await runWatch({
      target: 'pr',
      id: '527',
      expectedSha: 'abc1234',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(calls, 4);
    assert.deepEqual(clock.sleeps, [30_000, 30_000, 30_000]);
    assert.match(lines.at(-1), /head PR не совпал с --sha abc1234 за 90 с: сейчас deadbeef/);
    assert.match(lines.at(-1), /перезапустите watch-ci с новым SHA/);
  });

  test('--sha завершается ошибкой, если head PR сменился после совпадения', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    let calls = 0;
    const gh = async () => {
      calls += 1;
      if (calls === 1)
        return {
          state: 'OPEN',
          headRefOid: 'abc1234567',
          mergeStateStatus: 'BLOCKED',
          statusCheckRollup: [{ name: 'checks', status: 'IN_PROGRESS', conclusion: null }],
        };
      return {
        state: 'OPEN',
        headRefOid: 'deadbeef',
        mergeStateStatus: 'BLOCKED',
        statusCheckRollup: [{ name: 'checks', status: 'IN_PROGRESS', conclusion: null }],
      };
    };
    const result = await runWatch({
      target: 'pr',
      id: '526',
      expectedSha: 'abc1234',
      logPath,
      gh,
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.equal(calls, 2);
    assert.deepEqual(clock.sleeps, [30_000]);
    assert.match(lines[0], /head PR изменился: ожидался abc1234, сейчас deadbeef/);
    assert.match(lines[0], /перезапустите watch-ci с новым SHA/);
    assert.match(readFileSync(logPath, 'utf8'), /финал: PR #526: head PR изменился/);
  });

  test('run с несовпадающим --sha завершается ошибкой без ожидания', async () => {
    const logPath = tempLog();
    const clock = fakeClock();
    const { lines, print } = createPrinter();
    const result = await runWatch({
      target: 'run',
      id: '9',
      expectedSha: 'abc1234',
      logPath,
      gh: async () => ({ status: 'completed', conclusion: 'success', name: 'CI', headSha: 'deadbeef', jobs: [] }),
      sleep: clock.sleep,
      now: clock.now,
      print,
    });
    assert.equal(result.exitCode, 1);
    assert.deepEqual(clock.sleeps, []);
    assert.match(lines[0], /headSha=deadbeef, ожидался abc1234/);
  });

  test('неверные аргументы отклоняются с понятной ошибкой и exit 1', () => {
    assert.throws(() => parseWatchArgs([]), /режим/);
    assert.throws(() => parseWatchArgs(['status', '1']), /Неизвестный режим/);
    assert.throws(() => parseWatchArgs(['run']), /положительный номер/);
    assert.throws(() => parseWatchArgs(['pr', '0']), /положительный номер/);
    assert.throws(() => parseWatchArgs(['run', '12', '--interval']), /--interval/);
    assert.throws(() => parseWatchArgs(['run', '12', '--interval', '0']), /положительным/);
    assert.throws(() => parseWatchArgs(['run', '12', '--timeout', 'abc']), /положительным/);
    assert.throws(() => parseWatchArgs(['run', '12', '--log']), /--log/);
    assert.throws(() => parseWatchArgs(['run', '12', '--sha', 'xyz']), /--sha/);
    assert.throws(() => parseWatchArgs(['run', '12', '--bogus']), /Неизвестный аргумент/);
    assert.throws(() => parseWatchArgs(['run', '12', 'extra']), /Неизвестный аргумент/);
    assert.deepEqual(
      parseWatchArgs(['pr', '55', '--sha', 'ABCDEF1', '--interval', '5', '--timeout', '60', '--log', 'ci.log']),
      {
        target: 'pr',
        id: '55',
        interval: 5,
        timeout: 60,
        logPath: 'ci.log',
        sha: 'abcdef1',
      },
    );

    const cli = spawnSync(process.execPath, [script, 'run', '12', '--bogus'], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /Неизвестный аргумент: --bogus/);
  });
});

test('PR reports step changes, repeated progress and the failed step', async () => {
  const clock = fakeClock(),
    { lines, print } = createPrinter();
  let count = 0;
  const result = await runWatch({
    target: 'pr',
    id: 123,
    logPath: tempLog(),
    interval: 5,
    progressAfter: 10,
    now: clock.now,
    sleep: clock.sleep,
    print,
    gh: async (args) => {
      if (args[0] === 'api')
        return {
          name: 'checks',
          steps: [
            {
              name: count === 1 ? 'Setup' : 'Test',
              status: count === 7 ? 'completed' : 'in_progress',
              conclusion: count === 7 ? 'failure' : null,
            },
          ],
        };
      count++;
      return {
        state: 'OPEN',
        headRefOid: 'abc',
        statusCheckRollup: [
          {
            name: 'checks',
            detailsUrl: 'https://github.com/example/demo/actions/runs/10/job/20',
            status: count === 7 ? 'COMPLETED' : 'IN_PROGRESS',
            conclusion: count === 7 ? 'FAILURE' : null,
          },
        ],
      };
    },
  });
  assert.equal(result.exitCode, 1);
  assert.match(lines[0], /checks\/Test.*предыдущий этап 5 с/);
  assert.match(lines[1], /текущий этап 10 с/);
  assert.match(lines[2], /текущий этап 20 с/);
  assert.match(result.summary, /headSha=abc.*ошибка шага checks\/Test/);
});
