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
  assert.throws(() => core.rubleValue(1n, {...first, micros:'0'}));
});
