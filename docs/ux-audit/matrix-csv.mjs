// Преобразует JSONL повторного прогона e2e/ux-matrix-audit.spec.mjs в CSV
// с колонками baseline-2026-12-22.csv и проверяет покрытие исходных точек.
// Запуск:
//   node docs/ux-audit/matrix-csv.mjs --in .local/ux-matrix-re-run.jsonl \
//     --out docs/ux-audit/2026-12-22/re-run-2026-12-22-v2.csv
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COLUMNS = [
  'screen',
  'viewport',
  'theme',
  'height',
  'overflowX',
  'targets',
  'small24',
  'small44',
  'contrastCandidates',
  'axeRules',
  'sha',
  'takenAtUtc',
  'timeZone',
  'hints',
  'density',
  'method',
  'targetStatus',
  'effectiveSmall24',
  'effectiveSmall44',
  'spacingClear',
  'spacingConflict',
  'spacingReview',
];

function escape(value) {
  const text = String(value);
  return /[",\r\n]/u.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function convertMatrixCsv({
  input = '.local/ux-matrix-re-run.jsonl',
  output = 'docs/ux-audit/2026-12-22/re-run-2026-12-22-v2.csv',
  baseline = 'docs/ux-audit/2026-12-22/baseline-2026-12-22.csv',
} = {}) {
  const inputPath = resolve(input);
  const outputPath = resolve(output);
  const baselinePath = resolve(baseline);

  const baselineLines = readFileSync(baselinePath, 'utf8').trim().split(/\r?\n/u);
  const baselineHeader = baselineLines[0].split(',');
  if (baselineHeader.join(',') !== COLUMNS.join(',')) {
    throw new Error('Колонки CSV не совпадают с baseline: ' + baselineHeader.join(','));
  }
  const baselineKeys = new Set();
  const baselineOrder = new Map();
  for (const [index, line] of baselineLines.slice(1).entries()) {
    const [screen, viewport, theme] = line.split(',');
    const key = `${screen}|${viewport}|${theme}`;
    baselineKeys.add(key);
    baselineOrder.set(key, index);
  }

  const rows = readFileSync(inputPath, 'utf8')
    .trim()
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const seen = new Set();
  for (const row of rows) {
    if (!COLUMNS.every((column) => column in row)) {
      throw new Error(`В строке не хватает колонок: ${JSON.stringify(row)}`);
    }
    if (!/^\d+x\d+$/u.test(String(row.viewport))) throw new Error('Некорректный viewport: ' + row.viewport);
    if (!['light', 'dark'].includes(row.theme)) throw new Error('Некорректная тема: ' + row.theme);
    if (!['v2.2', 'legacy'].includes(String(row.method))) throw new Error('Некорректный метод: ' + row.method);
    if (!/^[a-f0-9]{40}$/u.test(String(row.sha)) && row.sha !== 'local') {
      throw new Error('Некорректный SHA: ' + row.sha);
    }
    if (!/^\d{4}-\d{2}-\d{2}T/u.test(String(row.takenAtUtc))) {
      throw new Error('Некорректное время: ' + row.takenAtUtc);
    }
    if (!['NA', 'on', 'off'].includes(String(row.hints))) throw new Error('Некорректные hints: ' + row.hints);
    for (const column of [
      'height',
      'overflowX',
      'targets',
      'small24',
      'small44',
      'effectiveSmall24',
      'effectiveSmall44',
      'spacingClear',
      'spacingConflict',
      'spacingReview',
    ]) {
      if (!Number.isInteger(row[column]) || row[column] < 0) {
        throw new Error(`Колонка ${column} должна быть неотрицательным целым: ${row[column]}`);
      }
    }
    if (!['signal', 'ok'].includes(String(row.targetStatus))) {
      throw new Error('Некорректный targetStatus: ' + row.targetStatus);
    }
    const key = `${row.screen}|${row.viewport}|${row.theme}`;
    if (seen.has(key)) throw new Error('Дубликат точки: ' + key);
    seen.add(key);
  }

  const keyOf = (row) => `${row.screen}|${row.viewport}|${row.theme}`;
  const sorted = [...rows].sort((a, b) => {
    const left = keyOf(a);
    const right = keyOf(b);
    const leftBaseline = baselineKeys.has(left);
    const rightBaseline = baselineKeys.has(right);
    if (leftBaseline && rightBaseline) return baselineOrder.get(left) - baselineOrder.get(right);
    if (leftBaseline !== rightBaseline) return leftBaseline ? -1 : 1;
    return left.localeCompare(right);
  });
  const csv = [
    COLUMNS.join(','),
    ...sorted.map((row) => COLUMNS.map((column) => escape(row[column])).join(',')),
  ].join('\n');
  writeFileSync(outputPath, csv + '\n');

  const matched = sorted.filter((row) => baselineKeys.has(keyOf(row)));
  const added = sorted.filter((row) => !baselineKeys.has(keyOf(row)));
  const missing = [...baselineKeys].filter((key) => !seen.has(key));
  const byScreen = new Map();
  for (const row of added) byScreen.set(row.screen, (byScreen.get(row.screen) ?? 0) + 1);
  return {
    output: outputPath,
    rows: sorted.length,
    baselineMatched: matched.length,
    baselineMissing: missing.length,
    added: added.length,
    addedByScreen: Object.fromEntries(byScreen),
    missing,
    sha: [...new Set(sorted.map((row) => row.sha))],
    axeNa: sorted.filter((row) => row.axeRules === 'NA').length,
  };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf('--' + name);
    return index === -1 ? fallback : args[index + 1];
  };
  const summary = convertMatrixCsv({
    input: option('in', '.local/ux-matrix-re-run.jsonl'),
    output: option('out', 'docs/ux-audit/2026-12-22/re-run-2026-12-22-v2.csv'),
    baseline: option('baseline', 'docs/ux-audit/2026-12-22/baseline-2026-12-22.csv'),
  });
  console.log(JSON.stringify(summary, null, 2));
  if (summary.missing.length) process.exitCode = 1;
}
