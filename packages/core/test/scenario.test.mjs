import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyScenario, kopeks } from '../dist/index.js';

const today = '2026-12-12';
const cash = {
  id: 'a',
  base: 'CASH',
  opening: '2026-12-01',
  balance: 10000000n,
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
  rules: [],
  typeRules: [],
};
const op = (id, extra = {}) => ({
  id,
  kind: 'EXPENSE',
  position: 1n,
  due: '2026-12-20',
  amount: 100000n,
  closed: false,
  payments: [],
  accountId: 'a',
  ...extra,
});
const add = (id, date, amount, kind = 'EXPENSE') => ({
  type: 'ADD',
  id,
  kind,
  date,
  amount,
  accountId: 'a',
});

test('adds future operations after existing positions once and ignores past or duplicate additions', () => {
  const base = [op('base', { position: 5n })];
  const changes = [
    add('add1', '2026-12-15', kopeks(5000n)),
    add('add1', '2026-12-16', kopeks(9000n)),
    add('past', '2026-12-11', kopeks(5000n)),
    add('income', '2026-12-18', kopeks(3000n), 'INCOME'),
  ];
  const result = applyScenario(base, changes, today);
  assert.deepEqual(
    result.map((item) => [item.id, item.position, item.kind, item.due, item.amount]),
    [
      ['base', 5n, 'EXPENSE', '2026-12-20', 100000n],
      ['add1', 6n, 'EXPENSE', '2026-12-15', 5000n],
      ['income', 7n, 'INCOME', '2026-12-18', 3000n],
    ],
  );
  assert.equal(base.length, 1);
  assert.deepEqual(result[2].payments, []);
});

test('cancel removes only outstanding amount and keeps actual payments', () => {
  const base = [
    op('partial', {
      amount: 50000n,
      payments: [{ accountId: 'a', date: '2026-12-10', amount: 20000n }],
    }),
    op('clean', { position: 2n }),
  ];
  const result = applyScenario(base, [{ type: 'CANCEL', operationId: 'partial' }], today);
  assert.equal(result[0].cancelled, true);
  assert.equal(result[0].amount, 50000n);
  assert.equal(result[0].payments.length, 1);
});

test('edit sets a new outstanding amount over actual payments and changes the date', () => {
  const base = [
    op('food', {
      amount: 50000n,
      payments: [{ accountId: 'a', date: '2026-12-10', amount: 20000n }],
    }),
    op('rent', { position: 2n, due: '2026-12-15' }),
  ];
  const result = applyScenario(
    base,
    [
      { type: 'EDIT', operationId: 'food', amount: kopeks(10000n), date: '2026-12-25' },
      { type: 'EDIT', operationId: 'rent' },
    ],
    today,
  );
  assert.equal(result[0].amount, 30000n);
  assert.equal(result[0].due, '2026-12-25');
  assert.equal(result[1].amount, 100000n);
  assert.equal(result[1].due, '2026-12-15');
});

test('edit and cancel ignore closed, cancelled, grouped and non-income-expense operations', () => {
  const base = [
    op('closed', { closed: true }),
    op('cancelled', { cancelled: true, position: 2n }),
    op('grouped', { group: 'g', position: 3n }),
    op('transfer', { kind: 'TRANSFER_OUT', position: 4n }),
    op('refund', { kind: 'REFUND', position: 5n }),
  ];
  const edits = applyScenario(
    base,
    base.map((item) => ({ type: 'EDIT', operationId: item.id, amount: kopeks(1n) })),
    today,
  );
  assert.deepEqual(
    edits.map((item) => item.amount),
    base.map((item) => item.amount),
  );
  const cancels = applyScenario(
    base,
    base.map((item) => ({ type: 'CANCEL', operationId: item.id })),
    today,
  );
  assert.deepEqual(cancels, base);
});

test('cancel wins over edit regardless of order', () => {
  const base = [op('one'), op('two', { position: 2n })];
  const changes = [
    { type: 'CANCEL', operationId: 'one' },
    { type: 'EDIT', operationId: 'one', amount: kopeks(1n) },
    { type: 'EDIT', operationId: 'two', amount: kopeks(2n) },
    { type: 'CANCEL', operationId: 'two' },
  ];
  const result = applyScenario(base, changes, today);
  assert.deepEqual(
    result.map((item) => [item.id, item.cancelled, item.amount]),
    [
      ['one', true, 100000n],
      ['two', true, 100000n],
    ],
  );
});

test('edited future operations change the forecast and cancelled ones disappear from it', async () => {
  const { project } = await import('../dist/index.js');
  const base = [
    op('purchase', { amount: kopeks(3_000_000n), due: '2026-12-20', position: 1n }),
    op('subscription', { amount: kopeks(500_000n), due: '2026-12-15', position: 2n }),
  ];
  const scenario = applyScenario(
    base,
    [
      add('trip', '2026-12-22', kopeks(4_000_000n)),
      { type: 'EDIT', operationId: 'purchase', amount: kopeks(2_000_000n) },
      { type: 'CANCEL', operationId: 'subscription' },
    ],
    today,
  );
  const baseDays = project([cash], base, today, 1, today);
  const scenarioDays = project([cash], scenario, today, 1, today);
  assert.equal(baseDays[3].close, 9_500_000n);
  assert.equal(baseDays[8].close, 6_500_000n);
  assert.equal(scenarioDays[3].close, 10_000_000n);
  assert.equal(scenarioDays[8].close, 8_000_000n);
  assert.equal(scenarioDays[10].close, 4_000_000n);
});
