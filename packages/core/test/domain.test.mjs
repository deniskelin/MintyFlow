import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ZERO,
  abs,
  accountId,
  add,
  assertNever,
  daysBetween,
  formatKopeks,
  kopeks,
  max,
  min,
  neg,
  operationId,
  parseDateOnly,
  parseKopeks,
  percent,
  plusDays,
  portfolioId,
  sub,
  sum,
  toDateOnly,
} from '../dist/index.js';

test('money helpers preserve kopecks and validate decimal input', () => {
  assert.equal(formatKopeks(parseKopeks('-1250')), '-1250');
  assert.equal(formatKopeks(parseKopeks('0')), '0');
  assert.equal(formatKopeks(ZERO), '0');
  assert.throws(() => parseKopeks('12.50'), RangeError);
  assert.throws(() => parseKopeks('1234567890123456789'), RangeError);
  assert.equal(formatKopeks(add(kopeks(100n), kopeks(50n))), '150');
  assert.equal(formatKopeks(sub(kopeks(100n), kopeks(150n))), '-50');
  assert.equal(formatKopeks(neg(kopeks(7n))), '-7');
  assert.equal(formatKopeks(abs(kopeks(-7n))), '7');
  assert.equal(formatKopeks(abs(kopeks(7n))), '7');
  assert.equal(formatKopeks(min(kopeks(2n), kopeks(5n))), '2');
  assert.equal(formatKopeks(max(kopeks(2n), kopeks(5n))), '5');
  assert.equal(formatKopeks(sum(kopeks(2n), kopeks(5n), kopeks(-1n))), '6');
  assert.equal(formatKopeks(percent(kopeks(10000n), 500)), '500');
});

test('date helpers validate calendar dates and convert arithmetic results', () => {
  assert.equal(parseDateOnly('2026-12-18'), '2026-12-18');
  assert.equal(toDateOnly('2026-12-18'), '2026-12-18');
  assert.throws(() => parseDateOnly('2026-02-29'), RangeError);
  assert.throws(() => parseDateOnly('2026-13-01'), RangeError);
  assert.throws(() => parseDateOnly('0000-01-01'), RangeError);
  assert.equal(plusDays(parseDateOnly('2026-12-31'), 1), '2027-01-01');
  assert.equal(daysBetween(parseDateOnly('2026-12-01'), parseDateOnly('2026-12-31')), 30);
});

test('identifier constructors and assertNever keep their runtime behavior', () => {
  assert.equal(portfolioId('p'), 'p');
  assert.equal(accountId('a'), 'a');
  assert.equal(operationId('o'), 'o');
  assert.throws(() => assertNever('broken'), /unexpected value: broken/);
});
