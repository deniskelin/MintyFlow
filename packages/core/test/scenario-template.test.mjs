import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeScenarioGap, applyScenario, buildScenarioTemplate, kopeks, project, ZERO } from '../dist/index.js';

const today = '2026-12-01';
const through = '2027-11-30';
const cash = (balance = kopeks(1_200_000n)) => ({
  id: 'a',
  base: 'CASH',
  opening: '2026-12-01',
  balance,
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
  rules: [],
  typeRules: [],
});
const op = (id, extra = {}) => ({
  id,
  kind: 'EXPENSE',
  position: 1n,
  due: '2026-12-12',
  amount: 100000n,
  closed: false,
  payments: [],
  accountId: 'a',
  ...extra,
});
const salary = (extra = {}) =>
  op('salary', {
    kind: 'INCOME',
    due: '2026-12-10',
    amount: kopeks(4_000_000n),
    position: 2n,
    name: 'Зарплата',
    ...extra,
  });
const rent = (extra = {}) =>
  op('rent', {
    kind: 'EXPENSE',
    due: '2026-12-12',
    amount: kopeks(2_500_000n),
    position: 1n,
    name: 'Аренда',
    ...extra,
  });
const names = (operations, changes = []) => {
  const result = {};
  for (const item of operations) if (item.name) result[item.id] = item.name;
  for (const change of changes) if (change.type === 'ADD') result[change.id] = change.name;
  return result;
};
const evaluate = (operations, changes, balance = kopeks(1_200_000n), months = 12) => {
  const baseDays = project([cash(balance)], operations, today, months, today);
  const scenarioOperations = applyScenario(operations, changes, today);
  const scenarioDays = project([cash(balance)], scenarioOperations, today, months, today);
  return {
    baseDays,
    scenarioOperations,
    scenarioDays,
    analysis: analyzeScenarioGap(baseDays, scenarioDays, today, through, names(operations, changes)),
  };
};

test('delay example shifts only the expected income and finds the new gap, minimum and recovery', () => {
  const operations = [salary(), rent()];
  const template = buildScenarioTemplate(
    operations,
    { type: 'DELAY_INCOME', operationId: 'salary', days: 7 },
    today,
  );
  assert.equal(template.ok, true);
  assert.deepEqual(template.changes, [{ type: 'EDIT', operationId: 'salary', date: '2026-12-17' }]);
  assert.deepEqual(template.affected, [
    {
      change: 'SHIFT',
      operationId: 'salary',
      kind: 'INCOME',
      name: 'Зарплата',
      dateBefore: '2026-12-10',
      dateAfter: '2026-12-17',
      amountBefore: 4_000_000n,
      amountAfter: 4_000_000n,
      accountId: 'a',
    },
  ]);
  const { baseDays, scenarioDays, scenarioOperations, analysis } = evaluate(operations, template.changes);
  assert.equal(baseDays[11].close, 2_700_000n);
  assert.equal(scenarioDays[11].close, -1_300_000n);
  assert.equal(scenarioDays[16].close, 2_700_000n);
  assert.equal(scenarioOperations.length, 2);
  assert.deepEqual(analysis, {
    gap: {
      kind: 'NEW',
      date: '2026-12-12',
      shortfall: 1_300_000n,
      baseShortfall: 0n,
      operationId: 'rent',
      operationName: 'Аренда',
    },
    minBalance: -1_300_000n,
    minDate: '2026-12-12',
    recovery: { status: 'RECOVERED', date: '2026-12-17', balance: 2_700_000n },
  });
  assert.equal(template.changes.length, 1);
  assert.equal(operations[0].due, '2026-12-10');
});

test('reduction example keeps twenty percent less income and leaves nineteen thousand after rent', () => {
  const operations = [salary(), rent()];
  const template = buildScenarioTemplate(
    operations,
    { type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 20 },
    today,
  );
  assert.equal(template.ok, true);
  assert.deepEqual(template.changes, [{ type: 'EDIT', operationId: 'salary', amount: kopeks(3_200_000n) }]);
  assert.deepEqual(template.affected, [
    {
      change: 'REDUCE',
      operationId: 'salary',
      kind: 'INCOME',
      name: 'Зарплата',
      dateBefore: '2026-12-10',
      dateAfter: '2026-12-10',
      amountBefore: 4_000_000n,
      amountAfter: 3_200_000n,
      accountId: 'a',
    },
  ]);
  const { scenarioDays, analysis } = evaluate(operations, template.changes);
  assert.equal(scenarioDays[9].close, 4_400_000n);
  assert.equal(scenarioDays[11].close, 1_900_000n);
  assert.equal(analysis.gap, null);
  assert.equal(analysis.recovery, null);
  assert.equal(analysis.minBalance, 1_200_000n);
  assert.equal(analysis.minDate, '2026-12-01');
});

test('reduction rounds the expected part to a kopeck and supports multiple incomes and full cancellation', () => {
  const income = op('salary', {
    kind: 'INCOME',
    due: '2026-12-10',
    amount: kopeks(1_000_001n),
    name: 'Зарплата',
  });
  const rounded = buildScenarioTemplate(
    [income],
    { type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 20 },
    today,
  );
  assert.equal(rounded.ok, true);
  assert.equal(rounded.changes[0].amount, 800_001n);
  const tiny = op('tiny', {
    kind: 'INCOME',
    due: '2026-12-10',
    amount: kopeks(3n),
    name: 'Мизер',
  });
  const half = buildScenarioTemplate([tiny], { type: 'REDUCE_INCOME', operationIds: ['tiny'], percent: 50 }, today);
  assert.equal(half.ok, true);
  assert.equal(half.changes[0].amount, 2n);
  const unchanged = op('one', {
    kind: 'INCOME',
    due: '2026-12-10',
    amount: kopeks(1n),
    name: 'Копейка',
  });
  const skipped = buildScenarioTemplate(
    [unchanged],
    { type: 'REDUCE_INCOME', operationIds: ['one'], percent: 99 },
    today,
  );
  assert.deepEqual(skipped, { ok: true, changes: [], affected: [] });
  const second = op('second', {
    kind: 'INCOME',
    due: '2026-12-15',
    amount: kopeks(500_000n),
    position: 2n,
    name: 'Аванс',
  });
  const many = buildScenarioTemplate(
    [salary(), second],
    { type: 'REDUCE_INCOME', operationIds: ['salary', 'second'], percent: 20 },
    today,
  );
  assert.equal(many.ok, true);
  assert.deepEqual(
    many.affected.map((item) => [item.operationId, item.amountBefore, item.amountAfter]),
    [
      ['salary', 4_000_000n, 3_200_000n],
      ['second', 500_000n, 400_000n],
    ],
  );
  const full = buildScenarioTemplate(
    [salary()],
    { type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 100 },
    today,
  );
  assert.deepEqual(full.changes, [{ type: 'CANCEL', operationId: 'salary' }]);
  assert.equal(full.affected[0].amountAfter, ZERO);
});

test('intraday shortage is reported even when the day ends positive and recovers the same day', () => {
  const operations = [rent(), salary()];
  const template = buildScenarioTemplate(
    operations,
    { type: 'DELAY_INCOME', operationId: 'salary', days: 2 },
    today,
  );
  assert.equal(template.ok, true);
  const { baseDays, scenarioDays, analysis } = evaluate(operations, template.changes);
  assert.equal(baseDays[11].close, 2_700_000n);
  assert.equal(baseDays[11].freeLow, 2_700_000n);
  assert.equal(scenarioDays[11].close, 2_700_000n);
  assert.equal(scenarioDays[11].freeLow, -1_300_000n);
  assert.deepEqual(analysis.gap, {
    kind: 'NEW',
    date: '2026-12-12',
    shortfall: 1_300_000n,
    baseShortfall: 0n,
    operationId: 'rent',
    operationName: 'Аренда',
  });
  assert.deepEqual(analysis.recovery, { status: 'RECOVERED', date: '2026-12-12', balance: 2_700_000n });
  assert.equal(analysis.minBalance, -1_300_000n);
  assert.equal(analysis.minDate, '2026-12-12');
});

test('an existing gap is worsened instead of reported as new and recovery may lie beyond the horizon', () => {
  const operations = [
    rent(),
    op('salary', {
      kind: 'INCOME',
      due: '2026-12-10',
      amount: kopeks(1_000_000n),
      position: 2n,
      name: 'Зарплата',
    }),
  ];
  const template = buildScenarioTemplate(
    operations,
    { type: 'DELAY_INCOME', operationId: 'salary', days: 7 },
    today,
  );
  assert.equal(template.ok, true);
  const { analysis } = evaluate(operations, template.changes, kopeks(200_000n));
  assert.deepEqual(analysis.gap, {
    kind: 'WORSENED',
    date: '2026-12-12',
    shortfall: 2_300_000n,
    baseShortfall: 1_300_000n,
    operationId: 'rent',
    operationName: 'Аренда',
  });
  assert.equal(analysis.minBalance, -2_300_000n);
  assert.deepEqual(analysis.recovery, { status: 'BEYOND_HORIZON' });
});

test('an unchanged original gap is skipped in favor of the first newly worsened day', () => {
  const day = (date, low, close, steps = []) => ({
    date,
    freeLow: kopeks(low),
    close: kopeks(close),
    steps: steps.map(([id, free]) => ({ id, free: kopeks(free) })),
  });
  const base = [
    day('2026-12-01', -500n, -500n, [['rent', -500n]]),
    day('2026-12-02', -500n, -500n, [['rent', -500n]]),
    day('2026-12-03', -500n, 1000n, [['salary', 1000n]]),
  ];
  const scenario = [
    day('2026-12-01', -500n, -500n, [['rent', -500n]]),
    day('2026-12-02', -800n, -800n, [
      ['rent', -800n],
      ['fee', -100n],
    ]),
    day('2026-12-03', -800n, 1000n, [['salary', 1000n]]),
  ];
  const analysis = analyzeScenarioGap(base, scenario, '2026-12-01', '2026-12-03', { rent: 'Аренда' });
  assert.deepEqual(analysis.gap, {
    kind: 'WORSENED',
    date: '2026-12-02',
    shortfall: 800n,
    baseShortfall: 500n,
    operationId: 'rent',
    operationName: 'Аренда',
  });
  assert.equal(analysis.minBalance, -800n);
  assert.equal(analysis.minDate, '2026-12-02');
  assert.deepEqual(analysis.recovery, { status: 'RECOVERED', date: '2026-12-03', balance: 1000n });
});

test('gap analysis handles missing names, gaps at day open and an empty range', () => {
  const day = (date, low, close, steps = []) => ({
    date,
    freeLow: kopeks(low),
    close: kopeks(close),
    steps: steps.map(([id, free]) => ({ id, free: kopeks(free) })),
  });
  const base = [day('2026-12-01', 100n, 100n)];
  const scenario = [day('2026-12-01', -300n, -300n, [['payment', 50n]])];
  const analysis = analyzeScenarioGap(base, scenario, '2026-12-01', '2026-12-01');
  assert.deepEqual(analysis.gap, {
    kind: 'NEW',
    date: '2026-12-01',
    shortfall: 300n,
    baseShortfall: 0n,
    operationId: null,
    operationName: null,
  });
  assert.deepEqual(analysis.recovery, { status: 'BEYOND_HORIZON' });
  assert.throws(() => analyzeScenarioGap(base, scenario, '2026-12-02', '2026-12-03'), RangeError);
});

test('extra expense adds a hypothetical expense only to the scenario', () => {
  const operations = [salary(), rent()];
  const template = buildScenarioTemplate(
    operations,
    {
      type: 'EXTRA_EXPENSE',
      id: 'repair',
      name: 'Ремонт',
      amount: kopeks(1_000_000n),
      date: '2026-12-15',
      accountId: 'a',
    },
    today,
  );
  assert.equal(template.ok, true);
  assert.deepEqual(template.changes, [
    {
      type: 'ADD',
      id: 'repair',
      kind: 'EXPENSE',
      name: 'Ремонт',
      amount: 1_000_000n,
      date: '2026-12-15',
      accountId: 'a',
    },
  ]);
  assert.deepEqual(template.affected, [
    {
      change: 'ADD',
      operationId: 'repair',
      kind: 'EXPENSE',
      name: 'Ремонт',
      dateBefore: null,
      dateAfter: '2026-12-15',
      amountBefore: 0n,
      amountAfter: 1_000_000n,
      accountId: 'a',
    },
  ]);
  const { baseDays, scenarioDays, scenarioOperations, analysis } = evaluate(operations, template.changes);
  assert.equal(operations.length, 2);
  assert.equal(baseDays[14].close, 2_700_000n);
  assert.equal(scenarioDays[14].close, 1_700_000n);
  assert.equal(analysis.gap, null);
  assert.equal(scenarioOperations.length, 3);
  assert.equal(scenarioOperations[2].id, 'repair');
  assert.equal(scenarioOperations[2].kind, 'EXPENSE');
  assert.deepEqual(scenarioOperations[2].payments, []);
});

test('partially received income keeps paid part, series and source operations unchanged', () => {
  const partial = salary({
    amount: kopeks(10_000_000n),
    due: '2026-12-20',
    seriesId: 'series-1',
    payments: [{ accountId: 'a', date: '2026-12-05', amount: kopeks(4_000_000n) }],
  });
  const operations = [partial];
  const delayed = buildScenarioTemplate(
    operations,
    { type: 'DELAY_INCOME', operationId: 'salary', days: 3 },
    today,
  );
  assert.equal(delayed.ok, true);
  assert.equal(delayed.affected[0].amountBefore, 6_000_000n);
  assert.equal(delayed.affected[0].amountAfter, 6_000_000n);
  assert.deepEqual(delayed.changes, [{ type: 'EDIT', operationId: 'salary', date: '2026-12-23' }]);
  const delayedOps = applyScenario(operations, delayed.changes, today);
  assert.equal(delayedOps[0].due, '2026-12-23');
  assert.equal(delayedOps[0].amount, 10_000_000n);
  assert.deepEqual(delayedOps[0].payments, partial.payments);
  assert.equal(delayedOps[0].seriesId, 'series-1');
  assert.equal(partial.due, '2026-12-20');
  assert.equal(partial.amount, 10_000_000n);
  const delayedDays = project([cash()], delayedOps, today, 1, today);
  assert.equal(delayedDays[19].close, 5_200_000n);
  assert.equal(delayedDays[22].close, 11_200_000n);

  const reduced = buildScenarioTemplate(
    operations,
    { type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 25 },
    today,
  );
  assert.equal(reduced.ok, true);
  assert.equal(reduced.affected[0].amountBefore, 6_000_000n);
  assert.equal(reduced.affected[0].amountAfter, 4_500_000n);
  assert.deepEqual(reduced.changes, [{ type: 'EDIT', operationId: 'salary', amount: 4_500_000n }]);
  const reducedOps = applyScenario(operations, reduced.changes, today);
  assert.equal(reducedOps[0].amount, 8_500_000n);
  assert.deepEqual(reducedOps[0].payments, partial.payments);
  assert.equal(reducedOps[0].seriesId, 'series-1');
  assert.equal(partial.amount, 10_000_000n);
  assert.deepEqual(partial.payments, [{ accountId: 'a', date: '2026-12-05', amount: kopeks(4_000_000n) }]);
});

test('missing, ineligible and invalid template inputs return explicit problems without dates', () => {
  const operations = [
    salary(),
    op('expense'),
    op('closed', { kind: 'INCOME', closed: true, name: 'Закрыт' }),
    op('cancelled', { kind: 'INCOME', cancelled: true, name: 'Отменён' }),
    op('grouped', { kind: 'INCOME', group: 'g', name: 'Перевод' }),
    op('paid', {
      kind: 'INCOME',
      amount: kopeks(1_000n),
      payments: [{ accountId: 'a', date: '2026-12-01', amount: kopeks(1_000n) }],
      name: 'Оплачен',
    }),
    op('past', { kind: 'INCOME', due: '2026-11-30', name: 'Прошлый' }),
  ];
  const invalid = [
    [{ type: 'DELAY_INCOME', operationId: 'missing', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'expense', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'closed', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'cancelled', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'grouped', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'paid', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'past', days: 3 }, 'INCOME_NOT_FOUND'],
    [{ type: 'DELAY_INCOME', operationId: 'salary', days: 0 }, 'INVALID_DAYS'],
    [{ type: 'DELAY_INCOME', operationId: 'salary', days: 1.5 }, 'INVALID_DAYS'],
    [{ type: 'DELAY_INCOME', operationId: 'salary', days: 3651 }, 'INVALID_DAYS'],
    [{ type: 'REDUCE_INCOME', operationIds: [], percent: 20 }, 'NO_INCOMES'],
    [{ type: 'REDUCE_INCOME', operationIds: ['salary', 'missing'], percent: 20 }, 'INCOME_NOT_FOUND'],
    [{ type: 'REDUCE_INCOME', operationIds: ['salary', 'salary'], percent: 20 }, null],
    [{ type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 0 }, 'INVALID_PERCENT'],
    [{ type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 101 }, 'INVALID_PERCENT'],
    [{ type: 'REDUCE_INCOME', operationIds: ['salary'], percent: 20.5 }, 'INVALID_PERCENT'],
    [
      {
        type: 'EXTRA_EXPENSE',
        id: 'extra',
        name: 'Ремонт',
        amount: kopeks(0n),
        date: '2026-12-05',
        accountId: 'a',
      },
      'INVALID_AMOUNT',
    ],
    [
      {
        type: 'EXTRA_EXPENSE',
        id: 'extra',
        name: 'Ремонт',
        amount: kopeks(1n),
        date: '2026-11-30',
        accountId: 'a',
      },
      'DATE_IN_PAST',
    ],
    [
      { type: 'EXTRA_EXPENSE', id: 'extra', name: '   ', amount: kopeks(1n), date: '2026-12-05', accountId: 'a' },
      'INVALID_NAME',
    ],
  ];
  for (const [template, problem] of invalid) {
    const result = buildScenarioTemplate(operations, template, today);
    if (problem === null) {
      assert.equal(result.ok, true);
      assert.equal(result.changes.length, 1);
      assert.equal(result.affected.length, 1);
    } else {
      assert.deepEqual(result, { ok: false, problem });
      assert.equal('comparison' in result, false);
    }
  }
  const extra = buildScenarioTemplate(
    operations,
    {
      type: 'EXTRA_EXPENSE',
      id: 'extra',
      name: '  Ремонт  ',
      amount: kopeks(5_000n),
      date: '2026-12-05',
      accountId: null,
    },
    today,
  );
  assert.equal(extra.ok, true);
  assert.equal(extra.changes[0].name, 'Ремонт');
  assert.equal(extra.changes[0].accountId, null);
});
