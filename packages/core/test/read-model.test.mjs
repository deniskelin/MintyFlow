import test from 'node:test';
import assert from 'node:assert/strict';
import { analyticsReport, balanceView, forecastReport, spendingRoomView } from '../dist/index.js';

const cash = {
  id: 'cash',
  typeId: 't-debit',
  name: 'Наличные',
  opening: '2026-01-01',
  balance: '30000000',
  limit: '0',
  overdueIncome: false,
  overdueExpense: true,
  rules: [{ since: '2026-01-01', free: true, savings: false, net: true, creditMode: 'OWN' }],
};
const cushion = {
  id: 'cushion',
  typeId: 't-debit',
  name: 'Подушка',
  opening: '2026-01-01',
  balance: 10000000n,
  limit: 0n,
};
const card = {
  id: 'card',
  typeId: 't-credit',
  name: 'Карта',
  opening: '2026-12-01',
  balance: '-5000000',
  limit: '10000000',
  rules: [{ since: '2026-12-01', free: true, savings: false, net: true, creditMode: 'LIMIT' }],
  credit: { mode: 'CYCLE' },
  creditRevision: 2,
  statements: [],
  createdAt: '2026-12-01T00:00:00.000Z',
};
const types = [
  {
    id: 't-debit',
    name: 'Банк',
    base: 'DEBIT',
    color: '#059669',
    icon: '●',
    rules: [{ since: '2026-01-01', free: true, savings: false, net: true }],
    accounts: [cash, cushion],
  },
  { id: 't-credit', name: null, base: 'CREDIT', color: null, icon: null, rules: [], accounts: [card] },
];

const salary = {
  id: 'salary',
  portfolioId: 'p1',
  authorId: 'u1',
  kind: 'INCOME',
  name: 'Зарплата',
  comment: '',
  categoryId: 'c1',
  accountId: 'cash',
  planned: '2026-12-10',
  due: '2026-12-10',
  amount: '16000000',
  position: '1',
  closed: true,
  tags: ['work'],
  initialPlan: { date: '2026-12-10', amount: '15000000' },
  payments: [{ id: 'pay-salary', accountId: 'cash', date: '2026-12-11', amount: '15500000', batch: null }],
  splits: [],
};
const food = {
  id: 'food',
  portfolioId: 'p1',
  authorId: 'u1',
  kind: 'EXPENSE',
  name: 'Еда',
  comment: 'на неделю',
  categoryId: null,
  accountId: 'cash',
  planned: '2026-12-12',
  due: '2026-12-12',
  amount: 5000000n,
  position: 2n,
  closed: false,
  cancelled: false,
  payerId: 'u2',
  initialPlan: { date: '2026-12-12', amount: '5000000' },
  payments: [],
  splits: [
    { categoryId: 'c1', amount: '3000000' },
    { categoryId: 'c2', amount: 2000000n },
  ],
};
const refund = {
  id: 'refund',
  portfolioId: 'p1',
  authorId: 'u1',
  kind: 'REFUND',
  name: 'Возврат',
  comment: '',
  categoryId: 'c1',
  accountId: 'cash',
  planned: '2026-12-12',
  due: '2026-12-12',
  amount: 1000000n,
  position: 3n,
  closed: true,
  sourceId: 'food',
  payments: [{ accountId: 'cash', date: '2026-12-12', amount: '1000000' }],
  splits: [{ categoryId: 'c1', amount: '1000000' }],
};
const legs = [
  {
    id: 't-out',
    portfolioId: 'p1',
    kind: 'TRANSFER_OUT',
    group: 'g-transfer',
    transfer: 'WITHDRAW',
    name: 'Снятие',
    comment: '',
    categoryId: null,
    accountId: 'card',
    planned: '2026-12-13',
    due: '2026-12-13',
    amount: '2000000',
    position: '4',
    creditKey: 'card:draw/abc',
    payments: [],
    splits: [],
    tags: [],
  },
  {
    id: 't-in',
    portfolioId: 'p1',
    kind: 'TRANSFER_IN',
    group: 'g-transfer',
    transfer: 'WITHDRAW',
    name: 'Снятие',
    comment: '',
    categoryId: null,
    accountId: 'cash',
    planned: '2026-12-13',
    due: '2026-12-13',
    amount: '2000000',
    position: '5',
    provisional: true,
    exception: true,
    detached: true,
    payments: [{ accountId: 'cash', date: '2026-12-13', amount: '2000000', batch: 'b1' }],
    splits: [],
  },
];
const odd = {
  id: 'odd',
  portfolioId: 'p1',
  kind: 'EXPENSE',
  name: 'Мелочь',
  comment: '',
  categoryId: 'c2',
  accountId: null,
  planned: '2026-12-20',
  due: '2026-12-20',
  amount: '100',
  position: '6',
  initialPlan: { amount: 'bad' },
  payments: [],
};
const forward = {
  id: 'forward',
  portfolioId: 'p1',
  kind: 'EXPENSE',
  name: 'Будущий',
  comment: '',
  categoryId: null,
  accountId: 'cash',
  planned: '2027-01-05',
  due: '2027-01-05',
  amount: '2000',
  position: '7',
  initialPlan: { date: '2026-12-25', amount: '2500' },
  payments: [],
  splits: [],
};
const operations = [salary, food, refund, ...legs, odd, forward];

test('balance and forecast views share serialization for bigint and string money', () => {
  const view = balanceView(types, '2026-12-12', operations, '2026-12-12');
  assert.equal(view.cancelledTransfers, 0);
  assert.equal(view.totals.free, '56500000');
  assert.equal(view.totals.net, '51500000');
  assert.equal(view.types[1].flags.free, false);
  const cashAccount = view.accounts.find((account) => account.id === 'cash');
  assert.equal(cashAccount.balance, '46500000');
  assert.equal(cashAccount.rule.free, true);
  const cushionAccount = view.accounts.find((account) => account.id === 'cushion');
  assert.equal(cushionAccount.flags.savings, false);
  assert.equal(cushionAccount.flags.net, true);
  const creditAccount = view.accounts.find((account) => account.id === 'card');
  assert.equal(creditAccount.creditRevision, 2);
  const salaryRow = view.rows.find((row) => row.id === 'salary');
  assert.equal(salaryRow.amount, '16000000');
  assert.equal(salaryRow.paid, '15500000');
  assert.equal(salaryRow.outstanding, '0');
  assert.equal(salaryRow.seriesId, null);
  assert.equal(salaryRow.provisional, false);
  assert.equal(salaryRow.exception, false);
  assert.equal(salaryRow.payerId, null);
  assert.equal(salaryRow.paymentId, 'pay-salary');
  assert.deepEqual(salaryRow.tags, ['work']);
  const foodRow = view.rows.find((row) => row.id === 'food');
  assert.equal(foodRow.outstanding, '5000000');
  assert.equal(foodRow.payerId, 'u2');
  assert.equal(foodRow.paymentId, null);
  assert.equal(foodRow.splits.length, 2);
  assert.equal(foodRow.allocations.length, 2);
  const refundRow = view.rows.find((row) => row.id === 'refund');
  assert.equal(refundRow.sourceId, 'food');
  assert.equal(refundRow.kind, 'REFUND');
  const transferRow = view.rows.find((row) => row.id === 't-in');
  assert.equal(transferRow.follows, null);
  assert.equal(transferRow.provisional, false);
  assert.equal(transferRow.exception, true);
  assert.equal(transferRow.detached, true);
  const drawRow = view.rows.find((row) => row.id === 't-out');
  assert.equal(drawRow.follows, 'abc');
  const unassignedRow = view.rows.find((row) => row.id === 'odd');
  assert.equal(unassignedRow.accountId, null);

  const forecast = forecastReport(types, operations, '2026-12-01', 2, '2026-12-12', 'free');
  assert.equal(forecast[0].date, '2026-12-01');
  assert.equal(forecast.length, 62);
  assert.ok(forecast[11].steps);
  assert.ok(forecast[11].balances.cash);
  assert.ok(forecast[11].freeLow);
  assert.ok(forecast[11].freeOpen);
  assert.equal(typeof forecast[11].inflow, 'string');
  const plain = forecastReport(types, operations, '2026-12-01', 1, '2026-12-12');
  assert.equal(plain[0].steps, undefined);
  assert.equal(typeof plain[0].open, 'string');
  assert.equal(plain[0].close, forecast[0].close);
});

test('spending view returns optional credit room and preserves minimum', () => {
  const result = spendingRoomView(types, operations, '2026-12-12', '2026-12-31', '3000000');
  assert.equal(result.minimum, '3000000');
  assert.equal(typeof result.own, 'string');
  assert.equal(typeof result.lowDate, 'string');
  assert.ok(result.withCredit !== null);
  const before = spendingRoomView(types, operations, '2026-12-12', '2026-12-31', 3000000n, 'salary');
  assert.equal(before.minimum, '3000000');
  const noCredit = spendingRoomView([types[0]], [], '2026-12-12', '2026-12-12', 0n);
  assert.equal(noCredit.withCredit, null);
});

test('analytics report builds plan/fact lines, skips transfer doubles and serializes money', () => {
  const report = analyticsReport([{ types, operations }], '2026-12-01', '2026-12-31', '2026-12-12');
  assert.equal(report.stats.income, '15500000');
  assert.equal(report.stats.expense, '-1000000');
  assert.equal(report.timeline.length, 31);
  assert.ok(report.assets.length > 0);
  const salaryLine = report.lines.find((line) => line.id === 'salary');
  assert.equal(salaryLine.initial.amount, '15000000');
  assert.equal(salaryLine.plan, '15000000');
  assert.equal(salaryLine.fact, '15500000');
  assert.equal(salaryLine.payments.length, 1);
  const refundLine = report.lines.find((line) => line.id === 'refund');
  assert.equal(refundLine.sourceId, undefined);
  assert.equal(refundLine.categories[0].categoryId, 'c1');
  const transferLine = report.lines.find((line) => line.id === 't-out');
  assert.ok(transferLine);
  assert.equal(
    report.lines.some((line) => line.id === 't-in'),
    false,
  );
  const forwardLine = report.lines.find((line) => line.id === 'forward');
  assert.ok(forwardLine);
  assert.equal(
    report.lines.some((line) => line.id === 'odd'),
    true,
  );
  const badPlanLine = report.lines.find((line) => line.id === 'odd');
  assert.deepEqual(badPlanLine.initial, null);
  assert.equal(badPlanLine.categories[0].categoryId, 'c2');
});

test('analytics handles missing source and absent splits', () => {
  const bare = {
    id: 'bare',
    portfolioId: 'p1',
    kind: 'EXPENSE',
    name: 'Без категории',
    comment: '',
    categoryId: null,
    accountId: null,
    planned: '2026-12-05',
    due: '2026-12-05',
    amount: '1000',
    position: '1',
    sourceId: 'missing',
    payments: [],
    splits: undefined,
  };
  const report = analyticsReport([{ types, operations: [bare] }], '2026-12-01', '2026-12-31', '2026-12-12');
  assert.equal(report.lines.length, 1);
  assert.equal(report.lines[0].payments.length, 0);
  assert.equal(report.lines[0].categories[0].amount, '0');
  const missingPlan = {
    ...bare,
    id: 'plan',
    initialPlan: 5,
    sourceId: null,
  };
  const second = analyticsReport([{ types, operations: [missingPlan] }], '2026-12-01', '2026-12-31', '2026-12-12');
  assert.equal(second.lines[0].initial, null);
});
test('interest-only payment keeps unpaid principal and remaining charges in forecast', () => {
  const part = (kind, amount, paid) => ({
    ...legs[0],
    id: kind,
    kind,
    accountId: kind === 'TRANSFER_IN' ? 'cushion' : 'cash',
    transfer: 'LOAN_PAYMENT',
    amount,
    closed: amount === paid,
    payments: paid ? [{ accountId: 'cash', date: '2026-12-14', amount: paid, batch: 'b' }] : [],
  });
  const operations = [
    { ...part('TRANSFER_OUT', '2000000'), loanPenalty: '0' },
    part('TRANSFER_IN', '2000000'),
    part('INTEREST', '900000', '700000'),
    part('FEE', '100000', '100000'),
  ];
  const { rows } = balanceView(types, '2026-12-14', operations, '2026-12-14');
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.loanPenalty, '0');
    assert.equal(row.paid, '800000');
    assert.equal(row.outstanding, '2200000');
    assert.equal(row.delta, row.actual ? '-800000' : '-2200000');
    assert.ok(row.parts.some((p) => p.kind === 'TRANSFER_IN'));
  }
});

test('repeated reads keep deterministic row and part order for equal at and position', () => {
  const leg = (kind, accountId, amount, id) => ({
    id,
    portfolioId: 'p1',
    kind,
    group: 'g-tied',
    transfer: 'REPAY',
    name: '',
    comment: '',
    categoryId: null,
    accountId,
    planned: '2026-12-13',
    due: '2026-12-13',
    amount: String(amount),
    position: '4',
    closed: true,
    payments: [{ accountId, date: '2026-12-13', amount: String(amount), batch: 'b' }],
    splits: [],
  });
  const tied = [
    leg('FEE', 'card', 155000, 'fee-leg'),
    leg('TRANSFER_IN', 'cash', 2000000, 'in-leg'),
    leg('TRANSFER_OUT', 'card', 2000000, 'out-leg'),
  ];
  const first = balanceView(types, '2026-12-13', tied, '2026-12-13');
  const second = balanceView(types, '2026-12-13', [...tied].reverse(), '2026-12-13');
  assert.deepEqual(second, first);
  assert.deepEqual(
    first.rows.find((row) => row.group === 'g-tied').parts.map((part) => part.kind),
    ['TRANSFER_IN', 'TRANSFER_OUT', 'FEE'],
  );
  const tieA = { ...food, id: 'tie-a', position: '8', due: '2026-12-13', planned: '2026-12-13' };
  const tieB = { ...food, id: 'tie-b', position: '8', due: '2026-12-13', planned: '2026-12-13' };
  assert.deepEqual(
    balanceView(types, '2026-12-13', [tieB, tieA], '2026-12-13'),
    balanceView(types, '2026-12-13', [tieA, tieB], '2026-12-13'),
  );
  assert.deepEqual(
    forecastReport(types, [...tied].reverse(), '2026-12-01', 1, '2026-12-13', 'free'),
    forecastReport(types, tied, '2026-12-01', 1, '2026-12-13', 'free'),
  );
});
