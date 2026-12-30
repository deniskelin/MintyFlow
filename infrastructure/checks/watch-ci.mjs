import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_INTERVAL_SECONDS = 30;
export const DEFAULT_TIMEOUT_SECONDS = 1800;
export const DEFAULT_PROGRESS_SECONDS = 300;
export const EXPECTED_HEAD_WAIT_SECONDS = 90;
export const DEFAULT_LOG_PATH = '.local/ci-watch.log';
export const OK_CONCLUSIONS = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);
/** Обязательные проверки PR: без них остальные завершившиеся проверки не дают права завершить ожидание. */
export const MANDATORY_PR_CHECKS = ['checks'];
export const USAGE =
  'Использование: node infrastructure/checks/watch-ci.mjs run <run-id>|pr <number> [--sha <commit>] [--interval 30] [--timeout 1800] [--log .local/ci-watch.log]';

export class WatchCiError extends Error {}

function positiveNumber(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new WatchCiError(`Значение ${name} должно быть положительным числом: ${value}`);
  }
  return number;
}

function requiredValue(args, name) {
  if (args.length === 0) throw new WatchCiError(`Не указано значение для ${name}.`);
  return args.shift();
}

export function parseWatchArgs(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    return { help: true };
  }
  const args = [...argv];
  if (args.length === 0) {
    throw new WatchCiError('Укажите режим run <run-id> или pr <number>.');
  }
  const target = args.shift();
  if (target !== 'run' && target !== 'pr') {
    throw new WatchCiError(`Неизвестный режим «${target}»: используйте run <run-id> или pr <number>.`);
  }
  const id = args.shift();
  if (!id || !/^\d+$/.test(id) || Number(id) <= 0) {
    throw new WatchCiError(`Укажите положительный номер для режима ${target}.`);
  }
  let interval = DEFAULT_INTERVAL_SECONDS;
  let timeout = DEFAULT_TIMEOUT_SECONDS;
  let logPath = DEFAULT_LOG_PATH;
  let sha;
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--interval') interval = positiveNumber(requiredValue(args, '--interval'), '--interval');
    else if (arg === '--timeout') timeout = positiveNumber(requiredValue(args, '--timeout'), '--timeout');
    else if (arg === '--sha') {
      const value = requiredValue(args, '--sha').trim();
      if (!/^[0-9a-f]{7,40}$/i.test(value))
        throw new WatchCiError('--sha ожидает SHA коммита (7–40 hex-символов).');
      sha = value.toLowerCase();
    } else if (arg === '--log') {
      const value = requiredValue(args, '--log');
      if (!value.trim()) throw new WatchCiError('Путь для --log не должен быть пустым.');
      logPath = value;
    } else {
      throw new WatchCiError(`Неизвестный аргумент: ${arg}.`);
    }
  }
  return { target, id, interval, timeout, logPath, ...(sha ? { sha } : {}) };
}

function matchesSha(actual, expected) {
  if (!expected) return true;
  if (!actual) return false;
  return String(actual).toLowerCase().startsWith(expected.toLowerCase());
}

export function defaultGh(args) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  });
  if (result.error) throw new Error(result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split(/\r?\n/)[0];
    throw new Error(detail || `gh завершился с кодом ${result.status}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('gh вернул некорректный JSON');
  }
}

function createLogFile(path, now) {
  const file = resolve(path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
  return (message) => {
    appendFileSync(file, `[${new Date(now()).toISOString()}] ${message}\n`);
  };
}

function formatState(status, conclusion) {
  const normalizedStatus = status ? String(status).toUpperCase() : 'UNKNOWN';
  const normalizedConclusion = conclusion ? String(conclusion).toUpperCase() : null;
  return normalizedConclusion ? `${normalizedStatus}/${normalizedConclusion}` : normalizedStatus;
}

function runEntries(data) {
  const entries = new Map();
  entries.set(
    'run',
    `status=${data.status ?? 'unknown'} conclusion=${data.conclusion ?? '—'} name=${data.name ?? '—'} headSha=${data.headSha ?? '—'}`,
  );
  for (const [jobIndex, job] of (Array.isArray(data.jobs) ? data.jobs : []).entries()) {
    const jobName = job?.name || `job-${jobIndex + 1}`;
    entries.set(`job:${jobName}`, formatState(job?.status, job?.conclusion));
    for (const [stepIndex, step] of (Array.isArray(job?.steps) ? job.steps : []).entries()) {
      const stepName = step?.name || `step-${stepIndex + 1}`;
      entries.set(`step:${jobName}/${stepName}`, formatState(step?.status, step?.conclusion));
    }
  }
  return entries;
}

function formatRunEntryKey(key) {
  if (key === 'run') return 'run';
  if (key.startsWith('job:')) return `job ${key.slice(4)}`;
  if (key.startsWith('step:')) return `шаг ${key.slice(5)}`;
  return key;
}

function logRunChanges(log, data, previous) {
  const current = runEntries(data);
  if (!previous) {
    log(`состояние run: ${current.get('run')}`);
    for (const [key, value] of current) {
      if (key === 'run') continue;
      log(`  ${formatRunEntryKey(key)}: ${value}`);
    }
    return current;
  }
  for (const [key, value] of current) {
    if (!previous.has(key)) log(`+ ${formatRunEntryKey(key)}: ${value}`);
    else if (previous.get(key) !== value) {
      log(`~ ${formatRunEntryKey(key)}: ${previous.get(key)} -> ${value}`);
    }
  }
  for (const key of previous.keys()) {
    if (!current.has(key)) log(`- ${formatRunEntryKey(key)}`);
  }
  return current;
}

function formatRunSummary(id, data) {
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  const jobList = jobs.length
    ? jobs.map((job) => `${job?.name || 'job'}:${formatState(job?.status, job?.conclusion)}`).join(', ')
    : 'нет';
  const status = String(data.status || 'unknown').toUpperCase();
  const conclusion = String(data.conclusion || '—').toUpperCase();
  let summary = `run ${id}: ${data.name || 'без имени'}, headSha=${data.headSha || '—'}, status=${status}, conclusion=${conclusion}, jobs: ${jobList}`;
  if (conclusion !== 'SUCCESS' && conclusion !== '—') {
    const failed = jobs.filter((job) => {
      const jobConclusion = String(job?.conclusion ?? '').toUpperCase();
      return jobConclusion && !OK_CONCLUSIONS.has(jobConclusion);
    });
    if (failed.length) {
      summary += `; failed: ${failed
        .map((job) => `${job?.name || 'job'}:${String(job.conclusion).toUpperCase()}`)
        .join(', ')}`;
    }
  }
  return summary + failedSteps(jobs);
}

function normalizeChecks(rollup) {
  const counts = new Map();
  return (Array.isArray(rollup) ? rollup : []).filter(Boolean).map((raw, index) => {
    const name = String(raw.name ?? raw.context ?? `check-${index + 1}`);
    const count = (counts.get(name) || 0) + 1;
    counts.set(name, count);
    const key = count === 1 ? name : `${name}#${count}`;
    if (raw.status !== undefined || raw.conclusion !== undefined) {
      const status = String(raw.status ?? '').toUpperCase() || 'UNKNOWN';
      const conclusion = raw.conclusion ? String(raw.conclusion).toUpperCase() : null;
      return { key, name, status, conclusion, detailsUrl: raw.detailsUrl };
    }
    const state = String(raw.state ?? '').toUpperCase() || 'PENDING';
    const completed = state !== 'PENDING' && state !== 'EXPECTED';
    return { key, name, status: completed ? 'COMPLETED' : state, conclusion: completed ? state : null };
  });
}

function isCheckCompleted(check) {
  return check.status === 'COMPLETED' && Boolean(check.conclusion);
}

function checkEntries(checks) {
  return new Map(checks.map((check) => [check.key, formatState(check.status, check.conclusion)]));
}

function logPrChanges(log, data, checks, previousMeta, previousChecks) {
  const meta = `state=${data.state ?? 'unknown'} headSha=${data.headRefOid ?? '—'} mergeState=${data.mergeStateStatus ?? '—'}`;
  if (!previousMeta) log(`PR: ${meta}`);
  else if (previousMeta !== meta) log(`~ PR: ${previousMeta} -> ${meta}`);
  if (!previousChecks) {
    if (checks.length === 0) log('проверки: пока нет');
    else
      log(
        `проверки (${checks.length}): ${checks.map((c) => `${c.key}:${formatState(c.status, c.conclusion)}`).join(', ')}`,
      );
    return { meta, checks: checkEntries(checks) };
  }
  const current = checkEntries(checks);
  for (const [key, value] of current) {
    if (!previousChecks.has(key)) log(`+ проверка ${key}: ${value}`);
    else if (previousChecks.get(key) !== value) {
      log(`~ проверка ${key}: ${previousChecks.get(key)} -> ${value}`);
    }
  }
  for (const key of previousChecks.keys()) {
    if (!current.has(key)) log(`- проверка ${key}`);
  }
  return { meta, checks: current };
}

function failedSteps(jobs) {
  const failed = jobs.flatMap((job) =>
    (job.steps ?? [])
      .filter((step) => ['FAILURE', 'TIMED_OUT', 'ACTION_REQUIRED'].includes(String(step.conclusion).toUpperCase()))
      .map((step) => job.name + '/' + step.name),
  );
  return failed.length ? ' • ошибка шага ' + failed.join(', ') : '';
}

function stageNames(jobs = []) {
  return jobs
    .flatMap((job) =>
      (job.steps ?? [])
        .filter((step) => String(step.status).toLowerCase() === 'in_progress')
        .map((step) => job.name + '/' + step.name),
    )
    .join(', ');
}

// Детали Actions дополняют статус PR. Ошибка чтения шагов не меняет вердикт проверок.
async function checkJobs(context, checks) {
  const jobs = [];
  for (const check of checks) {
    if (check.status !== 'IN_PROGRESS' && !(isCheckCompleted(check) && !OK_CONCLUSIONS.has(check.conclusion)))
      continue;
    const id = /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/\d+\/job\/(\d+)(?:\?.*)?$/.exec(
      check.detailsUrl,
    )?.[1];
    if (!id) continue;
    try {
      const job = await context.gh(['api', 'repos/{owner}/{repo}/actions/jobs/' + id]);
      if (Array.isArray(job.steps)) jobs.push(job);
    } catch (error) {
      context.log('Детали шага ' + id + ': ' + error.message);
    }
  }
  return jobs;
}

function maybeProgress(context, detail, sha) {
  const now = context.now();
  const key = sha + ' ' + detail;
  const changed = context.stage !== undefined && context.stage !== key;
  const duration = Math.round((now - context.stageStarted) / 1000);
  context.stage = key;
  if (changed) context.stageStarted = now;
  if (!changed && now - context.lastProgress < context.progressMs) return;
  context.lastProgress = now;
  const elapsed = Math.round((now - context.startedAt) / 1000);
  const target = context.target === 'pr' ? 'PR #' + context.id : 'run ' + context.id;
  const message = detail + ' • ' + (changed ? 'предыдущий этап' : 'текущий этап') + ' ' + duration + ' с';
  context.log('прогресс (' + elapsed + ' с): ' + message);
  context.print('Ожидание CI (' + target + '): прошло ' + elapsed + ' с, ' + message);
}

async function waitNext(context) {
  const remaining = context.deadline - context.now();
  if (remaining <= 0) return false;
  await context.sleep(Math.min(context.intervalMs, remaining));
  return context.now() < context.deadline;
}

async function finish(context, exitCode, summary) {
  context.log(`финал: ${summary}`);
  context.print(summary);
  return { exitCode, summary };
}

async function watchRun(context) {
  const { id, log } = context;
  const args = ['run', 'view', String(id), '--json', 'status,conclusion,name,jobs,headSha'];
  let previous = null;
  let lastData = null;
  let lastError = null;
  while (true) {
    if (context.now() >= context.deadline) break;
    try {
      const data = await context.gh(args);
      lastError = null;
      lastData = data;
      if (!matchesSha(data.headSha, context.expectedSha)) {
        return finish(context, 1, `run ${id}: headSha=${data.headSha || '—'}, ожидался ${context.expectedSha}`);
      }
      previous = logRunChanges(log, data, previous);
      if (String(data.status ?? '').toLowerCase() === 'completed') {
        const success = String(data.conclusion ?? '').toLowerCase() === 'success';
        return finish(context, success ? 0 : 1, formatRunSummary(id, data));
      }
      maybeProgress(context, stageNames(data.jobs) || formatState(data.status, data.conclusion), data.headSha);
    } catch (error) {
      lastError = error;
      log(`ошибка gh: ${error.message}`);
    }
    if (!(await waitNext(context))) break;
  }
  let reason;
  if (lastError) reason = `последняя ошибка gh: ${lastError.message}`;
  else if (lastData) reason = `последний статус: ${formatState(lastData.status, lastData.conclusion)}`;
  else reason = 'нет данных о запуске';
  const summary = `Ошибка: таймаут ожидания run ${id} (${context.timeout} с): ${reason}`;
  log(`финал: ${summary}`);
  context.print(summary);
  return { exitCode: 1, summary };
}

async function watchPr(context) {
  const { id, log } = context;
  const args = [
    'pr',
    'view',
    String(id),
    '--json',
    'state,headRefOid,mergeStateStatus,reviewDecision,statusCheckRollup',
  ];
  let previousMeta = null;
  let previousChecks = null;
  let lastData = null;
  let lastError = null;
  let matchedExpectedSha = false;
  let expectedHeadSince = null;
  while (true) {
    if (context.now() >= context.deadline) break;
    try {
      const data = await context.gh(args);
      lastError = null;
      lastData = data;
      if (!matchesSha(data.headRefOid, context.expectedSha)) {
        if (context.expectedSha && matchedExpectedSha) {
          const summary = `PR #${id}: head PR изменился: ожидался ${context.expectedSha}, сейчас ${data.headRefOid || '—'}; перезапустите watch-ci с новым SHA`;
          return finish(context, 1, summary);
        }
        if (context.expectedSha) {
          expectedHeadSince ??= context.now();
          if (context.now() - expectedHeadSince >= EXPECTED_HEAD_WAIT_SECONDS * 1000) {
            const summary = `PR #${id}: head PR не совпал с --sha ${context.expectedSha} за ${EXPECTED_HEAD_WAIT_SECONDS} с: сейчас ${data.headRefOid || '—'}; перезапустите watch-ci с новым SHA`;
            return finish(context, 1, summary);
          }
        }
        maybeProgress(
          context,
          `ожидание head ${context.expectedSha} (сейчас ${data.headRefOid || '—'})`,
          data.headRefOid,
        );
      } else {
        expectedHeadSince = null;
        matchedExpectedSha = true;
        const checks = normalizeChecks(data.statusCheckRollup);
        const jobs = await checkJobs(context, checks);
        const state = String(data.state ?? '').toUpperCase();
        const previousSnapshot = logPrChanges(log, data, checks, previousMeta, previousChecks);
        previousMeta = previousSnapshot.meta;
        previousChecks = previousSnapshot.checks;
        const missingMandatory = MANDATORY_PR_CHECKS.filter((name) => !checks.some((check) => check.name === name));
        if (checks.length === 0) {
          if (state === 'CLOSED' || state === 'MERGED') {
            const summary = `PR #${id} (${state}) headSha=${data.headRefOid || '—'} mergeState=${data.mergeStateStatus || '—'}: PR закрыт или слит до появления проверок`;
            return finish(context, 1, summary);
          }
        } else if (missingMandatory.length === 0 && checks.every(isCheckCompleted)) {
          const list = checks.map((check) => `${check.name}:${check.conclusion}`).join(', ');
          const base = `PR #${id} headSha=${data.headRefOid || '—'} mergeState=${data.mergeStateStatus || '—'} checks: ${list}`;
          const failed = checks.filter((check) => !OK_CONCLUSIONS.has(check.conclusion));
          if (failed.length > 0) {
            const failedList = failed.map((check) => `${check.name}:${check.conclusion}`).join(', ');
            return finish(context, 1, `${base}; failed: ${failedList}` + failedSteps(jobs));
          }
          const reviewBlocked = ['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(
            String(data.reviewDecision ?? '').toUpperCase(),
          );
          if (String(data.mergeStateStatus ?? '').toUpperCase() !== 'BLOCKED' || reviewBlocked) {
            return finish(context, 0, base);
          }
          maybeProgress(context, 'ожидает обязательных проверок (mergeState=BLOCKED)', data.headRefOid);
        } else {
          if (missingMandatory.length > 0 && (state === 'CLOSED' || state === 'MERGED')) {
            const summary = `PR #${id} (${state}) headSha=${data.headRefOid || '—'} mergeState=${data.mergeStateStatus || '—'}: PR закрыт или слит до появления обязательных проверок ${missingMandatory.join(', ')}`;
            return finish(context, 1, summary);
          }
          const pending = checks.filter((check) => !isCheckCompleted(check));
          const missingText = missingMandatory.length
            ? `ожидает обязательных проверок: ${missingMandatory.join(', ')}`
            : '';
          const stages =
            [stageNames(jobs), missingText, pending.map((check) => check.key + ' ' + check.status).join(', ')]
              .filter(Boolean)
              .join('; ') || 'проверки ещё не запускались';
          maybeProgress(
            context,
            'ожидает проверок=' + (pending.length + missingMandatory.length) + ' ' + stages + failedSteps(jobs),
            data.headRefOid,
          );
        }
      }
    } catch (error) {
      lastError = error;
      log(`ошибка gh: ${error.message}`);
    }
    if (!(await waitNext(context))) break;
  }
  const lastChecks = lastData ? normalizeChecks(lastData.statusCheckRollup) : [];
  let reason;
  if (lastError) reason = `последняя ошибка gh: ${lastError.message}`;
  else if (lastData && !matchesSha(lastData.headRefOid, context.expectedSha))
    reason = `ожидался head ${context.expectedSha}, последний head ${lastData.headRefOid || '—'}`;
  else if (lastData && lastChecks.length === 0)
    reason = `проверки не появились (state=${lastData.state || 'unknown'})`;
  else if (lastData) {
    const missing = MANDATORY_PR_CHECKS.filter((name) => !lastChecks.some((check) => check.name === name));
    const pending = lastChecks
      .filter((check) => !isCheckCompleted(check))
      .map((check) => `${check.name}:${formatState(check.status, check.conclusion)}`)
      .join(', ');
    reason = `не все проверки завершены: ${
      [pending, missing.length ? `нет обязательных: ${missing.join(', ')}` : ''].filter(Boolean).join('; ') ||
      'нет данных'
    }`;
  } else reason = 'нет данных о PR';
  const summary = `Ошибка: таймаут ожидания PR #${id} (${context.timeout} с): ${reason}`;
  log(`финал: ${summary}`);
  context.print(summary);
  return { exitCode: 1, summary };
}

export async function runWatch({
  target,
  id,
  interval = DEFAULT_INTERVAL_SECONDS,
  timeout = DEFAULT_TIMEOUT_SECONDS,
  progressAfter = DEFAULT_PROGRESS_SECONDS,
  logPath = DEFAULT_LOG_PATH,
  expectedSha,
  gh = defaultGh,
  sleep = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms)),
  now = () => Date.now(),
  print = (line) => console.log(line),
} = {}) {
  if ((target !== 'run' && target !== 'pr') || id === undefined || id === null || !/^\d+$/.test(String(id))) {
    throw new WatchCiError(`Некорректные параметры ожидания. ${USAGE}`);
  }
  if (!Number.isFinite(interval) || interval <= 0)
    throw new WatchCiError('Интервал должен быть положительным числом.');
  if (!Number.isFinite(timeout) || timeout <= 0)
    throw new WatchCiError('Таймаут должен быть положительным числом.');
  if (!Number.isFinite(progressAfter) || progressAfter <= 0)
    throw new WatchCiError('Порог прогресса должен быть положительным числом.');
  if (expectedSha !== undefined && !/^[0-9a-f]{7,40}$/i.test(String(expectedSha)))
    throw new WatchCiError('Ожидаемый SHA должен содержать 7–40 hex-символов.');
  const log = createLogFile(logPath, now);
  const startedAt = now();
  const context = {
    target,
    id: String(id),
    interval,
    timeout,
    progressAfter,
    progressMs: progressAfter * 1000,
    lastProgress: startedAt,
    stageStarted: startedAt,
    startedAt,
    intervalMs: interval * 1000,
    deadline: startedAt + timeout * 1000,
    now,
    sleep,
    gh,
    log,
    print,
    expectedSha: expectedSha ? String(expectedSha).toLowerCase() : undefined,
  };
  log(
    `старт: режим=${target} id=${context.id}${
      context.expectedSha ? ' sha=' + context.expectedSha : ''
    } интервал=${interval}с таймаут=${timeout}с`,
  );
  if (target === 'run') return watchRun(context);
  return watchPr(context);
}

async function main() {
  let options;
  try {
    options = parseWatchArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Ошибка watch-ci: ${error.message}\n${USAGE}`);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const result = await runWatch({
    target: options.target,
    id: options.id,
    interval: options.interval,
    timeout: options.timeout,
    logPath: options.logPath,
    expectedSha: options.sha,
  });
  process.exitCode = result.exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка watch-ci: ${error.message}`);
    process.exitCode = 1;
  });
}
