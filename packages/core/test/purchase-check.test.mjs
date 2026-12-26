import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purchaseCheck, purchaseCheckView, accountId, kopeks, operationId } from '../dist/index.js';

const id = (value) => accountId(value);
const opId = (value) => operationId(value);
const day = (value) => value;
const money = (value) => kopeks(BigInt(value));

function account(overrides = {}) {
  return {
    id: id('a'),
    base: 'DEBIT',
    opening: day('2026-01-01'),
    balance: money(100000),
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
    id: opId('op1'),
    position: 1n,
    kind: 'EXPENSE',
    due: day('2026-12-12'),
    amount: money(10000),
    accountId: id('a'),
    closed: false,
    payments: [],
    ...overrides,
  };
}

const base = {
  today: day('2026-12-12'),
  through: day('2026-12-31'),
  minimum: money(500000),
  price: money(3000000),
  accountId: id('a'),
  categoryId: null,
};

function amount(value) {
  return money(BigInt(value) * 100n);
}

test('example: 40k balance, 5k floor, rent 25k on the 12th and salary 50k on the 15th allows 30k on the 15th after salary', () => {
  const accounts = [account({ balance: amount(40000) })];
  const operations = [
    operation({ id: opId('rent'), position: 1n, due: day('2026-12-12'), amount: amount(25000) }),
    operation({
      id: opId('salary'),
      position: 2n,
      kind: 'INCOME',
      due: day('2026-12-15'),
      amount: amount(50000),
    }),
  ];
  const result = purchaseCheck({ ...base, accounts, operations });
  assert.equal(result.status, 'OK');
  assert.equal(result.complete, true);
  assert.equal(result.reason, null);
  assert.equal(result.nearest.date, '2026-12-15');
  assert.equal(result.nearest.available, true);
  assert.equal(result.nearest.slot, 1);
  assert.equal(result.nearest.afterOperationId, 'salary');
  assert.equal(result.nearest.beforeOperationId, null);
  assert.equal(result.nearest.balanceAfter, amount(35000));
  assert.equal(result.nearest.low, amount(35000));
  assert.equal(result.nearest.lowDate, '2026-12-15');
  assert.deepEqual(result.nearest.condition, { operationId: 'salary', kind: 'INCOME', date: '2026-12-15' });
  assert.deepEqual(result.condition, result.nearest.condition);
  assert.equal(result.earlier.date, '2026-12-14');
  assert.equal(result.earlier.available, false);
  assert.equal(result.earlier.blockers[0].kind, 'PORTFOLIO_GAP');
  assert.equal(result.earlier.blockers[0].purchase, true);
  assert.equal(result.earlier.blockers[0].amount, amount(15000));
  assert.equal(result.earlier.limiting.operationId, 'rent');
  assert.equal(result.earlier.limiting.amount, amount(25000));
  assert.equal(result.limiting, result.earlier.limiting);
});

test('moving salary to the 18th moves the purchase date to the 18th', () => {
  const result = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(40000) })],
    operations: [
      operation({ id: opId('rent'), due: day('2026-12-12'), amount: amount(25000) }),
      operation({
        id: opId('salary'),
        position: 2n,
        kind: 'INCOME',
        due: day('2026-12-18'),
        amount: amount(50000),
      }),
    ],
  });
  assert.equal(result.nearest.date, '2026-12-18');
  assert.equal(result.nearest.condition.operationId, 'salary');
  assert.deepEqual(result.earlier.blockers[0].kind, 'PORTFOLIO_GAP');
});

test('exact equality with the floor and zero account balance is allowed', () => {
  const result = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(10000) })],
    operations: [],
    minimum: amount(5000),
    price: amount(5000),
  });
  assert.equal(result.status, 'OK');
  assert.equal(result.nearest.date, base.today);
  assert.equal(result.nearest.low, amount(5000));
  assert.equal(result.nearest.balanceAfter, amount(5000));
  assert.equal(result.earlier, null);
  assert.equal(result.nearest.condition, null);
  const zero = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(5000) })],
    operations: [],
    minimum: money(0),
    price: amount(5000),
  });
  assert.equal(zero.status, 'OK');
  assert.equal(zero.nearest.low, money(0));
  assert.equal(zero.nearest.balanceAfter, money(0));
});

test('selected account shortfall is reported even when the portfolio total is positive', () => {
  const result = purchaseCheck({
    ...base,
    accounts: [account({ id: id('a'), balance: amount(1000) }), account({ id: id('b'), balance: amount(100000) })],
    operations: [],
    minimum: money(0),
    price: amount(5000),
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.reason, 'NO_SUITABLE_DATE');
  assert.equal(result.nearest, null);
  assert.equal(result.blockers[0].kind, 'ACCOUNT_SHORTFALL');
  assert.equal(result.blockers[0].amount, amount(4000));
  assert.equal(result.blockers[0].purchase, true);
  assert.equal(result.blockers[0].operationId, null);
});

test('no suitable date reports the limiting category and deficits', () => {
  const operations = [
    operation({ id: opId('rent'), due: day('2026-12-12'), amount: amount(25000) }),
    operation({
      id: opId('salary'),
      position: 2n,
      kind: 'INCOME',
      due: day('2026-12-15'),
      amount: amount(50000),
    }),
  ];
  const accounts = [account({ balance: amount(40000) })];
  const below = purchaseCheck({ ...base, accounts, operations, price: amount(60000) + 1n });
  assert.equal(below.status, 'BLOCKED');
  assert.equal(below.blockers[0].kind, 'BELOW_MINIMUM');
  assert.equal(below.blockers[0].amount, money(1));
  assert.equal(below.limiting.operationId, 'rent');
  const gap = purchaseCheck({ ...base, accounts, operations, price: amount(70000) });
  assert.equal(gap.blockers[0].kind, 'PORTFOLIO_GAP');
  assert.equal(gap.blockers[0].amount, amount(5000));
});

test('a purchase inside an envelope reduces account and reserve without reducing free money twice', () => {
  const accounts = [account({ balance: amount(10000) })];
  const envelopes = [
    {
      id: 'env',
      categoryId: 'food',
      from: day('2026-12-01'),
      to: day('2026-12-31'),
      amount: amount(3000),
    },
  ];
  const result = purchaseCheck({
    ...base,
    accounts,
    operations: [],
    envelopes,
    today: day('2026-12-01'),
    minimum: amount(7000),
    price: amount(500),
    categoryId: 'food',
  });
  assert.equal(result.status, 'OK');
  assert.equal(result.nearest.date, '2026-12-01');
  assert.equal(result.nearest.balanceAfter, amount(9500));
  assert.equal(result.nearest.low, amount(7000));
});

test('requested date and comparison variants report availability and best blocked slot', () => {
  const accounts = [account({ balance: amount(40000) })];
  const operations = [
    operation({ id: opId('rent'), due: day('2026-12-12'), amount: amount(25000) }),
    operation({ id: opId('salary'), position: 2n, kind: 'INCOME', due: day('2026-12-15'), amount: amount(50000) }),
  ];
  const input = { ...base, accounts, operations };
  const early = purchaseCheck({ ...input, date: day('2026-12-12') });
  assert.equal(early.nearest.date, '2026-12-15');
  assert.equal(early.requested.date, '2026-12-12');
  assert.equal(early.requested.available, false);
  assert.equal(early.requested.slot, 0);
  assert.equal(early.requested.afterOperationId, null);
  assert.equal(early.requested.beforeOperationId, 'rent');
  assert.equal(early.requested.condition, null);
  assert.equal(early.requested.blockers[0].kind, 'PORTFOLIO_GAP');
  assert.equal(early.requested.limiting.operationId, 'rent');
  const later = purchaseCheck({ ...input, date: day('2026-12-20') });
  assert.equal(later.requested.available, true);
  assert.equal(later.requested.date, '2026-12-20');
  assert.equal(later.requested.slot, 0);
  assert.equal(later.requested.condition, null);
});

test('a purchase before an existing payment is placed in slot zero and keep order', () => {
  const result = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(10000) })],
    operations: [operation({ id: opId('coffee'), due: day('2026-12-12'), amount: amount(2000) })],
    minimum: money(0),
    price: amount(5000),
  });
  assert.equal(result.status, 'OK');
  assert.equal(result.nearest.date, '2026-12-12');
  assert.equal(result.nearest.slot, 0);
  assert.equal(result.nearest.beforeOperationId, 'coffee');
  assert.equal(result.nearest.afterOperationId, null);
  assert.equal(result.nearest.balanceAfter, amount(5000));
  assert.equal(result.nearest.low, amount(3000));
  assert.equal(result.nearest.condition, null);
});

test('same-day income only allows the purchase after the income row', () => {
  const result = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(0) })],
    operations: [operation({ id: opId('salary'), kind: 'INCOME', due: day('2026-12-12'), amount: amount(5000) })],
    minimum: money(0),
    price: amount(4000),
  });
  assert.equal(result.status, 'OK');
  assert.equal(result.nearest.date, '2026-12-12');
  assert.equal(result.nearest.slot, 1);
  assert.equal(result.nearest.afterOperationId, 'salary');
  assert.deepEqual(result.nearest.condition, {
    operationId: 'salary',
    kind: 'INCOME',
    date: '2026-12-12',
  });
});

test('credit limits never increase available own money and credit accounts are rejected', () => {
  const accounts = [
    account({ id: id('debit'), balance: amount(0) }),
    account({
      id: id('card'),
      base: 'CREDIT',
      balance: amount(0),
      limit: amount(100000),
      rules: [{ since: day('2026-01-01'), free: true, savings: false, net: true, creditMode: 'LIMIT' }],
    }),
  ];
  const blocked = purchaseCheck({
    ...base,
    accounts,
    operations: [],
    accountId: id('debit'),
    minimum: money(0),
    price: amount(50000),
  });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.blockers[0].kind, 'PORTFOLIO_GAP');
  const credit = purchaseCheck({
    ...base,
    accounts,
    operations: [],
    accountId: id('card'),
    minimum: money(0),
    price: amount(1000),
  });
  assert.equal(credit.status, 'INVALID');
  assert.equal(credit.reason, 'ACCOUNT_CREDIT');
  assert.equal(credit.nearest, null);
});

test('multiple blocker kinds are reported in priority order with account limiting payment', () => {
  const accounts = [
    account({ id: id('a'), balance: amount(1000) }),
    account({ id: id('b'), balance: amount(10000) }),
  ];
  const operations = [
    operation({
      id: opId('first'),
      position: 1n,
      accountId: id('a'),
      due: day('2026-12-12'),
      amount: amount(1500),
    }),
    operation({
      id: opId('second'),
      position: 2n,
      accountId: id('b'),
      due: day('2026-12-13'),
      amount: amount(10000),
    }),
  ];
  const result = purchaseCheck({
    ...base,
    accounts,
    operations,
    minimum: money(0),
    price: amount(100),
    today: day('2026-12-12'),
  });
  assert.equal(result.status, 'BLOCKED');
  assert.deepEqual(
    result.blockers.map((item) => item.kind),
    ['PORTFOLIO_GAP', 'ACCOUNT_SHORTFALL'],
  );
  assert.equal(result.limiting.operationId, 'second');
  const onlyAccount = purchaseCheck({
    ...base,
    accounts: [account({ id: id('a'), balance: amount(1000) }), account({ id: id('b'), balance: amount(20000) })],
    operations: [operation({ id: opId('first'), accountId: id('a'), due: day('2026-12-12'), amount: amount(600) })],
    minimum: money(0),
    price: amount(500),
  });
  assert.equal(onlyAccount.status, 'BLOCKED');
  assert.equal(onlyAccount.blockers[0].kind, 'ACCOUNT_SHORTFALL');
  assert.equal(onlyAccount.limiting.operationId, 'first');
  assert.equal(onlyAccount.limiting.amount, amount(600));
});

test('incomplete data lists concrete operations and never returns a false yes', () => {
  const accounts = [account({ balance: amount(10000) })];
  const missing = purchaseCheck({
    ...base,
    accounts,
    operations: [operation({ id: opId('no-account'), accountId: null, amount: amount(100) })],
  });
  assert.equal(missing.status, 'INCOMPLETE');
  assert.equal(missing.complete, false);
  assert.equal(missing.reason, 'INCOMPLETE');
  assert.equal(missing.nearest, null);
  assert.deepEqual(missing.issues, [{ operationId: 'no-account', reason: 'MISSING_ACCOUNT' }]);

  const unknown = purchaseCheck({
    ...base,
    accounts,
    operations: [operation({ id: opId('unknown'), accountId: id('other') })],
  });
  assert.deepEqual(unknown.issues, [{ operationId: 'unknown', reason: 'UNKNOWN_ACCOUNT' }]);

  const archived = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(10000), archivedOn: day('2026-12-20') })],
    operations: [operation({ id: opId('late'), due: day('2026-12-21') })],
  });
  assert.deepEqual(archived.issues, [{ operationId: 'late', reason: 'ARCHIVED_ACCOUNT' }]);

  const closed = operation({
    id: opId('paid'),
    accountId: null,
    closed: true,
    payments: [{ accountId: null, date: day('2026-12-10'), amount: amount(100) }],
  });
  const missingPayment = purchaseCheck({ ...base, accounts, operations: [closed] });
  assert.deepEqual(missingPayment.issues, [{ operationId: 'paid', reason: 'MISSING_PAYMENT_ACCOUNT' }]);

  const paymentUnknownArchived = purchaseCheck({
    ...base,
    accounts: [
      account({ balance: amount(10000) }),
      account({ id: id('older'), balance: amount(1000), archivedOn: day('2026-12-01') }),
    ],
    operations: [
      operation({
        id: opId('payment-unknown'),
        closed: true,
        payments: [{ accountId: id('gone'), date: day('2026-12-10'), amount: amount(100) }],
      }),
      operation({
        id: opId('payment-archived'),
        closed: true,
        payments: [{ accountId: id('older'), date: day('2026-12-10'), amount: amount(100) }],
      }),
      operation({
        id: opId('payment-future'),
        closed: true,
        payments: [{ accountId: id('gone'), date: day('2027-01-10'), amount: amount(100) }],
      }),
    ],
  });
  assert.deepEqual(paymentUnknownArchived.issues, [
    { operationId: 'payment-unknown', reason: 'UNKNOWN_ACCOUNT' },
    { operationId: 'payment-archived', reason: 'ARCHIVED_ACCOUNT' },
  ]);

  const overdueIncome = purchaseCheck({
    ...base,
    accounts,
    operations: [operation({ id: opId('old-income'), kind: 'INCOME', accountId: null, due: day('2026-12-01') })],
    price: amount(1000),
  });
  assert.equal(overdueIncome.status, 'OK');
  const overdueExpense = purchaseCheck({
    ...base,
    accounts,
    operations: [operation({ id: opId('old-expense'), accountId: null, due: day('2026-12-01') })],
  });
  assert.deepEqual(overdueExpense.issues, [{ operationId: 'old-expense', reason: 'MISSING_ACCOUNT' }]);
  const future = purchaseCheck({
    ...base,
    accounts,
    operations: [operation({ id: opId('next-year'), due: day('2027-02-01') })],
    price: amount(1000),
  });
  assert.equal(future.status, 'OK');
});

test('invalid inputs, account states and account eligibility', () => {
  const accounts = [account({ balance: amount(10000) })];
  const baseInput = { ...base, accounts, operations: [] };
  assert.equal(purchaseCheck({ ...baseInput, through: day('2026-12-11') }).reason, 'INVALID_RANGE');
  assert.equal(purchaseCheck({ ...baseInput, date: day('2027-01-01') }).reason, 'INVALID_RANGE');
  assert.equal(purchaseCheck({ ...baseInput, price: money(0) }).reason, 'INVALID_PRICE');
  assert.equal(purchaseCheck({ ...baseInput, accountId: id('missing') }).reason, 'ACCOUNT_NOT_FOUND');
  assert.equal(purchaseCheck({ ...baseInput, accounts: [account({ base: 'LOAN' })] }).reason, 'ACCOUNT_NOT_DEBIT');
  assert.equal(
    purchaseCheck({ ...baseInput, accounts: [account({ archivedOn: day('2026-12-12') })] }).reason,
    'ACCOUNT_ARCHIVED',
  );
  assert.equal(
    purchaseCheck({ ...baseInput, accounts: [account({ opening: day('2027-01-01') })] }).reason,
    'ACCOUNT_NOT_OPENED',
  );
  assert.equal(
    purchaseCheck({
      ...baseInput,
      accounts: [account({ base: 'SAVINGS' })],
      price: amount(1000),
      minimum: money(0),
    }).status,
    'OK',
  );
});

test('account opening and archive dates bound candidate moments and the earlier comparison', () => {
  const opening = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(10000), opening: day('2026-12-15') })],
    operations: [],
    price: amount(1000),
    minimum: money(0),
  });
  assert.equal(opening.status, 'OK');
  assert.equal(opening.nearest.date, '2026-12-15');
  assert.equal(opening.earlier, null);
  const expired = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(10000), archivedOn: day('2026-12-20') })],
    operations: [],
    price: amount(20000),
    minimum: money(0),
  });
  assert.equal(expired.status, 'BLOCKED');
  assert.equal(expired.blockers[0].date, '2026-12-19');
  const beforeOpening = purchaseCheck({
    ...base,
    accounts: [account({ balance: amount(10000), opening: day('2026-12-20') })],
    operations: [],
    price: amount(1000),
    minimum: money(0),
    date: day('2026-12-15'),
  });
  assert.equal(beforeOpening.requested, null);
  assert.equal(beforeOpening.nearest.date, '2026-12-20');
});

test('purchase outside an envelope still reduces free money and overspending does not double count', () => {
  const envelopes = [
    { id: 'env', categoryId: 'food', from: day('2026-12-01'), to: day('2026-12-31'), amount: amount(3000) },
  ];
  const accounts = [account({ balance: amount(10000) })];
  const outside = purchaseCheck({
    ...base,
    accounts,
    operations: [],
    envelopes,
    today: day('2026-12-01'),
    minimum: money(0),
    price: amount(500),
    categoryId: 'other',
  });
  assert.equal(outside.nearest.low, amount(6500));
  const insideOverspend = purchaseCheck({
    ...base,
    accounts,
    operations: [
      operation({ id: opId('already'), categoryId: 'food', due: day('2026-12-05'), amount: amount(2500) }),
    ],
    envelopes,
    today: day('2026-12-01'),
    minimum: money(0),
    price: amount(1000),
    categoryId: 'food',
  });
  assert.equal(insideOverspend.status, 'OK');
  assert.equal(insideOverspend.nearest.low, amount(6500));
  assert.equal(insideOverspend.nearest.balanceAfter, amount(9000));
});

test('actual payments today start from the factual balance and overdue expenses stay on the plan', () => {
  const accounts = [account({ balance: amount(10000) })];
  const actual = operation({
    id: opId('actual'),
    due: day('2026-12-10'),
    amount: amount(2000),
    closed: true,
    payments: [{ accountId: id('a'), date: day('2026-12-12'), amount: amount(2000) }],
  });
  const overdue = operation({ id: opId('overdue'), due: day('2026-12-05'), amount: amount(1000) });
  const result = purchaseCheck({
    ...base,
    accounts,
    operations: [actual, overdue],
    minimum: money(0),
    price: amount(6500),
  });
  assert.equal(result.status, 'OK');
  assert.equal(result.nearest.date, '2026-12-12');
  assert.equal(result.nearest.slot, 0);
  assert.equal(result.nearest.balanceAfter, amount(1500));
  assert.equal(result.nearest.low, amount(500));
});

test('before stops the period before the selected income and ignores unknown ids', () => {
  const accounts = [account({ balance: amount(40000) })];
  const operations = [
    operation({ id: opId('rent'), due: day('2026-12-12'), amount: amount(25000) }),
    operation({ id: opId('salary'), position: 2n, kind: 'INCOME', due: day('2026-12-15'), amount: amount(50000) }),
  ];
  const stopped = purchaseCheck({
    ...base,
    accounts,
    operations,
    through: day('2026-12-15'),
    before: opId('salary'),
    price: amount(30000),
  });
  assert.equal(stopped.status, 'BLOCKED');
  assert.equal(stopped.blockers[0].kind, 'PORTFOLIO_GAP');
  const ignored = purchaseCheck({
    ...base,
    accounts,
    operations,
    through: day('2026-12-15'),
    before: opId('missing'),
    price: amount(10000),
  });
  assert.equal(ignored.status, 'OK');
  assert.equal(ignored.nearest.date, '2026-12-12');
});

test('purchaseCheckView serializes money and evaluates envelopes from read models', () => {
  const types = [
    {
      id: 't1',
      name: 'Дебет',
      base: 'DEBIT',
      color: null,
      icon: null,
      rules: [],
      accounts: [
        {
          id: 'a',
          typeId: 't1',
          name: 'Счёт',
          opening: day('2026-12-01'),
          balance: '4000000',
          limit: '0',
          rules: [],
        },
      ],
    },
  ];
  const operations = [
    {
      id: 'rent',
      portfolioId: 'p',
      kind: 'EXPENSE',
      name: 'Аренда',
      comment: '',
      categoryId: null,
      accountId: 'a',
      planned: day('2026-12-12'),
      due: day('2026-12-12'),
      amount: '2500000',
      position: '1',
      closed: false,
      cancelled: false,
      payments: [],
      splits: [],
    },
    {
      id: 'salary',
      portfolioId: 'p',
      kind: 'INCOME',
      name: 'Зарплата',
      comment: '',
      categoryId: null,
      accountId: 'a',
      planned: day('2026-12-15'),
      due: day('2026-12-15'),
      amount: '5000000',
      position: '2',
      closed: false,
      cancelled: false,
      payments: [],
      splits: [],
    },
  ];
  const envelopes = [
    { id: 'env', categoryId: 'food', from: day('2026-12-01'), to: day('2026-12-31'), amount: '300000' },
  ];
  const view = purchaseCheckView(
    types,
    operations,
    '2026-12-12',
    '2026-12-31',
    '500000',
    '3000000',
    'a',
    null,
    '2026-12-15',
    envelopes,
  );
  assert.equal(view.status, 'OK');
  assert.equal(view.price, '3000000');
  assert.equal(view.minimum, '500000');
  assert.equal(view.nearest.date, '2026-12-15');
  assert.equal(view.nearest.balanceAfter, '3500000');
  assert.equal(view.nearest.low, '3200000');
  assert.equal(view.nearest.accountLow, '3500000');
  assert.equal(view.nearest.condition.operationId, 'salary');
  assert.equal(view.requested.available, true);
  assert.equal(view.earlier.available, false);
  assert.equal(typeof view.earlier.blockers[0].amount, 'string');
  assert.equal(view.earlier.limiting.amount, '2500000');
  assert.equal(view.limiting.operationId, 'rent');
  assert.equal(view.blockers.length, 1);
  const blocked = purchaseCheckView(
    types,
    operations,
    '2026-12-12',
    '2026-12-31',
    '500000',
    '7000000',
    'a',
    null,
    undefined,
    envelopes,
  );
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(typeof blocked.blockers[0].amount, 'string');
  assert.equal(typeof blocked.limiting.amount, 'string');
  assert.equal(blocked.nearest, null);
  assert.equal(blocked.requested, null);
  assert.equal(blocked.earlier, null);
  const invalid = purchaseCheckView(types, operations, '2026-12-12', '2026-12-31', '500000', '3000000', 'missing');
  assert.equal(invalid.status, 'INVALID');
  assert.equal(invalid.nearest, null);
  const stopped = purchaseCheckView(
    types,
    operations,
    '2026-12-12',
    '2026-12-15',
    '500000',
    '500000',
    'a',
    null,
    undefined,
    envelopes,
    'salary',
  );
  assert.equal(stopped.status, 'OK');
  assert.equal(stopped.nearest.date, '2026-12-12');
});
