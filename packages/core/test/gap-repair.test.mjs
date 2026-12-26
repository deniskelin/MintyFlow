import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairGap, gapRepairToken } from '../dist/index.js';

const TODAY = '2026-12-12';
const THROUGH = '2026-12-31';

function account(id, balance, extra = {}) {
  return {
    id,
    base: 'DEBIT',
    opening: '2026-12-01',
    balance: BigInt(balance),
    limit: 0n,
    overdueExpense: true,
    overdueIncome: false,
    rules: [],
    typeRules: [],
    ...extra,
  };
}

function operation(id, kind, amount, due, accountId, extra = {}) {
  return {
    id,
    kind,
    position: 1n,
    due,
    amount: BigInt(amount),
    accountId,
    closed: false,
    cancelled: false,
    payments: [],
    ...extra,
  };
}

function input(accounts, operations, extra = {}) {
  return {
    accounts,
    operations,
    today: TODAY,
    through: THROUGH,
    minimum: 0n,
    ...extra,
  };
}

test('minimal transfer between two debit accounts covers tomorrow expense and leaves no new deficit', () => {
  const a = account('a', 2000000);
  const b = account('b', 1200000);
  const expenseA = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', {
    position: 1n,
    mandatory: true,
  });
  const expenseB = operation('exp-b', 'EXPENSE', 600000, '2026-12-14', 'b', {
    position: 2n,
    mandatory: true,
  });
  const result = repairGap(input([a, b], [expenseA, expenseB]), { operationId: 'exp-a' });
  assert.equal(result.incomplete, false);
  assert.equal(result.problem.kind, 'ACCOUNT_SHORTFALL');
  assert.equal(result.problem.accountId, 'a');
  assert.equal(result.problem.amount, 500000n);
  const transfer = result.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.resolvesProblem, true);
  assert.equal(transfer.recommended, true);
  assert.deepEqual(transfer.reasons, []);
  assert.equal(transfer.change.type, 'TRANSFER');
  assert.equal(transfer.change.fromAccountId, 'b');
  assert.equal(transfer.change.toAccountId, 'a');
  assert.equal(transfer.change.amount, 500000n);
  assert.equal(transfer.change.date, '2026-12-12');
  assert.equal(transfer.change.fee, 0n);
  assert.equal(transfer.comparison.freeLow, 100000n);
  assert.deepEqual(
    transfer.comparison.accountLows.map((item) => [item.accountId, item.low, item.baselineLow]),
    [
      ['a', 0n, -500000n],
      ['b', 100000n, 600000n],
    ],
  );
  assert.deepEqual(transfer.comparison.newDeficits, []);
  assert.equal(transfer.comparison.recoveryDate, '2026-12-13');
  assert.equal(transfer.comparison.baselineRecoveryDate, null);
  assert.equal(result.explanation, null);
});

test('a transfer that creates a deficit on the source account is shown but not marked as a solution', () => {
  const a = account('a', 2000000);
  const b = account('b', 1200000);
  const expenseA = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const expenseB = operation('exp-b', 'EXPENSE', 900000, '2026-12-14', 'b', { mandatory: true });
  const result = repairGap(input([a, b], [expenseA, expenseB]), { operationId: 'exp-a' });
  const transfer = result.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.change.amount, 500000n);
  assert.equal(transfer.resolvesProblem, false);
  assert.equal(transfer.recommended, false);
  assert.ok(transfer.reasons.includes('NEW_DEFICIT'));
  const bLow = transfer.comparison.accountLows.find((item) => item.accountId === 'b');
  assert.equal(bLow.low, -200000n);
  assert.equal(transfer.comparison.remainingGap, 200000n);
  assert.ok(transfer.comparison.newDeficits.length > 0);
  assert.ok(result.explanation);
});

test('an internal transfer is not presented as a way to fix a whole-portfolio deficit', () => {
  const a = account('a', 2000000);
  const b = account('b', 1000000);
  const expense = operation('exp-a', 'EXPENSE', 3500000, '2026-12-13', 'a', { mandatory: true });
  const result = repairGap(input([a, b], [expense]), { operationId: 'exp-a' });
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(result.problem.amount, 500000n);
  assert.ok(result.options.length > 0);
  for (const option of result.options) {
    assert.equal(option.resolvesProblem, false);
    assert.equal(option.recommended, false);
  }
  const transfer = result.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.ok(transfer.reasons.includes('PORTFOLIO_DEFICIT'));
  assert.equal(result.explanation, 'PORTFOLIO_DEFICIT');
});

test('classified below-minimum warning is yellow and does not pretend a transfer fixes it', () => {
  const a = account('a', 2000000);
  const b = account('b', 1000000);
  const expense = operation('exp-a', 'EXPENSE', 500000, '2026-12-13', 'a');
  const result = repairGap(input([a, b], [expense], { minimum: 3000000n }), { operationId: 'exp-a' });
  assert.equal(result.problem.kind, 'BELOW_MINIMUM');
  assert.equal(result.problem.amount, 500000n);
  assert.equal(
    result.options.some((option) => option.type === 'TRANSFER'),
    false,
  );
  assert.equal(
    result.options.some((option) => option.resolvesProblem),
    false,
  );
  assert.ok(result.explanation);
});

test('transfer on the problem day is ordered before the problem operation', () => {
  const a = account('a', 2000000);
  const b = account('b', 1200000);
  const expense = operation('exp-a', 'EXPENSE', 2500000, TODAY, 'a', { position: 5n, mandatory: true });
  const result = repairGap(input([a, b], [expense]), { operationId: 'exp-a' });
  const transfer = result.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.change.date, TODAY);
  assert.ok(transfer.change.position < 5n);
  assert.equal(transfer.resolvesProblem, true);
});

test('transfer accounts exclude credit, loan, archived and non-free accounts; fee is accounted for', () => {
  const a = account('a', 2000000);
  const credit = account('c', 0, {
    base: 'CREDIT',
    limit: 50000000n,
    rules: [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'LIMIT' }],
  });
  const archived = account('old', 9000000, { archivedOn: '2026-12-10' });
  const closed = account('hidden', 9000000, {
    rules: [{ since: '2026-12-01', free: false, savings: false, net: true }],
  });
  const loan = account('loan', 0, { base: 'LOAN' });
  const expense = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const noSource = repairGap(input([a, credit, archived, closed, loan], [expense]), { operationId: 'exp-a' });
  assert.equal(
    noSource.options.some((option) => option.type === 'TRANSFER'),
    false,
  );
  assert.equal(noSource.explanation, 'NO_OTHER_ACCOUNT');

  const b = account('b', 1200000);
  const expenseB = operation('exp-b', 'EXPENSE', 600000, '2026-12-14', 'b', { mandatory: true });
  const withFee = repairGap(input([a, b], [expense, expenseB], { fee: { fixed: 10000n, basisPoints: 0n } }), {
    operationId: 'exp-a',
  });
  const transfer = withFee.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.change.amount, 500000n);
  assert.equal(transfer.change.fee, 10000n);
  assert.equal(transfer.change.feeAccountId, 'b');
  const bLow = transfer.comparison.accountLows.find((item) => item.accountId === 'b');
  assert.equal(bLow.low, 90000n);
  assert.equal(transfer.resolvesProblem, true);

  const targetFee = repairGap(
    input([a, account('rich', 3000000)], [expense], { fee: { fixed: 10000n, accountId: 'a' } }),
    { operationId: 'exp-a' },
  );
  const target = targetFee.options.find((option) => option.type === 'TRANSFER');
  assert.ok(target);
  assert.equal(target.change.amount, 510000n);
  assert.equal(target.change.fee, 10000n);
  assert.equal(target.change.feeAccountId, 'a');
  assert.equal(target.resolvesProblem, true);
});

test('fee charged to source can make the minimal transfer create a deficit', () => {
  const a = account('a', 2000000);
  const b = account('b', 1100000);
  const expenseA = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const expenseB = operation('exp-b', 'EXPENSE', 600000, '2026-12-14', 'b', { mandatory: true });
  const result = repairGap(input([a, b], [expenseA, expenseB], { fee: { fixed: 10000n } }), {
    operationId: 'exp-a',
  });
  const transfer = result.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.resolvesProblem, false);
  assert.ok(transfer.reasons.includes('NEW_DEFICIT'));
  assert.equal(transfer.comparison.accountLows.find((item) => item.accountId === 'b').low, -10000n);
});

test('flexible expense: reduce amount, move to a resolving date, and reorder within the day', () => {
  const a = account('a', 10000000);
  const mandatory = operation('rent', 'EXPENSE', 8000000, '2026-12-14', 'a', {
    position: 1n,
    mandatory: true,
  });
  const flexible = operation('shop', 'EXPENSE', 3000000, '2026-12-13', 'a', { position: 2n });
  const result = repairGap(input([a], [flexible, mandatory]), { operationId: 'rent' });
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(result.problem.amount, 1000000n);
  assert.equal(
    result.options.some((option) => option.change.operationId === 'rent'),
    false,
  );
  const reduce = result.options.find((option) => option.type === 'REDUCE' && option.change.operationId === 'shop');
  assert.ok(reduce);
  assert.equal(reduce.change.amount, 2000000n);
  assert.equal(reduce.change.previousAmount, 3000000n);
  assert.equal(reduce.resolvesProblem, true);
  assert.equal(reduce.recommended, true);
  const move = result.options.find((option) => option.type === 'MOVE' && option.change.operationId === 'shop');
  assert.equal(move, undefined, 'moving before the mandatory payment would keep the deficit');

  const withIncome = repairGap(
    input(
      [account('a', 10000000)],
      [
        operation('shop', 'EXPENSE', 11000000, '2026-12-13', 'a', { position: 1n }),
        operation('salary', 'INCOME', 5000000, '2026-12-15', 'a', { position: 2n }),
      ],
    ),
    { operationId: 'shop' },
  );
  const moveResolved = withIncome.options.find(
    (option) => option.type === 'MOVE' && option.change.operationId === 'shop',
  );
  assert.ok(moveResolved);
  assert.equal(moveResolved.change.to, '2026-12-16');
  assert.equal(moveResolved.change.scope, 'SINGLE');
  assert.equal(moveResolved.resolvesProblem, true);

  const intraday = repairGap(
    input(
      [account('a', 1000000)],
      [
        operation('shop', 'EXPENSE', 3000000, TODAY, 'a', { position: 1n }),
        operation('salary', 'INCOME', 3000000, TODAY, 'a', { position: 2n }),
      ],
    ),
    { operationId: 'shop' },
  );
  const reorder = intraday.options.find((option) => option.type === 'REORDER');
  assert.ok(reorder);
  assert.equal(reorder.change.operationId, 'shop');
  assert.equal(reorder.change.otherId, 'salary');
  assert.equal(reorder.resolvesProblem, true);
  assert.equal(reorder.comparison.freeLow, 1000000n);
});

test('partially paid flexible expense keeps confirmed payments and only changes the outstanding amount', () => {
  const a = account('a', 8000000);
  const paid = operation('shop', 'EXPENSE', 10000000, '2026-12-13', 'a', {
    position: 1n,
    payments: [{ accountId: 'a', date: TODAY, amount: 4000000n }],
  });
  const result = repairGap(input([a], [paid]), { operationId: 'shop' });
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(result.problem.amount, 2000000n);
  const reduce = result.options.find((option) => option.type === 'REDUCE');
  assert.ok(reduce);
  assert.equal(reduce.change.amount, 8000000n);
  assert.equal(reduce.resolvesProblem, true);
  const move = result.options.find((option) => option.type === 'MOVE');
  assert.equal(move, undefined);
});

test('dependent and mandatory operations are not offered for reorder, move or reduction', () => {
  const a = account('a', 1000000);
  const grouped = operation('group-out', 'TRANSFER_OUT', 3000000, TODAY, 'a', {
    position: 1n,
    group: 'pair',
  });
  const other = operation('income', 'INCOME', 3000000, TODAY, 'a', { position: 2n, kind: 'INCOME' });
  const result = repairGap(input([a], [grouped, other]), { operationId: 'group-out' });
  assert.equal(
    result.options.some((option) => option.type === 'REORDER'),
    false,
  );
  assert.equal(
    result.options.some((option) => option.type === 'REDUCE'),
    false,
  );
  const mandatory = repairGap(
    input([account('a', 1000000)], [operation('rent', 'EXPENSE', 3000000, TODAY, 'a', { mandatory: true })]),
    { operationId: 'rent' },
  );
  assert.equal(mandatory.options.length, 0);
  assert.ok(mandatory.explanation);
});

test('December linked repayment and withdrawal moved by one day preserve the 50 000 ruble gap', () => {
  const cash = account('cash', 30000000, { base: 'DEBIT' });
  const card1 = account('card1', -26000000, {
    base: 'CREDIT',
    limit: 30000000n,
    rules: [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'OWN' }],
  });
  const card = account('card2', -20000000, {
    base: 'CREDIT',
    limit: 30000000n,
    rules: [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'OWN' }],
  });
  const operations = [
    operation('salary', 'INCOME', 16000000, '2026-12-10', 'cash', {
      position: 1n,
      closed: true,
      payments: [{ accountId: 'cash', date: '2026-12-10', amount: 16000000n }],
    }),
    operation('food', 'EXPENSE', 5000000, '2026-12-10', 'cash', {
      position: 2n,
      closed: true,
      mandatory: true,
      payments: [{ accountId: 'cash', date: '2026-12-10', amount: 5000000n }],
    }),
    operation('repay1-out', 'TRANSFER_OUT', 26000000, '2026-12-11', 'cash', {
      position: 3n,
      group: 'repay1',
      transfer: 'REPAY',
      closed: true,
      payments: [{ accountId: 'cash', date: '2026-12-11', amount: 26000000n }],
    }),
    operation('repay1-in', 'TRANSFER_IN', 26000000, '2026-12-11', 'card1', {
      position: 3n,
      group: 'repay1',
      transfer: 'REPAY',
      closed: true,
      payments: [{ accountId: 'card1', date: '2026-12-11', amount: 26000000n }],
    }),
    operation('repay-out', 'TRANSFER_OUT', 20000000, '2026-12-13', 'cash', {
      position: 3n,
      group: 'repay',
      transfer: 'REPAY',
    }),
    operation('repay-in', 'TRANSFER_IN', 20000000, '2026-12-13', 'card2', {
      position: 3n,
      group: 'repay',
      transfer: 'REPAY',
    }),
    operation('draw-out', 'TRANSFER_OUT', 10000000, '2026-12-13', 'card2', {
      position: 4n,
      group: 'draw',
      transfer: 'WITHDRAW',
      creditKey: 'card2:draw/repay',
    }),
    operation('draw-in', 'TRANSFER_IN', 10000000, '2026-12-13', 'cash', {
      position: 4n,
      group: 'draw',
      transfer: 'WITHDRAW',
    }),
  ];
  const result = repairGap(input([cash, card1, card], operations), { operationId: 'repay-out' });
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(result.problem.amount, 5000000n);
  assert.equal(result.baseline.freeLow, -5000000n);
  const move = result.options.find((option) => option.type === 'MOVE' && option.change.operationId === 'repay-out');
  assert.ok(move);
  assert.equal(move.change.from, '2026-12-13');
  assert.equal(move.change.to, '2026-12-14');
  assert.deepEqual([...move.change.operationIds].sort(), ['draw-in', 'draw-out', 'repay-in', 'repay-out']);
  assert.equal(move.resolvesProblem, false);
  assert.equal(move.recommended, false);
  assert.ok(move.reasons.includes('DEFICIT_PRESERVED'));
  assert.equal(move.comparison.freeLow, -5000000n);
  assert.equal(move.comparison.remainingGap, 5000000n);
  assert.equal(move.comparison.recoveryDate, '2026-12-14');
  assert.equal(move.comparison.baselineRecoveryDate, '2026-12-13');
  assert.ok(move.comparison.newDeficits.length > 0);
  assert.ok(result.explanation);
});

test('unknown, missing and archived accounts of significant operations mark the result incomplete', () => {
  const a = account('a', 5000000);
  const archived = account('old', 1000000, { archivedOn: '2026-12-10' });
  const operations = [
    operation('unknown', 'EXPENSE', 6000000, '2026-12-13', 'missing', { mandatory: true }),
    operation('missing-account', 'EXPENSE', 1000000, '2026-12-14', null, { mandatory: true }),
    operation('archived', 'EXPENSE', 1000000, '2026-12-15', 'old', { mandatory: true }),
    operation('closed', 'EXPENSE', 9000000, '2026-12-13', 'missing2', { closed: true }),
  ];
  const result = repairGap(input([a, archived], operations), { operationId: 'unknown' });
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.issues.map((issue) => [issue.code, issue.operationId]).sort(), [
    ['ARCHIVED_ACCOUNT', 'archived'],
    ['MISSING_ACCOUNT', 'missing-account'],
    ['UNKNOWN_ACCOUNT', 'unknown'],
  ]);
  assert.ok(result.explanation);
});

test('without focus the first problem is classified and token is stable and sensitive to plan changes', () => {
  const a = account('a', 2000000);
  const b = account('b', 1200000);
  const expense = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const data = input([a, b], [expense]);
  const result = repairGap(data);
  assert.equal(result.problem.operationId, 'exp-a');
  assert.equal(typeof result.token, 'string');
  assert.equal(result.token, gapRepairToken(data));
  const changed = repairGap(input([a, b], [{ ...expense, amount: 2600000n }]));
  assert.notEqual(changed.token, result.token);
  const clean = repairGap(
    input([account('a', 9000000)], [operation('exp-a', 'EXPENSE', 1000000, '2026-12-13', 'a')]),
  );
  assert.equal(clean.problem, null);
  assert.equal(clean.options.length, 0);
  assert.equal(clean.explanation, null);
});

test('operation without problem returns null options and no explanation', () => {
  const a = account('a', 5000000);
  const result = repairGap(input([a], [operation('small', 'EXPENSE', 1000000, '2026-12-13', 'a')]), {
    operationId: 'small',
  });
  assert.equal(result.problem, null);
  assert.deepEqual(result.options, []);
  assert.equal(result.explanation, null);
});

test('envelope reserve is taken into account and never subtracted twice', () => {
  const a = account('a', 5000000);
  const categoryId = 'food';
  const expense = operation('shop', 'EXPENSE', 1000000, '2026-12-13', 'a', {
    categoryId,
    mandatory: true,
  });
  const envelope = { id: 'env', categoryId, from: '2026-12-01', to: '2026-12-31', amount: 2000000n };
  const result = repairGap(input([a], [expense], { envelopes: [envelope], minimum: 3500000n }), {
    operationId: 'shop',
  });
  assert.equal(result.problem.kind, 'BELOW_MINIMUM');
  assert.equal(result.baseline.freeLow, 3000000n);
});

test('opening gaps without operations and focus by date cover classification branches', () => {
  const negative = repairGap(input([account('a', -100000)], []));
  assert.equal(negative.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(negative.problem.operationId, null);
  assert.equal(negative.problem.amount, 100000n);
  const below = repairGap(input([account('a', 100000)], [], { minimum: 500000n }));
  assert.equal(below.problem.kind, 'BELOW_MINIMUM');
  assert.equal(below.problem.amount, 400000n);

  const dateGap = repairGap(input([account('a', -100000)], []), { date: TODAY });
  assert.equal(dateGap.problem.kind, 'PORTFOLIO_GAP');
  const dateBelow = repairGap(input([account('a', 100000)], [], { minimum: 500000n }), { date: TODAY });
  assert.equal(dateBelow.problem.kind, 'BELOW_MINIMUM');
  const empty = repairGap(input([account('a', 100000)], [], { minimum: 50000n }), { date: TODAY });
  assert.equal(empty.problem, null);
  const outside = repairGap(input([account('a', 100000)], [], { minimum: 5000000n }), { date: '2026-12-11' });
  assert.equal(outside.problem, null);

  const a = account('a', 2000000);
  const b = account('b', 1200000);
  const expense = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const byDate = repairGap(input([a, b], [expense]), { date: '2026-12-13' });
  assert.equal(byDate.problem.kind, 'ACCOUNT_SHORTFALL');
  assert.equal(byDate.problem.operationId, 'exp-a');
  const cleanDay = repairGap(input([a, b], [operation('small', 'INCOME', 100000, '2026-12-13', 'a')]), {
    date: '2026-12-13',
  });
  assert.equal(cleanDay.problem, null);

  const unassigned = operation('no-account', 'EXPENSE', 4000000, '2026-12-13', null, {
    mandatory: true,
  });
  const byDateWithoutAccount = repairGap(input([account('a', 1000000)], [unassigned]), {
    date: '2026-12-13',
  });
  assert.equal(byDateWithoutAccount.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(byDateWithoutAccount.incomplete, true);
});

test('below-minimum problem caused by account shortfall stays unresolved after transfer, and target fee with rate works', () => {
  const a = account('a', 2000000);
  const b = account('b', 1000000);
  const expense = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const result = repairGap(input([a, b], [expense], { minimum: 4000000n }), { operationId: 'exp-a' });
  assert.equal(result.problem.kind, 'ACCOUNT_SHORTFALL');
  const transfer = result.options.find((option) => option.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.resolvesProblem, false);
  assert.ok(transfer.reasons.includes('UNRESOLVED'));

  const rich = account('rich', 3000000);
  const withRate = repairGap(
    input([a, rich], [expense], { fee: { fixed: 0n, basisPoints: 1000n, accountId: 'a' } }),
    { operationId: 'exp-a' },
  );
  const option = withRate.options.find((item) => item.type === 'TRANSFER');
  assert.ok(option);
  assert.ok(option.change.amount > 500000n);
  assert.equal(option.resolvesProblem, true);
});

test('invalid fee account and unavailable account are handled safely', () => {
  const a = account('a', 2000000);
  const b = account('b', 1200000);
  const future = account('future', 1000000, { opening: '2026-12-20' });
  const expense = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const invalidFee = repairGap(input([a, b], [expense], { fee: { fixed: 10000n, accountId: 'missing' } }), {
    operationId: 'exp-a',
  });
  assert.equal(
    invalidFee.options.some((item) => item.type === 'TRANSFER'),
    false,
  );

  const futureOp = operation('future-op', 'EXPENSE', 100000, '2026-12-13', 'future', { mandatory: true });
  const withFuture = repairGap(input([a, future], [expense, futureOp]), { operationId: 'exp-a' });
  assert.ok(
    withFuture.issues.some((issue) => issue.code === 'UNAVAILABLE_ACCOUNT' && issue.operationId === 'future-op'),
  );
  const named = repairGap(
    input(
      [a],
      [
        operation('unknown', 'EXPENSE', 100000, '2026-12-13', 'missing', { mandatory: true, name: 'Платёж' }),
        operation('no-acc', 'EXPENSE', 100000, '2026-12-13', null, { mandatory: true, name: 'Без счёта' }),
      ],
    ),
  );
  assert.equal(named.incomplete, true);
});

test('series with confirmed payment, over-large reduction and three-operation reorder are handled', () => {
  const a = account('a', 8000000);
  const paid = operation('shop', 'EXPENSE', 10000000, '2026-12-13', 'a', {
    position: 1n,
    seriesId: 'series-1',
    payments: [{ accountId: 'a', date: TODAY, amount: 4000000n }],
  });
  const seriesResult = repairGap(input([a], [paid]), { operationId: 'shop' });
  assert.equal(
    seriesResult.options.some((option) => option.type === 'REDUCE'),
    false,
  );
  assert.equal(
    seriesResult.options.some((option) => option.type === 'MOVE'),
    false,
  );

  const big = repairGap(
    input(
      [account('low', 100000)],
      [
        operation('shop', 'EXPENSE', 1000000, TODAY, 'a', { position: 1n }),
        operation('salary', 'INCOME', 3000000, TODAY, 'a', { position: 2n }),
        operation('other', 'INCOME', 100000, TODAY, 'a', { position: 3n }),
      ],
    ),
    { operationId: 'shop' },
  );
  const reorder = big.options.find((option) => option.type === 'REORDER');
  assert.ok(reorder);
  assert.equal(reorder.resolvesProblem, true);
});

test('opening deficit still evaluates flexible changes without a focused operation', () => {
  const a = account('a', -100000);
  const ops = [
    operation('shop', 'EXPENSE', 100000, TODAY, 'a', { position: 1n }),
    operation('income', 'INCOME', 50000, TODAY, 'a', { position: 2n }),
  ];
  const result = repairGap(input([a], ops));
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
});

test('token covers date, missing and extra fields and sorted envelopes', () => {
  const a = account('a', 1000000);
  a.extra = undefined;
  const op = {
    ...operation('shop', 'EXPENSE', 100000, TODAY, 'a'),
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ignored: undefined,
  };
  const envelopes = [
    { id: 'b', categoryId: 'x', from: '2026-12-01', to: '2026-12-31', amount: 100n },
    { id: 'a', categoryId: 'x', from: '2026-12-01', to: '2026-12-31', amount: 200n },
  ];
  const first = gapRepairToken(input([a], [op], { envelopes }));
  const second = gapRepairToken(input([a], [op], { envelopes: [...envelopes].reverse() }));
  assert.equal(first, second);
  const withFee = gapRepairToken(
    input([a], [op], { fee: { fixed: 100n, basisPoints: 10n, accountId: 'a' }, minimum: 100n }),
  );
  assert.notEqual(withFee, first);
});

test('default minimum, overdue operations and excluded overdue income are handled', () => {
  const a = account('a', 1000000);
  const data = input([a], [operation('shop', 'EXPENSE', 3000000, '2026-12-10', 'a')]);
  delete data.minimum;
  const result = repairGap(data, { operationId: 'shop' });
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(result.problem.date, TODAY);

  const lateIncome = operation('late-inc', 'INCOME', 100000, '2026-12-10', 'a');
  const excluded = repairGap(input([a], [lateIncome]), { operationId: 'late-inc' });
  assert.equal(excluded.problem, null);

  const pastActual = operation('past', 'EXPENSE', 100, '2026-12-05', 'a', {
    closed: true,
    payments: [{ accountId: 'a', date: '2026-12-05', amount: 100n }],
  });
  assert.equal(repairGap(input([a], [pastActual])).problem, null);
});

test('issues skip cancelled, suspended, settled and out-of-period operations', () => {
  const a = account('a', 1000000);
  const ops = [
    operation('cancelled', 'EXPENSE', 100, TODAY, null, { cancelled: true }),
    operation('suspended', 'EXPENSE', 100, TODAY, null, { suspended: true }),
    operation('settled', 'EXPENSE', 100, TODAY, null, {
      payments: [{ accountId: 'a', date: TODAY, amount: 100n }],
    }),
    operation('later', 'EXPENSE', 100, '2027-01-05', null),
  ];
  const result = repairGap(input([a], ops), { operationId: 'settled' });
  assert.equal(result.incomplete, false);
});

test('focus edge cases: unknown operation, closed operation, actual payment row, and date without matching operation', () => {
  const a = account('a', 1000000);
  assert.equal(repairGap(input([a], []), { operationId: 'missing' }).problem, null);
  const closed = operation('closed', 'EXPENSE', 100, TODAY, 'a', { closed: true });
  assert.equal(repairGap(input([a], [closed]), { operationId: 'closed' }).problem, null);

  const actual = operation('actual', 'EXPENSE', 2000000, TODAY, 'a', {
    closed: true,
    payments: [{ accountId: 'a', date: TODAY, amount: 2000000n }],
  });
  const actualResult = repairGap(input([a], [actual]), { operationId: 'actual' });
  assert.equal(actualResult.problem.kind, 'PORTFOLIO_GAP');

  const future = operation('future', 'EXPENSE', 500000, '2026-12-13', 'a', { mandatory: true });
  assert.equal(repairGap(input([a], [future]), { date: TODAY }).problem, null);

  const b = account('b', 1200000);
  const withGroup = operation('exp-a', 'EXPENSE', 2500000, '2026-12-13', 'a', {
    mandatory: true,
    group: 'g',
  });
  const groupLeg = operation('leg', 'TRANSFER_IN', 2500000, '2026-12-13', 'b', { group: 'g' });
  const legFocus = repairGap(input([a, b], [withGroup, groupLeg]), { operationId: 'leg' });
  assert.equal(legFocus.problem.kind, 'ACCOUNT_SHORTFALL');
});

test('non-free target, invalid target fee and different portfolios are excluded from transfer options', () => {
  const closedTarget = account('a', 0, {
    rules: [{ since: '2026-12-01', free: false, savings: false, net: true }],
  });
  const b = account('b', 1000000);
  const expense = operation('exp-a', 'EXPENSE', 500000, TODAY, 'a', { mandatory: true });
  const nonFree = repairGap(input([closedTarget, b], [expense]), { operationId: 'exp-a' });
  assert.equal(
    nonFree.options.some((option) => option.type === 'TRANSFER'),
    false,
  );

  const normal = account('a', 2000000);
  const rich = account('rich', 3000000);
  const feeExpense = operation('fee-exp', 'EXPENSE', 2500000, '2026-12-13', 'a', { mandatory: true });
  const impossibleFee = repairGap(
    input([normal, rich], [feeExpense], { fee: { basisPoints: 10000n, accountId: 'a' } }),
    { operationId: 'fee-exp' },
  );
  assert.equal(
    impossibleFee.options.some((option) => option.type === 'TRANSFER'),
    false,
  );

  const p1 = account('p1a', 2000000, { portfolioId: 'one' });
  const p1Source = account('p1b', 1200000, { portfolioId: 'one' });
  const p2Source = account('p2b', 5000000, { portfolioId: 'two' });
  const same = repairGap(
    input([p1, p1Source], [operation('same', 'EXPENSE', 2500000, '2026-12-13', 'p1a', { mandatory: true })]),
    { operationId: 'same' },
  );
  assert.equal(
    same.options.some((option) => option.type === 'TRANSFER' && option.resolvesProblem),
    true,
  );
  const otherPortfolio = repairGap(
    input([p1, p2Source], [operation('other', 'EXPENSE', 2500000, '2026-12-13', 'p1a', { mandatory: true })]),
    { operationId: 'other' },
  );
  assert.equal(
    otherPortfolio.options.some((option) => option.type === 'TRANSFER'),
    false,
  );
});

test('reduction clamps to paid amount and move respects period boundaries including a distant through date', () => {
  const a = account('a', 0);
  const paid = operation('shop', 'EXPENSE', 2000000, '2026-12-13', 'a', {
    payments: [{ accountId: 'a', date: TODAY, amount: 1000000n }],
  });
  const clamped = repairGap(input([a], [paid]), { operationId: 'shop' });
  assert.equal(clamped.problem.kind, 'PORTFOLIO_GAP');

  const short = repairGap(
    input([account('a', 1000000)], [operation('shop', 'EXPENSE', 2000000, TODAY, 'a')], {
      through: TODAY,
    }),
    { operationId: 'shop' },
  );
  assert.equal(
    short.options.some((option) => option.type === 'REDUCE' && option.resolvesProblem),
    true,
  );

  const distant = repairGap(
    input(
      [account('a', 1000000)],
      [
        operation('shop', 'EXPENSE', 2000000, TODAY, 'a', { position: 2n }),
        operation('salary', 'INCOME', 10000000, '2027-02-01', 'a', { position: 1n }),
      ],
      { through: '2027-03-31' },
    ),
    { operationId: 'shop' },
  );
  const move = distant.options.find((option) => option.type === 'MOVE');
  assert.ok(move);
  assert.equal(move.change.to, '2027-03-31');
  assert.equal(move.resolvesProblem, true);
});

test('linked move edge cases: credit-key focus, non-linked credit key, overdue group and period end', () => {
  const base = () => {
    const cash = account('cash', 15000000);
    const card = account('card2', -20000000, {
      base: 'CREDIT',
      limit: 30000000n,
      rules: [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'OWN' }],
    });
    const operations = [
      operation('repay-out', 'TRANSFER_OUT', 20000000, '2026-12-13', 'cash', { group: 'repay', position: 3n }),
      operation('repay-in', 'TRANSFER_IN', 20000000, '2026-12-13', 'card2', { group: 'repay', position: 3n }),
      operation('draw-out', 'TRANSFER_OUT', 10000000, '2026-12-13', 'card2', {
        group: 'draw',
        position: 4n,
        creditKey: 'card2:draw/repay',
      }),
      operation('draw-in', 'TRANSFER_IN', 10000000, '2026-12-13', 'cash', { group: 'draw', position: 4n }),
    ];
    return { cash, card, operations };
  };
  const fixture = base();
  const move = repairGap(input([fixture.cash, fixture.card], fixture.operations), {
    operationId: 'repay-out',
  }).options.find((option) => option.type === 'MOVE' && option.change.scope === 'GROUP');
  assert.ok(move);
  assert.equal(move.change.to, '2026-12-14');

  const card = account('card2', -20000000, { base: 'CREDIT', limit: 30000000n });
  const creditOps = [
    operation('repay-out', 'TRANSFER_OUT', 20000000, '2026-12-13', 'cash', { group: 'repay' }),
    operation('repay-in', 'TRANSFER_IN', 20000000, '2026-12-13', 'card2', { group: 'repay' }),
    operation('draw-out', 'TRANSFER_OUT', 40000000, '2026-12-13', 'card2', {
      group: 'draw',
      creditKey: 'card2:draw/repay',
    }),
    operation('draw-in', 'TRANSFER_IN', 40000000, '2026-12-13', 'cash', { group: 'draw' }),
  ];
  const creditFocus = repairGap(input([fixture.cash, card], creditOps), { operationId: 'draw-out' });
  assert.equal(creditFocus.problem.kind, 'ACCOUNT_SHORTFALL');
  const creditMove = creditFocus.options.find(
    (option) => option.type === 'MOVE' && option.change.scope === 'GROUP',
  );
  assert.ok(creditMove);
  assert.equal(creditMove.change.to, '2026-12-14');

  const nonLinked = operation('credit-exp', 'EXPENSE', 2000000, TODAY, 'a', {
    creditKey: 'card/payment',
  });
  const nonLinkedResult = repairGap(input([account('a', 1000000)], [nonLinked]), {
    operationId: 'credit-exp',
  });
  assert.equal(
    nonLinkedResult.options.some((option) => option.change.scope === 'GROUP'),
    false,
  );

  const overdue = base();
  overdue.operations[0].due = '2026-12-11';
  overdue.operations[1].due = '2026-12-11';
  const overdueResult = repairGap(input([overdue.cash, overdue.card], overdue.operations), {
    operationId: 'repay-out',
  });
  assert.equal(
    overdueResult.options.some((option) => option.type === 'MOVE'),
    false,
  );

  const endCash = account('cash', 1000);
  const endCard = account('card2', 0, { base: 'CREDIT', limit: 10000n });
  const endOps = [
    operation('repay-out', 'TRANSFER_OUT', 5000, '2026-12-30', 'cash', { group: 'repay' }),
    operation('repay-in', 'TRANSFER_IN', 5000, '2026-12-30', 'card2', { group: 'repay' }),
    operation('draw-out', 'TRANSFER_OUT', 1000, '2026-12-31', 'card2', {
      group: 'draw',
      creditKey: 'card2:draw/repay',
    }),
    operation('draw-in', 'TRANSFER_IN', 1000, '2026-12-31', 'cash', { group: 'draw' }),
  ];
  const invalid = repairGap(input([endCash, endCard], endOps), { operationId: 'repay-out' });
  assert.equal(
    invalid.options.some((option) => option.change.scope === 'GROUP'),
    false,
  );
  const lastDay = repairGap(input([endCash, endCard], endOps, { through: '2026-12-30' }), {
    operationId: 'repay-out',
  });
  assert.equal(
    lastDay.options.some((option) => option.change.scope === 'GROUP'),
    false,
  );
});

test('portfolio gap with flexible reduction on another account reports unresolved account shortfall', () => {
  const a = account('a', 2000000);
  const b = account('b', 700000);
  const operations = [
    operation('b-flex', 'EXPENSE', 400000, TODAY, 'b', { position: 1n }),
    operation('a-mandatory', 'EXPENSE', 2500000, '2026-12-13', 'a', { position: 2n, mandatory: true }),
  ];
  const result = repairGap(input([a, b], operations), { operationId: 'a-mandatory' });
  assert.equal(result.problem.kind, 'PORTFOLIO_GAP');
  assert.equal(
    result.options.some((option) => option.resolvesProblem),
    false,
  );
  assert.ok(result.explanation);
});
