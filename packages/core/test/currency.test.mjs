import { test } from 'node:test';
import assert from 'node:assert/strict';
import core from '../dist/index.js';

const first = { currency: 'USD', date: '2026-01-01', micros: '90500000' };
const second = { ...first, date: '2026-02-01', micros: '92000000' };
test('Выбирается последняя известная котировка только своей валюты', () => {
  const rates = [second, first];
  assert.equal(core.rateAt(rates, 'USD', first.date), first);
  assert.equal(core.rateAt(rates, 'USD', second.date), second);
  assert.equal(core.rateAt(rates, 'USD', '2025-12-31'), undefined);
  assert.equal(core.rateAt(rates, 'EUR', second.date), undefined);
  assert.equal(core.rateAt([], 'RUB', first.date).micros, '1000000');
});
test('Переоценка остатка не меняет факт, обе стороны перевода округляются независимо', () => {
  const fact = core.rubleValue(1n, first);
  assert.equal(fact, 91n);
  assert.equal(core.rubleValue(-1n, first), -91n);
  assert.equal(core.rubleValue(2n, first), 181n);
  assert.equal(core.rubleValue(1n, second), 92n);
  assert.equal(core.rubleValue(91n, core.rateAt([], 'RUB', first.date)), fact);
  assert.equal(core.rubleValue(10000000000000001n, first), 905000000000000091n);
  assert.throws(() => core.rubleValue(1n, { ...first, micros: '0' }));
});
test('Переоценка относится к остатку, не к потокам, и учитывает уже проведённое округление', () => {
  const entries = [
    { minor: '2', rub: '181' },
    { minor: '-1', rub: '-91' },
  ];
  assert.deepEqual(core.currencyPosition(entries, first), { minor: 1n, balance: 91n, adjustment: 1n });
  entries.push({ minor: '0', rub: '1' });
  assert.deepEqual(core.currencyPosition(entries, second), { minor: 1n, balance: 92n, adjustment: 1n });
  assert.deepEqual(entries[1], { minor: '-1', rub: '-91' });
});
test('Будущий план использует последний известный курс, просроченный — курс на срок', () => {
  const rates = [first, second];
  assert.deepEqual(core.planValuation(100n, 'USD', '2026-03-01', '2026-01-15', rates), { rate: first, rub: 9050n });
  assert.deepEqual(core.planValuation(100n, 'USD', '2026-03-01', '2026-02-02', rates), {
    rate: second,
    rub: 9200n,
  });
  assert.deepEqual(core.planValuation(100n, 'USD', '2026-01-31', '2026-02-02', rates), { rate: first, rub: 9050n });
  assert.equal(core.planValuation(100n, 'EUR', '2026-03-01', '2026-02-02', rates), undefined);
});
