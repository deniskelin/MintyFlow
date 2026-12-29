import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repository as defaultRepository } from './github.mjs';

export const USAGE =
  'Использование: node infrastructure/checks/github-log.mjs <run-id> [--out .local/github-logs] [--tail 80]';

export class GitHubLogError extends Error {}

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function sanitizeLog(text) {
  return String(text).replace(ANSI_ESCAPE, '').replace(CONTROL_CHARACTERS, '');
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function parseArgs(argv) {
  const args = [...argv];
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { help: true };
  const runId = args.shift();
  if (!runId || !/^\d+$/.test(runId) || Number(runId) <= 0)
    throw new GitHubLogError(`Укажите положительный ID запуска. ${USAGE}`);
  let out = '.local/github-logs';
  let tail = 80;
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--out') {
      const value = args.shift();
      if (!value?.trim()) throw new GitHubLogError('Не указан каталог для --out.');
      out = value.trim();
    } else if (arg === '--tail') {
      const value = args.shift();
      const number = Number(value);
      if (!Number.isInteger(number) || number < 0)
        throw new GitHubLogError('Значение --tail должно быть целым неотрицательным числом.');
      tail = number;
    } else {
      throw new GitHubLogError(`Неизвестный аргумент: ${arg}. ${USAGE}`);
    }
  }
  return { runId, out, tail };
}

export function ghEnvironment(env = process.env) {
  const debug = env.GODEBUG ?? '';
  if (debug.split(',').includes('http2client=0')) return env;
  return { ...env, GODEBUG: [debug, 'http2client=0'].filter(Boolean).join(',') };
}

export function withRetry(action, options = {}) {
  const attempts = options.attempts ?? 4;
  const delayMs = options.delayMs ?? 1000;
  const wait = options.sleep ?? sleep;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return action(attempt);
    } catch (error) {
      lastError = error;
      if (attempt < attempts && delayMs > 0) wait(delayMs * attempt);
    }
  }
  throw lastError;
}

export function gh(args, options = {}) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    env: ghEnvironment(options.env),
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: options.timeout ?? 120_000,
  });
  if (result.error) throw new GitHubLogError(result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split(/\r?\n/)[0];
    throw new GitHubLogError(detail || `gh завершился с кодом ${result.status}`);
  }
  return result.stdout;
}

export function failedJobs(jobs) {
  const ignored = new Set(['success', 'skipped', 'neutral', 'cancelled']);
  return (Array.isArray(jobs) ? jobs : []).filter((job) => {
    const conclusion = String(job?.conclusion ?? '').toLowerCase();
    return conclusion && !ignored.has(conclusion);
  });
}

export function fetchFailureLogs(runId, options = {}) {
  const repo = options.repo ?? process.env.MINTYFLOW_GITHUB_REPO ?? defaultRepository;
  const outDir = resolve(options.out ?? '.local/github-logs');
  const tail = options.tail ?? 80;
  const runGh = options.gh ?? gh;
  const wait = options.sleep ?? sleep;
  const retry = (action) => withRetry(action, { attempts: options.attempts ?? 4, sleep: wait });
  const jobs = retry(() => {
    const text = runGh(['api', `repos/${repo}/actions/runs/${runId}/jobs`]);
    return JSON.parse(text).jobs ?? [];
  });
  const failed = failedJobs(jobs);
  if (failed.length === 0) return { runId, files: [], message: `В запуске ${runId} нет упавших job.` };
  mkdirSync(outDir, { recursive: true });
  const files = [];
  for (const job of failed) {
    const log = retry(() =>
      runGh([
        'api',
        `repos/${repo}/actions/jobs/${job.id}/logs`,
        '--allow-escape-sequences',
        '-H',
        'Accept: application/vnd.github+json',
      ]),
    );
    const path = resolve(outDir, `run-${runId}-job-${job.id}.log`);
    const cleaned = sanitizeLog(log);
    writeFileSync(path, cleaned, 'utf8');
    const lines = cleaned.replace(/(?:\r?\n)+$/, '').split(/\r?\n/);
    files.push({
      jobId: job.id,
      job: job.name,
      path,
      lines: lines.length,
      tail: tail > 0 ? lines.slice(-tail) : [],
    });
  }
  return { runId, files };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const result = fetchFailureLogs(options.runId, { out: options.out, tail: options.tail });
  if (result.files.length === 0) {
    console.log(result.message);
    return;
  }
  for (const file of result.files) {
    console.log(`Лог job «${file.job}» (${file.jobId}): ${file.path} · строк: ${file.lines}`);
    if (file.tail.length) console.log(file.tail.join('\n'));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка github-log: ${error.message}`);
    process.exitCode = 1;
  }
}
