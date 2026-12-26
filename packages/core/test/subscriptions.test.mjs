import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSubscriptions, normalizeVendor } from '../dist/index.js';

const account = (id, name = 'Карта', archived = false) => ({ id, name, archived });
const category = (id, name) => ({ id, name });
const expense = (overrides) => ({
  id: overrides.paymentId ?? `${overrides.date}-pay`,
  paymentId: overrides.paymentId ?? `${overrides.date}-pay`,
  portfolioId: 'p1',
  accountId: 'a1',
  categoryId: 'c1',
  name: 'Яндекс Плюс',
  comment: '',
  amount: 49900n,
  date: '2027-01-05',
  kind: 'EXPENSE',
  group: null,
  transfer: null,
  sourceId: null,
  creditKey: null,
  ...overrides,
});
const base = {
  portfolioId: 'p1',
  accounts: [account('a1', 'Карта'), account('a2', 'Вторая'), account('a3', 'Старая', true)],
  categories: [category('c1', 'Подписки'), category('c2', 'Разное')],
  series: [],
  today: '2027-03-10',
};
const detect = (expenses, extra = {}) => detectSubscriptions({ ...base, expenses, ...extra });

test('three similar monthly charges produce one suggestion with price growth and yearly estimate', () => {
  const rows = [
    expense({ paymentId: 'p1', date: '2027-01-05', amount: 49900n, name: '  Яндекс   Плюс ' }),
    expense({ paymentId: 'p2', date: '2027-02-05', amount: 49900n, name: 'яндекс плюс' }),
    expense({ paymentId: 'p3', date: '2027-03-06', amount: 59900n, name: 'ЯНДЕКС ПЛЮС' }),
  ];
  const result = detect(rows);
  assert.equal(result.length, 1);
  const [item] = result;
  assert.equal(item.action, 'CREATE');
  assert.equal(item.name, 'ЯНДЕКС ПЛЮС');
  assert.equal(item.accountId, 'a1');
  assert.equal(item.accountName, 'Карта');
  assert.equal(item.categoryName, 'Подписки');
  assert.deepEqual(
    item.sources.map((s) => [s.date, s.amount]),
    [
      ['2027-01-05', 49900n],
      ['2027-02-05', 49900n],
      ['2027-03-06', 59900n],
    ],
  );
  assert.equal(item.nextDate, '2027-04-05');
  assert.equal(item.previousPrice, 49900n);
  assert.equal(item.currentPrice, 59900n);
  assert.equal(item.priceChange, 10000n);
  assert.equal(item.yearlyEstimate, 718800n);
  assert.equal(item.schedule.unit, 'MONTH');
  assert.equal(item.schedule.day, 5);
  assert.equal(item.schedule.start, '2027-04-05');
  assert.deepEqual(item.reasons, ['monthly', 'same-account', 'similar-description', 'price-change']);
  assert.ok(item.confidence >= 60 && item.confidence <= 100);
  assert.equal(item.existingSeriesId, null);
  // Reordered input and another portfolio do not change the key or merge portfolios.
  const same = detect([...rows].reverse(), {
    expenses: [...rows].reverse(),
  });
  assert.equal(same[0].key, item.key);
  const foreign = expense({
    paymentId: 'f1',
    portfolioId: 'p2',
    date: '2027-01-05',
    amount: 49900n,
  });
  const mixed = detect(rows.slice(0, 2).concat([foreign]));
  assert.equal(mixed.length, 0);
});

test('two charges, random purchases at one seller and refunds do not form a series', () => {
  assert.equal(
    detect([expense({ paymentId: 'a', date: '2027-01-05' }), expense({ paymentId: 'b', date: '2027-02-05' })])
      .length,
    0,
  );
  assert.equal(
    detect([
      expense({ paymentId: 'a', date: '2027-01-03', amount: 30000n, name: 'Озон' }),
      expense({ paymentId: 'b', date: '2027-02-17', amount: 150000n, name: 'Озон' }),
      expense({ paymentId: 'c', date: '2027-03-04', amount: 42000n, name: 'Озон' }),
    ]).length,
    0,
  );
  assert.equal(
    detect([
      expense({ paymentId: 'a', date: '2027-01-05' }),
      expense({ paymentId: 'b', date: '2027-02-05', kind: 'REFUND' }),
      expense({ paymentId: 'c', date: '2027-03-05' }),
    ]).length,
    0,
  );
  assert.equal(
    detect([
      expense({ paymentId: 'a', date: '2027-01-05', kind: 'REFUND' }),
      expense({ paymentId: 'b', date: '2027-02-05', kind: 'REFUND' }),
      expense({ paymentId: 'c', date: '2027-03-05', kind: 'REFUND' }),
    ]).length,
    0,
  );
});

test('transfers, credit payments, fees, interest, income and linked operations are ignored', () => {
  const variants = [
    { group: 'g1' },
    { transfer: 'TRANSFER' },
    { sourceId: 'src' },
    { creditKey: 'credit-row' },
    { kind: 'TRANSFER_OUT' },
    { kind: 'TRANSFER_IN' },
    { kind: 'INCOME' },
    { kind: 'FEE' },
    { kind: 'INTEREST' },
    { kind: 'ADJUST_DOWN' },
    { accountId: 'a3' },
    { accountId: null },
    { amount: 0n },
  ];
  for (const variant of variants) {
    const rows = ['2027-01-05', '2027-02-05', '2027-03-05'].map((date, index) =>
      expense({ paymentId: `v${index}`, date, ...variant }),
    );
    assert.equal(
      detect(rows).length,
      0,
      JSON.stringify(variant, (_key, value) => (typeof value === 'bigint' ? String(value) : value)),
    );
  }
});

test('end-of-month charges stay anchored and next date clamps to month end', () => {
  const rows = [
    expense({ paymentId: 'e1', date: '2027-01-31' }),
    expense({ paymentId: 'e2', date: '2027-02-28' }),
    expense({ paymentId: 'e3', date: '2027-03-31' }),
  ];
  const [item] = detect(rows, { today: '2027-04-01' });
  assert.equal(item.schedule.unit, 'END');
  assert.equal(item.schedule.start, '2027-04-30');
  assert.equal(item.nextDate, '2027-04-30');
  assert.ok(item.reasons.includes('end-of-month'));
});

test('end-of-month charges shifted from weekends stay one series', () => {
  // 31 January and 28 February 2027 fall on Sunday, so payments move to 1 February and 1 March.
  const rows = [
    expense({ paymentId: 'm1', date: '2027-02-01' }),
    expense({ paymentId: 'm2', date: '2027-03-01' }),
    expense({ paymentId: 'm3', date: '2027-03-31' }),
  ];
  const [item] = detect(rows, { today: '2027-04-01' });
  assert.equal(item.schedule.unit, 'END');
  assert.equal(item.schedule.weekend, 'NEXT');
  assert.equal(item.nextDate, '2027-04-30');
  assert.ok(item.reasons.includes('end-of-month'));
  assert.ok(item.reasons.includes('weekend-shift'));
});

test('weekend shifts are inferred and applied to the next expected payment', () => {
  const rows = [
    expense({ paymentId: 'w1', date: '2027-01-11' }),
    expense({ paymentId: 'w2', date: '2027-02-10' }),
    expense({ paymentId: 'w3', date: '2027-03-10' }),
  ];
  const [item] = detect(rows);
  assert.equal(item.schedule.unit, 'MONTH');
  assert.equal(item.schedule.day, 10);
  assert.equal(item.schedule.weekend, 'NEXT');
  assert.equal(item.schedule.start, '2027-04-10');
  assert.equal(item.nextDate, '2027-04-12');
  assert.ok(item.reasons.includes('weekend-shift'));
});

test('previous working day shifts are supported too', () => {
  // 10 January 2027 is Sunday and 10 April 2027 is Saturday.
  const rows = [
    expense({ paymentId: 'p1', date: '2027-01-08' }),
    expense({ paymentId: 'p2', date: '2027-02-10' }),
    expense({ paymentId: 'p3', date: '2027-03-10' }),
  ];
  const [item] = detect(rows, { today: '2027-03-10' });
  assert.equal(item.schedule.weekend, 'PREVIOUS');
  assert.equal(item.nextDate, '2027-04-09');
});

test('existing series with another price proposes a future price update without restoring pause', () => {
  const rows = [
    expense({ paymentId: 's1', date: '2027-01-05', amount: 49900n }),
    expense({ paymentId: 's2', date: '2027-02-05', amount: 49900n }),
    expense({ paymentId: 's3', date: '2027-03-05', amount: 59900n }),
  ];
  const [update] = detect(rows, {
    series: [
      {
        id: 'series-1',
        portfolioId: 'p1',
        name: 'Яндекс  Плюс',
        kind: 'EXPENSE',
        amount: 49900n,
        accountId: 'a1',
        categoryId: 'c1',
        paused: true,
      },
    ],
  });
  assert.equal(update.action, 'UPDATE');
  assert.equal(update.existingSeriesId, 'series-1');
  assert.equal(update.existingSeriesAmount, 49900n);
  assert.equal(update.existingSeriesPaused, true);
  assert.equal(update.currentPrice, 59900n);
  assert.ok(update.reasons.includes('existing-series'));

  const [link] = detect(rows, {
    series: [
      {
        id: 'series-2',
        portfolioId: 'p1',
        name: 'Яндекс Плюс',
        kind: 'EXPENSE',
        amount: 59900n,
        accountId: null,
        categoryId: null,
        paused: false,
      },
    ],
  });
  assert.equal(link.action, 'LINK');
  assert.equal(link.existingSeriesId, 'series-2');
  assert.equal(link.existingSeriesPaused, false);
});

test('a series on another account or of another kind is not linked, and old months advance next date', () => {
  const rows = [
    expense({ paymentId: 'l1', date: '2026-11-05', amount: 49900n }),
    expense({ paymentId: 'l2', date: '2026-12-05', amount: 49900n }),
    expense({ paymentId: 'l3', date: '2027-01-05', amount: 49900n }),
    expense({ paymentId: 'l4', date: '2027-02-05', amount: 49900n }),
    expense({ paymentId: 'l5', date: '2027-03-05', amount: 49900n }),
  ];
  const [item] = detect(rows, {
    today: '2027-05-10',
    series: [
      {
        id: 'other-account',
        portfolioId: 'p1',
        name: 'Яндекс Плюс',
        kind: 'EXPENSE',
        amount: 49900n,
        accountId: 'a2',
        categoryId: null,
        paused: false,
      },
      {
        id: 'other-kind',
        portfolioId: 'p1',
        name: 'Яндекс Плюс',
        kind: 'INCOME',
        amount: 49900n,
        accountId: 'a1',
        categoryId: null,
        paused: false,
      },
    ],
  });
  assert.equal(item.action, 'CREATE');
  assert.equal(item.previousPrice, 49900n);
  assert.equal(item.priceChange, 0n);
  assert.equal(item.nextDate, '2027-06-05');
  assert.deepEqual(item.reasons, ['monthly', 'same-account', 'similar-description']);
  assert.equal(normalizeVendor('  Яндекс   Плюс '), 'яндекс плюс');
});

test('empty names fall back to the category and category changes are described', () => {
  const rows = [
    expense({ paymentId: 'n1', date: '2027-01-05', name: '   ' }),
    expense({ paymentId: 'n2', date: '2027-02-05', name: '' }),
    expense({ paymentId: 'n3', date: '2027-03-05', name: ' ' }),
  ];
  const [item] = detect(rows);
  assert.equal(item.name, 'Подписки');
  assert.equal(item.action, 'CREATE');
});

test('monthly charges with very different amounts are not a subscription', () => {
  const rows = [
    expense({ paymentId: 'd1', date: '2027-01-05', amount: 20000n }),
    expense({ paymentId: 'd2', date: '2027-02-05', amount: 50000n }),
    expense({ paymentId: 'd3', date: '2027-03-05', amount: 90000n }),
  ];
  assert.equal(detect(rows).length, 0);
});

test('unnamed charges without a category are ignored, while named ones keep null category', () => {
  const unnamed = [
    expense({ paymentId: 'u1', date: '2027-01-05', name: ' ', categoryId: null }),
    expense({ paymentId: 'u2', date: '2027-02-05', name: '', categoryId: null }),
    expense({ paymentId: 'u3', date: '2027-03-05', name: '', categoryId: null }),
  ];
  assert.equal(detect(unnamed).length, 0);
  const named = [
    expense({ paymentId: 'n1', date: '2027-01-05', name: 'Сервис', categoryId: null }),
    expense({ paymentId: 'n2', date: '2027-02-05', name: 'Сервис', categoryId: null }),
    expense({ paymentId: 'n3', date: '2027-03-05', name: 'Сервис', categoryId: null }),
  ];
  const [item] = detect(named);
  assert.equal(item.name, 'Сервис');
  assert.equal(item.categoryId, null);
  assert.equal(item.categoryName, null);
});

test('without today the next date follows the latest payment and a gap starts a new run', () => {
  const rows = [
    expense({ paymentId: 'x1', date: '2027-01-05' }),
    expense({ paymentId: 'x2', date: '2027-02-05' }),
    expense({ paymentId: 'x3', date: '2027-03-05' }),
    expense({ paymentId: 'y1', date: '2026-01-05', name: 'Другой' }),
    expense({ paymentId: 'y2', date: '2026-02-05', name: 'Другой' }),
    expense({ paymentId: 'y3', date: '2026-04-05', name: 'Другой' }),
  ];
  const baseInput = { ...base };
  delete baseInput.today;
  const result = detectSubscriptions({ ...baseInput, expenses: rows });
  assert.equal(result.length, 1);
  assert.equal(result[0].nextDate, '2027-04-05');
});
