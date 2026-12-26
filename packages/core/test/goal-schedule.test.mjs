import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalSchedule, accountId, kopeks, operationId } from '../dist/index.js';

const id = (value) => accountId(value);
const opId = (value) => operationId(value);
const day = (value) => value;
const money = (value) => kopeks(BigInt(value));
const rub = (value) => kopeks(BigInt(value) * 100n);

function account(overrides = {}) {
  return {
    id: id('src'),
    base: 'DEBIT',
    opening: day('2026-01-01'),
    balance: money(0),
    limit: money(0),
    overdueExpense: true,
    overdueIncome: false,
    rules: [],
    typeRules: [],
    archivedOn: null,
    ...overrides,
  };
}

function operation(overrides = {}) {
  return {
    id: opId('op'),
    position: 1n,
    kind: 'EXPENSE',
    due: day('2027-01-15'),
    amount: money(0),
    accountId: id('src'),
    closed: false,
    payments: [],
    ...overrides,
  };
}

function salaryEachMonth(throughMonth = 12, startMonth = 1) {
  const months = [];
  for (let month = startMonth; month <= throughMonth; month++) {
    months.push(String(month).padStart(2, '0'));
  }
  let position = 10n;
  return months.flatMap((month) => [
    operation({
      id: opId('salary-' + month),
      position: position++,
      kind: 'INCOME',
      due: day(`2027-${month}-15`),
      amount: rub(20000),
    }),
    operation({
      id: opId('rent-' + month),
      position: position++,
      due: day(`2027-${month}-20`),
      amount: rub(10000),
    }),
  ]);
}

function base(overrides = {}) {
  const accounts = [
    account({ id: id('src'), name: 'Зарплатный', balance: money(0) }),
    account({
      id: id('dst'),
      name: 'Накопительный',
      base: 'SAVINGS',
      balance: money(0),
    }),
  ];
  return {
    accounts,
    operations: [],
    envelopes: [],
    today: day('2027-01-01'),
    horizon: day('2027-12-31'),
    targetAmount: rub(60000),
    targetDate: day('2027-06-30'),
    saved: money(0),
    sourceAccountId: id('src'),
    destinationAccountId: id('dst'),
    minimum: money(0),
    anchor: { kind: 'DAY_OF_MONTH', day: 15 },
    ...overrides,
  };
}

test('example: 60k over 6 months splits into six 10k contributions, month 3 breaks reserve, shortfall 10k and reachable July date', () => {
  const accounts = [
    account({ id: id('src'), balance: money(0) }),
    account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
  ];
  const operations = salaryEachMonth(12).map((op) => (op.kind === 'EXPENSE' && op.due === '2027-03-20' ? op : op));
  // Дополнительный обязательный платёж в третьем месяце после взноса.
  operations.push(
    operation({
      id: opId('extra-march'),
      position: 15n,
      due: day('2027-03-16'),
      amount: rub(10000),
    }),
  );
  const result = goalSchedule(
    base({
      accounts,
      operations,
      anchor: { kind: 'AFTER_INCOME', operationId: opId('salary-01') },
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.complete, true);
  assert.equal(result.contributions.length, 6);
  assert.deepEqual(
    result.contributions.map((item) => item.amount),
    [rub(10000), rub(10000), rub(10000), rub(10000), rub(10000), rub(10000)],
  );
  assert.deepEqual(
    result.contributions.map((item) => item.status),
    ['OK', 'OK', 'PROBLEM', 'OK', 'OK', 'OK'],
  );
  const march = result.contributions[2];
  assert.equal(march.date, '2027-03-15');
  assert.equal(march.amount, rub(10000));
  assert.ok(march.blockers.length > 0);
  assert.equal(march.laterDate, '2027-07-15');
  assert.equal(march.reducedAmount, null);
  assert.ok(march.limiting);
  assert.equal(march.limiting.date, '2027-03-20');
  assert.equal(result.shortfall, rub(10000));
  assert.equal(result.achievableDate, '2027-07-15');
  assert.equal(result.horizonLimited, false);
  assert.equal(result.contributions[0].balanceAfter, rub(10000));
  assert.equal(result.contributions[0].freeAfter, rub(10000));
  assert.equal(result.contributions[0].remainingAfter, rub(50000));
  assert.equal(result.contributions[0].afterOperationId, 'salary-01');
  assert.equal(result.contributions[3].remainingAfter, rub(30000));
  assert.ok(result.limiting);
});

test('already reached goal creates no new contributions', () => {
  const result = goalSchedule(base({ saved: rub(60000) }));
  assert.equal(result.status, 'REACHED');
  assert.deepEqual(result.contributions, []);
  assert.equal(result.shortfall, money(0));
  assert.equal(result.achievableDate, '2027-01-01');
  assert.equal(result.remaining, money(0));
  const over = goalSchedule(base({ saved: rub(70000) }));
  assert.equal(over.status, 'REACHED');
  assert.equal(over.achievableDate, '2027-01-01');
});

test('splitting the remainder distributes kopecks exactly and keeps the sum to the kopeck', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: money(10000),
      targetDate: day('2027-03-31'),
    }),
  );
  assert.equal(result.status, 'OK');
  assert.deepEqual(
    result.contributions.map((item) => item.amount),
    [money(3334), money(3333), money(3333)],
  );
  assert.equal(
    result.contributions.reduce((sum, item) => sum + item.amount, 0n),
    money(10000),
  );
  assert.equal(result.shortfall, money(0));

  const three = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(10000),
      targetDate: day('2027-03-31'),
    }),
  );
  assert.deepEqual(
    three.contributions.map((item) => item.amount),
    [money(333334), money(333333), money(333333)],
  );
  assert.equal(
    three.contributions.reduce((sum, item) => sum + item.amount, 0n),
    rub(10000),
  );
});

test('existing planned contributions and linked transfers are not double counted', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(30000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(30000),
      targetDate: day('2027-02-28'),
      plannedContributions: [{ date: day('2027-02-15'), amount: rub(10000) }],
    }),
  );
  assert.equal(result.status, 'OK');
  assert.equal(result.planned, rub(10000));
  assert.equal(result.remaining, rub(20000));
  assert.deepEqual(
    result.contributions.map((item) => item.amount),
    [rub(10000), rub(10000)],
  );
  assert.equal(result.contributions.reduce((sum, item) => sum + item.amount, 0n) + result.planned, rub(30000));
});

test('account flags are applied to both source and destination', () => {
  const raised = goalSchedule(
    base({
      accounts: [
        account({
          id: id('src'),
          base: 'SAVINGS',
          balance: rub(20000),
          typeRules: [{ since: day('2026-01-01'), free: false, savings: true, net: true }],
        }),
        account({
          id: id('dst'),
          base: 'SAVINGS',
          balance: money(0),
          typeRules: [{ since: day('2026-01-01'), free: false, savings: true, net: true }],
        }),
      ],
      targetAmount: rub(5000),
      targetDate: day('2027-01-31'),
      minimum: money(0),
    }),
  );
  assert.equal(raised.status, 'OK');
  assert.equal(raised.contributions[0].freeAfter, money(0));

  const reduced = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(20000) }),
        account({
          id: id('dst'),
          base: 'SAVINGS',
          balance: money(0),
          rules: [{ since: day('2026-01-01'), free: false, savings: true, net: true }],
        }),
      ],
      targetAmount: rub(5000),
      targetDate: day('2027-01-31'),
      minimum: rub(16000),
    }),
  );
  assert.equal(reduced.status, 'SHORTFALL');
  assert.equal(reduced.contributions[0].status, 'PROBLEM');
  assert.equal(reduced.contributions[0].freeAfter, rub(15000));
  assert.equal(reduced.contributions[0].blockers[0].kind, 'BELOW_MINIMUM');
});

test('contribution after salary respects intraday order, while an earlier slot would break the floor', () => {
  const accounts = [
    account({ id: id('src'), balance: rub(10000) }),
    account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
  ];
  const operations = [
    operation({ id: opId('expense'), position: 1n, due: day('2027-01-15'), amount: rub(10000) }),
    operation({
      id: opId('salary'),
      position: 2n,
      kind: 'INCOME',
      due: day('2027-01-15'),
      amount: rub(10000),
    }),
  ];
  const result = goalSchedule(
    base({
      accounts,
      operations,
      today: day('2027-01-15'),
      horizon: day('2027-01-31'),
      targetAmount: rub(10000),
      targetDate: day('2027-01-15'),
      anchor: { kind: 'AFTER_INCOME', operationId: opId('salary') },
    }),
  );
  assert.equal(result.status, 'OK');
  assert.equal(result.contributions[0].date, '2027-01-15');
  assert.equal(result.contributions[0].slot, 2);
  assert.equal(result.contributions[0].afterOperationId, 'salary');
  assert.equal(result.contributions[0].balanceAfter, money(0));
});

test('envelope reserves reduce available free money without double deduction', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(25000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      envelopes: [
        {
          id: 'env',
          categoryId: 'food',
          from: day('2027-01-01'),
          to: day('2027-01-31'),
          amount: rub(10000),
        },
      ],
      targetAmount: rub(10000),
      targetDate: day('2027-01-31'),
      minimum: money(0),
    }),
  );
  assert.equal(result.status, 'OK');
  assert.equal(result.contributions[0].freeAfter, rub(5000));
});

test('problem contribution offers a reduced amount when partial transfer fits', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(6000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(10000),
      targetDate: day('2027-01-31'),
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.contributions.length, 1);
  assert.equal(result.contributions[0].status, 'PROBLEM');
  assert.equal(result.contributions[0].reducedAmount, rub(6000));
  assert.equal(result.contributions[0].laterDate, null);
  assert.equal(result.shortfall, rub(10000));
  assert.equal(result.achievableDate, null);
  assert.equal(result.horizonLimited, true);
  assert.equal(result.reason, 'HORIZON_LIMITED');
});

test('horizon limited and target in the past are reported explicitly without inventing a date', () => {
  const limited = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(30000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(60000),
      targetDate: day('2027-06-30'),
      horizon: day('2027-06-30'),
    }),
  );
  assert.equal(limited.status, 'SHORTFALL');
  assert.equal(limited.shortfall, rub(30000));
  assert.equal(limited.achievableDate, null);
  assert.equal(limited.horizonLimited, true);

  const past = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(10000),
      targetDate: day('2026-12-31'),
      today: day('2027-01-01'),
      horizon: day('2027-02-28'),
      anchor: { kind: 'DAY_OF_MONTH', day: 15 },
    }),
  );
  assert.equal(past.status, 'SHORTFALL');
  assert.equal(past.contributions.length, 0);
  assert.equal(past.shortfall, rub(10000));
  assert.equal(past.achievableDate, '2027-01-15');
  assert.equal(past.horizonLimited, false);
});

test('invalid requests are classified without throwing', () => {
  const cases = [
    [base({ horizon: day('2026-12-31') }), 'INVALID_RANGE'],
    [base({ targetAmount: money(0) }), 'INVALID_TARGET'],
    [base({ sourceAccountId: id('missing') }), 'ACCOUNT_NOT_FOUND'],
    [base({ destinationAccountId: id('missing') }), 'ACCOUNT_NOT_FOUND'],
    [
      base({
        accounts: [account({ id: id('src'), base: 'CREDIT' }), account({ id: id('dst'), base: 'SAVINGS' })],
      }),
      'ACCOUNT_CREDIT',
    ],
    [
      base({
        accounts: [account({ id: id('src'), base: 'BROKERAGE' }), account({ id: id('dst'), base: 'SAVINGS' })],
      }),
      'ACCOUNT_NOT_DEBIT',
    ],
    [
      base({
        accounts: [
          account({ id: id('src'), archivedOn: day('2026-12-01') }),
          account({ id: id('dst'), base: 'SAVINGS' }),
        ],
      }),
      'ACCOUNT_ARCHIVED',
    ],
    [
      base({
        accounts: [
          account({ id: id('src'), opening: day('2027-02-01') }),
          account({ id: id('dst'), base: 'SAVINGS' }),
        ],
      }),
      'ACCOUNT_NOT_OPENED',
    ],
    [base({ destinationAccountId: id('src') }), 'SAME_ACCOUNT'],
    [
      base({
        accounts: [account({ id: id('src') }), account({ id: id('dst'), base: 'DEBIT' })],
      }),
      'DESTINATION_NOT_SAVINGS',
    ],
    [base({ anchor: { kind: 'DAY_OF_MONTH', day: 0 } }), 'INVALID_ANCHOR'],
    [base({ anchor: { kind: 'AFTER_INCOME' } }), 'INVALID_ANCHOR'],
    [
      base({
        anchor: { kind: 'AFTER_INCOME', operationId: opId('missing') },
      }),
      'INVALID_ANCHOR',
    ],
  ];
  for (const [input, reason] of cases) {
    const result = goalSchedule(input);
    assert.equal(result.status, 'INVALID');
    assert.equal(result.reason, reason);
    assert.equal(result.complete, false);
    assert.deepEqual(result.contributions, []);
    assert.equal(result.achievableDate, null);
  }
});

test('past salary operation and cancelled income are rejected as anchors', () => {
  const operations = [
    operation({
      id: opId('old'),
      kind: 'INCOME',
      due: day('2026-12-15'),
      amount: rub(10000),
    }),
    operation({
      id: opId('cancel'),
      kind: 'INCOME',
      due: day('2027-01-15'),
      amount: rub(10000),
      cancelled: true,
    }),
  ];
  const result = goalSchedule(
    base({
      operations,
      anchor: { kind: 'AFTER_INCOME', operationId: opId('old') },
    }),
  );
  assert.equal(result.status, 'INVALID');
  assert.equal(result.reason, 'INVALID_ANCHOR');
  const auto = goalSchedule(base({ operations, anchor: { kind: 'AFTER_INCOME' } }));
  assert.equal(auto.status, 'INVALID');
  assert.equal(auto.reason, 'INVALID_ANCHOR');
});

test('after-income anchor automatically finds the nearest future income and clamps month end days', () => {
  const operations = [
    operation({
      id: opId('salary-jan'),
      kind: 'INCOME',
      due: day('2027-01-31'),
      amount: rub(50000),
      accountId: id('src'),
    }),
  ];
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(50000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      operations,
      targetAmount: rub(10000),
      targetDate: day('2027-03-31'),
      anchor: { kind: 'AFTER_INCOME' },
    }),
  );
  assert.equal(result.status, 'OK');
  assert.deepEqual(
    result.contributions.map((item) => item.date),
    ['2027-01-31', '2027-02-28', '2027-03-31'],
  );
  assert.equal(result.contributions[0].afterOperationId, 'salary-jan');
});

test('day-of-month clamps short months and skips dates before today and after archive', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(30000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0), archivedOn: day('2027-03-01') }),
      ],
      today: day('2027-01-31'),
      targetAmount: rub(20000),
      targetDate: day('2027-04-30'),
      anchor: { kind: 'DAY_OF_MONTH', day: 31 },
    }),
  );
  assert.equal(result.status, 'OK');
  assert.deepEqual(
    result.contributions.map((item) => item.date),
    ['2027-01-31', '2027-02-28'],
  );
  assert.deepEqual(
    result.contributions.map((item) => item.amount),
    [rub(10000), rub(10000)],
  );
});

test('review: account opening and flags changing over time are respected', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({
          id: id('src'),
          balance: rub(20000),
          rules: [{ since: day('2027-02-01'), free: true, savings: false, net: true }],
          typeRules: [{ since: day('2026-01-01'), free: false, savings: true, net: true }],
        }),
        account({ id: id('cash'), name: 'Наличные', base: 'CASH', balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      operations: [
        operation({
          id: opId('feb-expense'),
          due: day('2027-02-10'),
          amount: rub(3000),
          accountId: id('src'),
        }),
      ],
      targetAmount: rub(20000),
      targetDate: day('2027-02-28'),
      minimum: rub(10000),
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.contributions.length, 2);
  assert.equal(result.contributions[0].status, 'OK');
  assert.equal(result.contributions[0].freeAfter, rub(10000));
  assert.equal(result.contributions[1].status, 'PROBLEM');
  assert.equal(result.contributions[1].freeAfter, rub(7000));
  assert.equal(result.contributions[1].blockers[0].kind, 'ACCOUNT_SHORTFALL');
  assert.equal(result.contributions[1].reducedAmount, rub(7000));
});

test('extra dates add partial feasible amounts on later anchor dates and cover the shortfall', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(1000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      operations: [
        operation({
          id: opId('feb-salary'),
          kind: 'INCOME',
          due: day('2027-02-15'),
          amount: rub(4000),
        }),
        operation({
          id: opId('mar-salary'),
          kind: 'INCOME',
          due: day('2027-03-15'),
          amount: rub(6000),
        }),
      ],
      today: day('2027-01-15'),
      horizon: day('2027-04-30'),
      targetAmount: rub(10000),
      targetDate: day('2027-01-15'),
      minimum: money(0),
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.contributions[0].reducedAmount, rub(1000));
  assert.equal(result.shortfall, rub(10000));
  assert.equal(result.achievableDate, '2027-03-15');
  assert.equal(result.horizonLimited, false);
});

test('unassigned planned operations reduce free money and income ties pick a stable anchor', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      operations: [
        operation({
          id: opId('late-income'),
          position: 5n,
          kind: 'INCOME',
          due: day('2027-01-15'),
          amount: money(0),
        }),
        operation({
          id: opId('early-income'),
          position: 1n,
          kind: 'INCOME',
          due: day('2027-01-15'),
          amount: money(0),
        }),
        operation({
          id: opId('unassigned'),
          kind: 'EXPENSE',
          due: day('2027-01-20'),
          amount: rub(2000),
          accountId: null,
        }),
      ],
      today: day('2027-01-15'),
      horizon: day('2027-01-31'),
      targetAmount: rub(8000),
      targetDate: day('2027-01-15'),
      anchor: { kind: 'AFTER_INCOME' },
    }),
  );
  assert.equal(result.status, 'OK');
  assert.equal(result.contributions[0].freeAfter, rub(2000));
  assert.equal(result.contributions[0].date, '2027-01-15');
});

test('planned contributions covering the target produce no new contributions', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(60000),
      targetDate: day('2027-06-30'),
      plannedContributions: [{ date: day('2027-02-15'), amount: rub(60000) }],
    }),
  );
  assert.equal(result.status, 'OK');
  assert.deepEqual(result.contributions, []);
  assert.equal(result.shortfall, money(0));
  assert.equal(result.achievableDate, '2027-01-01');
});

test('target beyond horizon reports insufficient data', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(10000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(60000),
      targetDate: day('2028-06-30'),
      horizon: day('2027-06-30'),
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.horizonLimited, true);
  assert.equal(result.achievableDate, null);
});

test('tiny remaining amount skips zero contributions and keeps exact sum', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(100) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: money(1),
      targetDate: day('2027-03-31'),
    }),
  );
  assert.equal(result.status, 'OK');
  assert.equal(result.contributions.length, 1);
  assert.equal(result.contributions[0].amount, money(1));
});

test('shortfall without any feasible later amount stays horizon limited', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: money(0) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      targetAmount: rub(10000),
      targetDate: day('2026-12-31'),
      today: day('2027-01-01'),
      horizon: day('2027-03-31'),
      anchor: { kind: 'DAY_OF_MONTH', day: 15 },
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.achievableDate, null);
  assert.equal(result.horizonLimited, true);
});

test('failed early contribution compares later date with accepted later contributions', () => {
  const result = goalSchedule(
    base({
      accounts: [
        account({ id: id('src'), balance: rub(5000) }),
        account({ id: id('dst'), base: 'SAVINGS', balance: money(0) }),
      ],
      operations: [
        operation({
          id: opId('jan-rent'),
          due: day('2027-01-20'),
          amount: rub(1000),
        }),
      ],
      targetAmount: rub(20000),
      targetDate: day('2027-02-28'),
    }),
  );
  assert.equal(result.status, 'SHORTFALL');
  assert.equal(result.contributions[0].status, 'PROBLEM');
});
