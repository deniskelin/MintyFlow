import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelopeState, kopeks, ledger, project, spendingRoom } from '../dist/index.js';

const RUB = 100n;
const money = (rub) => kopeks(BigInt(rub) * RUB);
const cash = {
  id: 'a',
  base: 'CASH',
  opening: '2026-11-01',
  balance: money(10000),
  limit: 0n,
  overdueExpense: true,
  overdueIncome: false,
  rules: [],
  typeRules: [],
};
const food = { id: 'food', categoryId: 'food', from: '2026-12-01', to: '2026-12-31', amount: money(3000) };
const expense = (extra = {}) => ({
  id: 'buy',
  kind: 'EXPENSE',
  position: 1n,
  due: '2026-12-10',
  amount: money(500),
  closed: false,
  payments: [],
  accountId: 'a',
  categoryId: 'food',
  ...extra,
});

test('budget envelope reserves the remainder and consumes actual spending without double reduction', () => {
  const purchase = expense({
    closed: true,
    payments: [{ accountId: 'a', date: '2026-12-10', amount: money(500) }],
  });
  const days = project([cash], [purchase], '2026-12-01', 2, '2026-12-01', 'free', [food]);
  assert.equal(days[0].close, money(7000));
  assert.equal(days[9].close, money(7000));
  assert.equal(days[9].low, money(7000));
  assert.equal(days[30].close, money(7000));
  // После конца периода остаток конверта возвращается в свободные деньги.
  assert.equal(days[31].close, money(9500));
  const net = project([cash], [purchase], '2026-12-01', 1, '2026-12-01', 'net', [food]);
  assert.equal(net[10].close, money(9500));
  const plain = ledger([cash], [purchase], '2026-12-10', '2026-12-01', [food]);
  assert.equal(plain.reserved, money(2500));
  assert.equal(plain.rows[0].free, money(7000));
});

test('planned expenses inside the envelope consume it instead of reducing free money twice', () => {
  const planned = expense();
  const days = project([cash], [planned], '2026-12-01', 2, '2026-12-01', 'free', [food]);
  assert.equal(days[0].close, money(7000));
  assert.equal(days[9].close, money(7000));
  assert.equal(days[9].low, money(7000));
  assert.equal(days[30].close, money(7000));
  assert.equal(days[31].close, money(9500));
  const rows = ledger([cash], [planned], '2026-12-10', '2026-12-01', [food]);
  assert.equal(rows.rows[0].free, money(7000));
});

test('overspending reduces free money after the reserve is exhausted', () => {
  const tooMuch = expense({ amount: money(4000) });
  const days = project([cash], [tooMuch], '2026-12-01', 1, '2026-12-01', 'free', [food]);
  assert.equal(days[0].close, money(7000));
  assert.equal(days[9].close, money(6000));
  assert.equal(days[9].low, money(6000));
});

test('splits allocate spending across category envelopes and refunds restore the reserve', () => {
  const splitExpense = expense({
    id: 'split',
    amount: money(1000),
    categoryId: null,
    splits: [
      { categoryId: 'food', amount: money(600) },
      { categoryId: 'home', amount: money(400) },
    ],
  });
  const home = { id: 'home', categoryId: 'home', from: '2026-12-01', to: '2026-12-31', amount: money(1000) };
  const foodSmall = { ...food, amount: money(500) };
  const days = project([cash], [splitExpense], '2026-12-01', 1, '2026-12-01', 'free', [foodSmall, home]);
  assert.equal(days[0].close, money(8500));
  // 10 000 − 1 000 (покупка) − 0 (еда исчерпана) − 600 (остаток дома) = 8 400.
  assert.equal(days[9].close, money(8400));

  const source = expense({
    id: 'source',
    amount: money(1000),
    closed: true,
    payments: [{ accountId: 'a', date: '2026-12-05', amount: money(1000) }],
  });
  const refund = {
    id: 'refund',
    kind: 'REFUND',
    position: 2n,
    due: '2026-12-08',
    amount: money(200),
    closed: true,
    payments: [{ accountId: 'a', date: '2026-12-08', amount: money(200) }],
    accountId: 'a',
    sourceId: 'source',
  };
  const withRefund = project([cash], [source, refund], '2026-12-01', 1, '2026-12-01', 'free', [food]);
  // 10 000 − 1 000 + 200 = 9 200; остаток конверта 3 000 − 800 = 2 200; свободно 7 000.
  assert.equal(withRefund[7].close, money(7000));
  assert.equal(withRefund[0].close, money(7000));
});

test('spending room reserves the envelope and keeps the own-money limit', () => {
  const empty = spendingRoom([cash], [], '2026-12-01', '2026-12-31', 0n, undefined, [food]);
  assert.deepEqual(empty, { own: money(7000), withCredit: null, low: money(7000), lowDate: '2026-12-01' });
  const planned = expense({ amount: money(500) });
  const withFood = spendingRoom([cash], [planned], '2026-12-01', '2026-12-31', 0n, undefined, [food]);
  assert.equal(withFood.own, money(7000));
  const tooMuch = expense({ amount: money(4000) });
  const over = spendingRoom([cash], [tooMuch], '2026-12-01', '2026-12-31', 0n, undefined, [food]);
  assert.equal(over.own, money(6000));
  // До начала периода конверт ещё не действует, но на 1 декабря его резерв уже учитывается.
  const before = spendingRoom([cash], [], '2026-11-30', '2026-12-31', 0n, undefined, [food]);
  assert.equal(before.low, money(7000));
  assert.equal(before.lowDate, '2026-12-01');
  const threshold = spendingRoom([cash], [], '2026-12-01', '2026-12-31', money(7500), undefined, [food]);
  assert.equal(threshold.own, 0n);
});

test('envelope state handles empty lists, missing metadata, zero rows and negative spending', () => {
  const empty = envelopeState([], []);
  empty.apply({ id: 'x', at: '2026-12-10', expense: money(100), included: true });
  assert.equal(empty.reserveAt('2026-12-10'), 0n);

  const foodEnvelope = { ...food, amount: money(500) };
  const state = envelopeState(
    [foodEnvelope, { ...food, id: 'food2', categoryId: 'other' }],
    [expense({ id: 'no-category', categoryId: null }), expense({ id: 'other', categoryId: 'other' })],
  );
  state.apply({ id: 'missing', at: '2026-12-10', expense: money(100), included: true });
  state.apply({ id: 'no-category', at: '2026-12-10', expense: money(100), included: true });
  state.apply({ id: 'no-category', at: '2026-12-10', expense: 0n, included: true });
  state.apply({ id: 'no-category', at: '2026-12-10', expense: money(100), included: false });
  // Расход вне периода конверта не уменьшает резерв.
  state.apply({ id: 'other', at: '2026-12-10', expense: money(100), included: true });
  state.apply({ id: 'other', at: '2027-01-10', expense: money(1000), included: true });
  // Возврат больше расходов не увеличивает резерв сверх суммы конверта.
  const refundState = envelopeState(
    [foodEnvelope],
    [expense({ id: 'refund', kind: 'REFUND', sourceId: 'missing', categoryId: 'food' })],
  );
  refundState.apply({ id: 'refund', at: '2026-12-10', expense: kopeks(-money(100)), included: true });
  assert.equal(refundState.reserveAt('2026-12-10'), money(500));
  const overspent = envelopeState([foodEnvelope], [expense()]);
  assert.equal(overspent.reserveAt('2026-12-01'), money(500));
  overspent.apply({ id: 'buy', at: '2026-12-10', expense: money(900), included: true });
  assert.equal(overspent.reserveAt('2026-12-10'), 0n);
  // Расход другого конверта вне диапазона не попадает в чужой резерв.
  const otherState = envelopeState([{ ...food, categoryId: 'other', id: 'o' }], [expense({ categoryId: 'other' })]);
  otherState.apply({ id: 'buy', at: '2026-12-10', expense: money(100), included: true });
  assert.equal(otherState.reserveAt('2026-12-10'), money(2900));
});

test('December carry includes refunds, caps only the remainder and respects January spending', () => {
  const jan = { ...food, id: 'jan', from: '2027-01-01', to: '2027-01-31', amount: money(1000) };
  const state = envelopeState([jan, { ...food, rollover: 'CAP', cap: money(800) }], [expense()]);
  const apply = (at, rub) => state.apply({ at, id: 'buy', expense: money(rub), included: true });
  apply('2026-12-10', 2500);
  apply('2026-12-11', -500);
  assert.equal(state.reserveAt('2027-01-01'), money(1800));
  apply('2027-01-05', 1900);
  assert.equal(state.reserveAt('2027-01-05'), 0n);
  apply('2027-01-06', -300);
  assert.equal(state.reserveAt('2027-01-06'), money(200));
  assert.equal(state.reserveAt('2027-02-01'), 0n);
  const carry = { ...food, rollover: 'CARRY' };
  const days = project([cash], [expense({ due: '2027-01-12' })], '2026-12-31', 3, '2026-12-31', 'free', [carry]);
  assert.equal(days[1].close, money(7000));
  assert.equal(days.at(-1).close, money(7000));
  assert.equal(
    ledger([cash], [expense({ amount: money(3500) })], '2027-01-01', '2026-12-01', [carry, jan]).reserved,
    money(1000),
  );
});

test('sinking fund reserves monthly instalments up to the exact target without transfers', () => {
  const fund = { ...food, amount: kopeks(10001n), deadline: '2027-02' };
  const days = project([cash], [], '2026-12-01', 4, '2026-12-01', 'free', [fund]);
  assert.equal(days[0].close, 996666n);
  assert.equal(days[31].close, 993332n);
  assert.equal(days[62].close, 989999n);
  assert.equal(days[90].close, 1000000n);
  assert.equal(ledger([cash], [], '2027-01-01', '2026-12-01', [fund]).rows.length, 0);
  const state = envelopeState([fund], [expense()]);
  state.apply({ at: '2027-01-05', id: 'buy', expense: kopeks(1500n), included: true });
  assert.equal(state.reserveAt('2027-02-01'), 8501n);
});
