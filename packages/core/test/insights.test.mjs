import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../dist/index.js';

const row = (date, expense, extra = {}) => ({
  date,
  expense,
  actual: true,
  kind: 'EXPENSE',
  categoryId: 'food',
  allocations: [],
  ...extra,
});
const budget = { id: 'b', month: '2026-02', categoryId: 'food', amount: '30000' };
const period = { from: '2026-02-01', to: '2026-02-28' };
const read = (rows, budgets = [budget], date = '2026-02-10') => core.expenseInsights(rows, budgets, period, date);

test('равные дни, три полных месяца, разбивка, возврат и исключения', () => {
  const rows = [
    row('2026-02-04', '20001', {
      allocations: [
        { categoryId: 'food', amount: '15001' },
        { categoryId: 'other', amount: '5000' },
      ],
    }),
    row('2026-02-05', '-1001', { kind: 'REFUND' }),
    row('2026-01-22', '9001'),
    row('2026-01-21', '2000'),
    row('2026-02-11', '9999'),
    row('2026-02-02', '100', { actual: false }),
    ...['TRANSFER_OUT', 'ADJUST_DOWN'].map((kind) => row('2026-02-02', '500', { kind })),
  ];
  const result = read(rows);
  assert.equal(result.previousFrom, '2026-01-22');
  assert.deepEqual(result.changes[0], {
    categoryId: 'food',
    current: 15001n,
    previous: 9001n,
    average: 3667n,
    difference: 6000n,
  });
  assert.deepEqual(result.pace, [
    { categoryId: 'food', budget: 30000n, spent: 14000n, forecast: 39200n, exhaustion: '2026-02-22' },
  ]);
  assert.equal(read(rows, [], '2026-03-01').previousFrom, '2026-01-04');
  assert.deepEqual(read([]).pace, []);
  assert.deepEqual(read(rows, [], '2026-01-01').changes, []);
});
test('перенос без пополнения, потолок, возврат и срок копилки', () => {
  const rows = [row('2026-01-01', '5000'), row('2026-02-03', '12000')];
  const jan = { ...budget, month: '2026-01' };
  const pace = (extra) => read(rows, [{ ...jan, ...extra }]).pace;
  assert.deepEqual(pace({ rollover: 'RETURN' }), []);
  assert.equal(pace({ rollover: 'CARRY' })[0].budget, 25000n);
  assert.equal(pace({ rollover: 'CAP', cap: '10000' })[0].exhaustion, '2026-02-03');
  assert.equal(pace({ deadline: '2026-03' })[0].budget, 15000n);
  assert.deepEqual(pace({ deadline: '2026-01' }), []);
  assert.equal(read(rows, [{ ...jan, rollover: 'CARRY' }, budget]).pace[0].budget, 55000n);
});
test('ориентиры ограничены сроком и доступной суммой', () => {
  assert.deepEqual(core.spendingGuide(10001n, '2026-02-01', '2026-02-28', '2026-02-11'), {
    days: 10,
    daily: 1000n,
    weekly: 7000n,
    through: '2026-02-10',
  });
  assert.equal(core.spendingGuide(-1n, '2026-02-01', '2026-02-28').daily, 0n);
  assert.equal(core.spendingGuide(101n, '2026-02-26', '2026-02-28').weekly, 101n);
});

test('после возврата резерв снова доступен, нулевые доли не образуют расходов', () => {
  const purchase = row('2026-02-01', '30000', { id: 'op' });
  const refund = row('2026-02-02', '-30000', { kind: 'REFUND', sourceId: 'op', categoryId: null });
  const rows = [purchase, refund, row('2026-02-03', '0')];
  assert.deepEqual(read(rows).pace, []);
  assert.equal(read([...rows, row('2026-02-04', '100')]).pace[0].exhaustion, null);
  assert.equal(read(rows).changes[0].current, 30000n);
  assert.equal(read([row('2026-02-03', '15', { categoryId: null })]).changes[0].categoryId, null);
});

test('округление прогноза не переносит дату исчерпания за пределы месяца', () => {
  const pace = read([row('2026-02-05', '2')], [{ ...budget, amount: '6' }]).pace[0];
  assert.equal(pace.forecast, 6n);
  assert.equal(pace.exhaustion, null);
});
