import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLUMNS, convertMatrixCsv } from './matrix-csv.mjs';

const scriptPath = fileURLToPath(new URL('./matrix-csv.mjs', import.meta.url));
const sha = 'a'.repeat(40);

function row(overrides = {}) {
  return {
    screen: 'accounts',
    viewport: '390x844',
    theme: 'light',
    height: 1000,
    overflowX: 0,
    targets: 10,
    small24: 1,
    small44: 2,
    contrastCandidates: 'NA',
    axeRules: 0,
    sha,
    takenAtUtc: '2026-12-22T10:00:00.000Z',
    timeZone: 'Europe/Moscow',
    hints: 'off',
    density: 'normal',
    method: 'v2.2',
    targetStatus: 'signal',
    effectiveSmall24: 1,
    effectiveSmall44: 2,
    spacingClear: 0,
    spacingConflict: 0,
    spacingReview: 0,
    ...overrides,
  };
}

function baselineLine(overrides = {}) {
  return row(overrides);
}

function baselineCsv(rows) {
  return [COLUMNS.join(','), ...rows.map((item) => COLUMNS.map((column) => item[column]).join(','))].join(
    '\n',
  );
}

function jsonl(rows) {
  return rows.map((item) => JSON.stringify(item)).join('\n') + '\n';
}

function fixture(t, { baseline = [], input = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ux-matrix-csv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const baselinePath = join(dir, 'baseline.csv');
  const inputPath = join(dir, 'input.jsonl');
  const outputPath = join(dir, 'output.csv');
  writeFileSync(baselinePath, baselineCsv(baseline) + '\n');
  writeFileSync(inputPath, jsonl(input));
  return { dir, baselinePath, inputPath, outputPath };
}

function parseCsv(text) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field || record.length) {
    record.push(field);
    records.push(record);
  }
  return records;
}

test('сортирует строки baseline в исходном порядке, новые точки — после них детерминированно', (t) => {
  const baseline = [
    baselineLine({ screen: 'zeta', viewport: '1024x768', theme: 'dark' }),
    baselineLine({ screen: 'alpha', viewport: '390x844', theme: 'light' }),
  ];
  const input = [
    row({ screen: 'omega', viewport: '1024x768', theme: 'light' }),
    row({ screen: 'beta', viewport: '390x844', theme: 'dark' }),
    row({ screen: 'alpha', viewport: '390x844', theme: 'light' }),
    row({ screen: 'zeta', viewport: '1024x768', theme: 'dark' }),
  ];
  const paths = fixture(t, { baseline, input });
  const summary = convertMatrixCsv({
    baseline: paths.baselinePath,
    input: paths.inputPath,
    output: paths.outputPath,
  });
  assert.equal(summary.rows, 4);
  assert.equal(summary.baselineMatched, 2);
  assert.equal(summary.baselineMissing, 0);
  assert.equal(summary.added, 2);
  assert.deepEqual(summary.addedByScreen, { beta: 1, omega: 1 });
  const records = parseCsv(readFileSync(paths.outputPath, 'utf8'));
  assert.deepEqual(
    records.slice(1).map(([screen, viewport, theme]) => `${screen}|${viewport}|${theme}`),
    ['zeta|1024x768|dark', 'alpha|390x844|light', 'beta|390x844|dark', 'omega|1024x768|light'],
  );
});

test('экранирует запятые, кавычки и переносы строк', (t) => {
  const baseline = [baselineLine()];
  const tricky = row({
    screen: 'new,"screen"',
    viewport: '1024x768',
    theme: 'dark',
    timeZone: 'line1\nline2',
    density: 'a,b',
    axeRules: 'quote "here"',
  });
  const paths = fixture(t, { baseline, input: [baselineLine(), tricky] });
  convertMatrixCsv({ baseline: paths.baselinePath, input: paths.inputPath, output: paths.outputPath });
  const records = parseCsv(readFileSync(paths.outputPath, 'utf8'));
  assert.deepEqual(records[0], COLUMNS);
  assert.equal(records.length, 3);
  const written = Object.fromEntries(COLUMNS.map((column, index) => [column, records[2][index]]));
  assert.equal(written.screen, 'new,"screen"');
  assert.equal(written.timeZone, 'line1\nline2');
  assert.equal(written.density, 'a,b');
  assert.equal(written.axeRules, 'quote "here"');
  const raw = readFileSync(paths.outputPath, 'utf8');
  assert.ok(raw.includes('"new,""screen"""'));
  assert.ok(raw.includes('"line1\nline2"'));
  assert.ok(raw.includes('"quote ""here"""'));
});

test('отклоняет дубликат точки и не портит существующий вывод', (t) => {
  const paths = fixture(t, {
    baseline: [baselineLine()],
    input: [baselineLine(), row({ viewport: '1024x768' })],
  });
  const duplicate = row({ screen: 'accounts', viewport: '1024x768', theme: 'light' });
  writeFileSync(paths.inputPath, jsonl([baselineLine(), duplicate, duplicate]));
  writeFileSync(paths.outputPath, 'прежний вывод\n');
  assert.throws(
    () =>
      convertMatrixCsv({
        baseline: paths.baselinePath,
        input: paths.inputPath,
        output: paths.outputPath,
      }),
    /Дубликат точки: accounts\|1024x768\|light/u,
  );
  assert.equal(readFileSync(paths.outputPath, 'utf8'), 'прежний вывод\n');
});

test('отклоняет строку без обязательных колонок', (t) => {
  const paths = fixture(t, { baseline: [baselineLine()], input: [baselineLine()] });
  const incomplete = baselineLine();
  delete incomplete.timeZone;
  writeFileSync(paths.inputPath, jsonl([incomplete]));
  assert.throws(
    () =>
      convertMatrixCsv({
        baseline: paths.baselinePath,
        input: paths.inputPath,
        output: paths.outputPath,
      }),
    /не хватает колонок/u,
  );
});

test('отклоняет некорректные значения полей', async (t) => {
  const cases = [
    ['viewport', '1024-768', /Некорректный viewport/u],
    ['theme', 'system', /Некорректная тема/u],
    ['method', 'v3', /Некорректный метод/u],
    ['sha', 'abc123', /Некорректный SHA/u],
    ['takenAtUtc', '22.12.2026 10:00', /Некорректное время/u],
    ['hints', 'maybe', /Некорректные hints/u],
    ['targetStatus', 'warn', /Некорректный targetStatus/u],
    ['height', -1, /Колонка height должна быть неотрицательным целым/u],
    ['overflowX', 1.5, /Колонка overflowX должна быть неотрицательным целым/u],
    ['targets', '10', /Колонка targets должна быть неотрицательным целым/u],
    ['small24', -2, /Колонка small24 должна быть неотрицательным целым/u],
    ['effectiveSmall44', 0.5, /Колонка effectiveSmall44 должна быть неотрицательным целым/u],
    ['spacingReview', -1, /Колонка spacingReview должна быть неотрицательным целым/u],
  ];
  for (const [field, value, pattern] of cases) {
    await t.test(`${field}: ${String(value)}`, (subtest) => {
      const paths = fixture(subtest, {
        baseline: [baselineLine()],
        input: [row({ screen: 'invalid-' + field, [field]: value })],
      });
      assert.throws(
        () =>
          convertMatrixCsv({
            baseline: paths.baselinePath,
            input: paths.inputPath,
            output: paths.outputPath,
          }),
        pattern,
      );
    });
  }
});

test('missing baseline даёт ненулевой код выхода, но записывает корректный вывод', (t) => {
  const baseline = [
    baselineLine({ screen: 'accounts' }),
    baselineLine({ screen: 'history', viewport: '1024x768', theme: 'dark' }),
  ];
  const input = [row({ screen: 'accounts' }), row({ screen: 'new-screen', viewport: '1024x768', theme: 'dark' })];
  const paths = fixture(t, { baseline, input });
  const result = spawnSync(
    process.execPath,
    [scriptPath, '--in', paths.inputPath, '--out', paths.outputPath, '--baseline', paths.baselinePath],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.rows, 2);
  assert.equal(summary.baselineMatched, 1);
  assert.equal(summary.baselineMissing, 1);
  assert.equal(summary.added, 1);
  assert.deepEqual(summary.missing, ['history|1024x768|dark']);
  const records = parseCsv(readFileSync(paths.outputPath, 'utf8'));
  assert.deepEqual(records[0], COLUMNS);
  assert.equal(records.length, 3);
});

test('CLI записывает CSV, печатает JSON-сводку и завершается с кодом 0', (t) => {
  const baseline = [baselineLine()];
  const input = [baselineLine(), row({ screen: 'new-screen', viewport: '1024x768', theme: 'dark' })];
  const paths = fixture(t, { baseline, input });
  const result = spawnSync(
    process.execPath,
    [scriptPath, '--in', paths.inputPath, '--out', paths.outputPath, '--baseline', paths.baselinePath],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.rows, 2);
  assert.equal(summary.baselineMatched, 1);
  assert.equal(summary.baselineMissing, 0);
  assert.equal(summary.added, 1);
  assert.deepEqual(summary.addedByScreen, { 'new-screen': 1 });
  assert.equal(resolve(summary.output), resolve(paths.outputPath));
  const records = parseCsv(readFileSync(paths.outputPath, 'utf8'));
  assert.deepEqual(records[0], COLUMNS);
  assert.equal(records.length, 3);
  assert.ok(readFileSync(paths.outputPath, 'utf8').endsWith('\n'));
});

test('заголовок и структура существующего re-run CSV соответствуют ожидаемым колонкам', () => {
  const csv = readFileSync(new URL('./2026-12-22/re-run-2026-12-22-v2.csv', import.meta.url), 'utf8');
  const records = parseCsv(csv);
  assert.deepEqual(records[0], COLUMNS);
  assert.ok(records.length > 1);
  const seen = new Set();
  for (const record of records.slice(1)) {
    assert.equal(record.length, COLUMNS.length);
    const rowObject = Object.fromEntries(COLUMNS.map((column, index) => [column, record[index]]));
    const key = `${rowObject.screen}|${rowObject.viewport}|${rowObject.theme}`;
    assert.ok(!seen.has(key), `дубликат точки в существующем CSV: ${key}`);
    seen.add(key);
  }
  assert.ok(csv.endsWith('\n'));
});
