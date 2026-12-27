import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from '../dist/index.js';

test('точные даты черновика упорядочиваются, прогноз охватывает все затронутые месяцы', () => {
  assert.deepEqual(core.normalizeDraft({ mode: 'dates', from: '2026-01-02', to: '2023-02-28' }), {
    ok: true,
    value: { mode: 'dates', from: '2023-02-28', to: '2026-01-02', forecast: { start: '2023-02-01', months: 36 } },
  });
});

test('выбор месяцев раскрывает границы до конца високосного февраля', () => {
  assert.deepEqual(core.normalizeDraft({ mode: 'months', from: '2024-02-13', to: '2023-12-31' }), {
    ok: true,
    value: { mode: 'months', from: '2023-12-01', to: '2024-02-29', forecast: { start: '2023-12-01', months: 3 } },
  });
});

test('черновик не скрывает невозможные даты и превышение лимита', () => {
  for (const [from, to, error] of [
    ['2023-02-29', '2023-03-01', 'invalidDate'],
    ['2023-02-01', '', 'invalidDate'],
    ['2026-01-01', '2023-01-31', 'tooLong'],
  ]) {
    assert.deepEqual(core.normalizeDraft({ mode: 'dates', from, to }), { ok: false, error });
  }
});

test('аналитика принимает точные упорядоченные даты и проверяет границы расчёта', () => {
  const valid = { from: '9996-01-31', to: '9998-12-31', today: '9996-12-31' };
  assert.deepEqual(core.validateAnalytics(valid), { ok: true, value: valid });
  for (const [change, error] of [
    [{ from: '0000-01-01' }, 'invalidDate'],
    [{ to: '9998-02-29' }, 'invalidDate'],
    [{ today: 'bad' }, 'invalidDate'],
    [{ to: '9996-01-30' }, 'reversed'],
    [{ from: '9995-12-31' }, 'tooLong'],
    [{ to: '9999-01-01', from: '9998-12-31' }, 'outOfBounds'],
    [{ today: '9997-01-01' }, 'outOfBounds'],
  ]) {
    assert.deepEqual(core.validateAnalytics({ ...valid, ...change }), { ok: false, error });
  }
});

test('прогноз начинается с первого дня месяца и длится от 1 до 36 месяцев', () => {
  const valid = { start: '9996-12-01', months: 36, today: '9999-12-31' };
  const earliest = { start: '0001-01-01', months: 1, today: '0001-01-01' };
  for (const value of [valid, earliest]) {
    assert.deepEqual(core.validateForecast(value), { ok: true, value });
  }
  for (const [change, error] of [
    [{ start: '2026-13-01' }, 'invalidDate'],
    [{ today: '2026-02-29' }, 'invalidDate'],
    [{ start: '2026-01-02' }, 'notMonthStart'],
    [{ start: '9997-01-01' }, 'outOfBounds'],
    ...[0, 37, 1.5, NaN, '12'].map((months) => [{ months }, 'invalidMonths']),
  ]) {
    assert.deepEqual(core.validateForecast({ ...valid, ...change }), { ok: false, error });
  }
});

test('один день сохраняется и требует один месяц прогноза', () => {
  const draft = { mode: 'dates', from: '2026-12-31', to: '2026-12-31' };
  assert.deepEqual(core.normalizeDraft(draft), {
    ok: true,
    value: { ...draft, forecast: { start: '2026-12-01', months: 1 } },
  });
});
