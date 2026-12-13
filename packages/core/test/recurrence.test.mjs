import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workingDate, russianCalendar, occurrences } from '../dist/index.js';
test('published five-day calendars distinguish working Saturdays, holidays and unknown years', () => {
  const rule = { weekend: 'NEXT', calendar: 'RU' };
  for (const year of [2026, 2027]) {
    const rows = occurrences(
      { ...base, ...rule, unit: 'DAY', start: year + '-01-01' },
      year + '-12-31',
      russianCalendar(1),
    );
    assert.equal(rows.filter((r) => r.date === r.scheduled).length, 247);
  }
  assert.equal(workingDate('2027-02-20', rule, russianCalendar(0)).provisional, true);
  assert.deepEqual(workingDate('2027-02-20', rule, russianCalendar(1)), { date: '2027-02-20', provisional: false });
  assert.equal(workingDate('2027-02-22', { ...rule, weekend: 'PREVIOUS' }, russianCalendar(1)).date, '2027-02-20');
});
const start = '2027-01-01',
  end = '2027-03-31';
const base = { start, unit: 'MONTH', interval: 1, days: [31], missing: 'LAST', weekend: 'KEEP', calendar: 'WEEK' };
const dates = (rule, through = end) => occurrences({ ...base, ...rule }, through).map((o) => o.date);
test('month anchors never drift and a missing date may clamp, skip or carry', () => {
  assert.deepEqual(dates({}), ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.deepEqual(dates({ missing: 'SKIP' }), ['2027-01-31', '2027-03-31']);
  assert.deepEqual(dates({ missing: 'CARRY' }), ['2027-01-31', '2027-03-03', '2027-03-31']);
  assert.deepEqual(dates({ unit: 'YEAR', start: '2024-02-29', days: [29] }, '2028-03-01'), [
    '2024-02-29',
    '2025-02-28',
    '2026-02-28',
    '2027-02-28',
    '2028-02-29',
  ]);
  assert.deepEqual(dates({ days: [10, 25], interval: 2, until: '2027-03-10' }), [
    '2027-01-10',
    '2027-01-25',
    '2027-03-10',
  ]);
  assert.deepEqual(dates({ months: [2], days: [1] }), ['2027-02-01']);
  assert.deepEqual(dates({ unit: 'END', offset: 3 }), ['2027-01-28', '2027-02-25', '2027-03-28']);
});
test('ordinal weekdays and weekly intervals use local calendar days without time zone drift', () => {
  assert.deepEqual(dates({ unit: 'NTH', ordinal: 2, weekday: 2 }), ['2027-01-12', '2027-02-09', '2027-03-09']);
  assert.deepEqual(dates({ unit: 'NTH', ordinal: 5, weekday: 5, missing: 'SKIP' }), ['2027-01-29']);
  assert.deepEqual(dates({ unit: 'NTH', ordinal: 5, weekday: 5 }), ['2027-01-29', '2027-02-26', '2027-03-26']);
  assert.deepEqual(dates({ unit: 'NTH', ordinal: -1, weekday: 5 }), ['2027-01-29', '2027-02-26', '2027-03-26']);
  assert.deepEqual(dates({ unit: 'WEEK', weekdays: [1, 4], interval: 2, count: 3 }), [
    '2027-01-11',
    '2027-01-14',
    '2027-01-25',
  ]);
  assert.deepEqual(dates({ unit: 'DAY', interval: 3, count: 2 }), ['2027-01-01', '2027-01-04']);
  assert.deepEqual(dates({ unit: 'DATES', dates: ['2027-01-02', '2027-02-10'] }), ['2027-01-02', '2027-02-10']);
});
test('distinct occurrences survive collisions; holidays fall back to provisional dates', () => {
  const rule = { ...base, unit: 'DAY', start: '2027-01-02', count: 3, weekend: 'NEXT' };
  const three = occurrences(rule, end);
  assert.deepEqual(
    three.map((r) => r.date),
    Array(3).fill('2027-01-04'),
  );
  assert.equal(new Set(three.map((r) => r.slot)).size, 3);
  assert.deepEqual(dates({ ...rule, weekend: 'PREVIOUS' }), ['2027-01-01', '2027-01-01', '2027-01-04']);
  assert.deepEqual(dates({ ...rule, weekend: 'NEAREST' }), ['2027-01-01', '2027-01-04', '2027-01-04']);
  assert.equal(occurrences({ ...rule, calendar: 'RU' }, end)[0].provisional, true);
});
test('calendar shifts follow original slots, including extensions after an absent day', () => {
  const rule = {
    ...base,
    shifts: [
      { from: '2027-02-31', days: 2 },
      { from: '2027-03-31', days: -1 },
    ],
  };
  assert.deepEqual(dates(rule), ['2027-01-31', '2027-03-02', '2027-04-01']);
});
