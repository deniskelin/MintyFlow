import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const seconds = (start, end) => Math.max(0, (Date.parse(end) - Date.parse(start)) / 1000);
export const CHECK_MODES = ['full', 'docs', 'release'];

export function runMode(jobs) {
  const conclusions = new Map(jobs.map((job) => [job.name, job.conclusion]));
  if (conclusions.get('docs_check') === 'success') return 'docs';
  if (conclusions.get('release_check') === 'success') return 'release';
  return 'full';
}

export function statistics(runs) {
  const values = runs
    .filter((run) => run.conclusion === 'success' && run.run_attempt === 1)
    .slice(0, 20)
    .map((run) => seconds(run.created_at, run.updated_at))
    .sort((a, b) => a - b);
  const n = values.length;
  if (!n) return null;
  return {
    n,
    median: (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2,
    p95: values[Math.ceil(n * 0.95) - 1],
  };
}

export function statisticsByMode(entries) {
  const buckets = Object.fromEntries(CHECK_MODES.map((mode) => [mode, []]));
  for (const { mode, run } of entries) {
    if (buckets[mode]) buckets[mode].push(run);
  }
  return Object.fromEntries(CHECK_MODES.map((mode) => [mode, statistics(buckets[mode])]));
}

export function usage(jobs) {
  return jobs
    .filter((job) => job.conclusion !== 'skipped' && job.started_at && job.completed_at)
    .reduce((sum, job) => sum + seconds(job.started_at, job.completed_at), 0);
}

export function pullNumber(run) {
  return run.pull_requests?.[0]?.number ?? Number(/^PR #(\d+) · /.exec(run.display_title)?.[1]);
}

function api(path, paginate = true) {
  return JSON.parse(
    execFileSync(
      'gh',
      [
        'api',
        ...(paginate ? ['--paginate', '--slurp'] : []),
        'repos/' + process.env.GITHUB_REPOSITORY + '/actions/' + path,
      ],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    ),
  );
}

function main() {
  const id = Number(process.env.CHECK_RUN_ID);
  const run = api('runs/' + id, false);
  if (run.event !== 'pull_request' || run.path !== '.github/workflows/checks.yml')
    throw new Error('Нужен запуск проверок PR');
  const pr = pullNumber(run);
  const sample = api('workflows/checks.yml/runs?event=pull_request&status=success&per_page=50', false);
  const entries = [];
  for (const item of sample.workflow_runs) {
    if (item.conclusion !== 'success' || item.run_attempt !== 1) continue;
    const jobs = api('runs/' + item.id + '/jobs?filter=all&per_page=100').flatMap((page) => page.jobs);
    entries.push({ mode: runMode(jobs), run: item });
  }
  const statsByMode = statisticsByMode(entries);
  const lines = [
    '## Время проверок MintyFlow',
    '',
    'Запуск [' +
      id +
      '](' +
      run.html_url +
      ') · ' +
      run.conclusion +
      ' · ' +
      seconds(run.created_at, run.updated_at) +
      ' с от создания до завершения',
  ];
  if (entries.length) {
    lines.push('', 'Последние успешные проверки PR без перезапусков (по режимам):');
    for (const mode of CHECK_MODES) {
      const stats = statsByMode[mode];
      lines.push(
        stats
          ? '- ' + mode + ': ' + stats.n + ' запусков · медиана ' + stats.median + ' с · P95 ' + stats.p95 + ' с'
          : '- ' + mode + ': нет успешных запусков',
      );
    }
  }
  const runs = pr
    ? api('runs?event=pull_request&branch=' + encodeURIComponent(run.head_branch) + '&per_page=100')
        .flatMap((page) => page.workflow_runs)
        .filter((item) => pullNumber(item) === pr && item.status === 'completed')
    : [run];
  if (!runs.some((item) => item.id === id)) runs.push(run);
  lines.push(
    '',
    pr ? '### PR #' + pr : '### Текущий запуск',
    '',
    '| Запуск | Результат | Попытки | Минуты раннеров |',
    '|---|---|---:|---:|',
  );
  let total = 0;
  for (const item of runs) {
    const jobs = api('runs/' + item.id + '/jobs?filter=all&per_page=100').flatMap((page) => page.jobs);
    const time = usage(jobs);
    total += time;
    lines.push(
      '| [' +
        item.id +
        '](' +
        item.html_url +
        ') | ' +
        item.conclusion +
        ' | ' +
        item.run_attempt +
        ' | ' +
        (time / 60).toFixed(2) +
        ' |',
    );
  }
  lines.push(
    '',
    'Всего ' +
      (total / 60).toFixed(2) +
      ' мин работы раннеров. Учтены завершённые запуски PR, включая отмены и повторные попытки, без округления до тарифицируемых минут.',
  );
  const report = lines.join('\n') + '\n';
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  else console.log(report);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
