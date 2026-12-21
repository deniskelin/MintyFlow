import { expect, test } from 'vitest';
import { formatMoneyInput, moneyCaretPosition, normalizeMoneyInput } from './money-input';

test.each([
  ['1000000', '1 000 000'],
  ['1 000 000', '1 000 000'],
  ['1000', '1 000'],
  ['999', '999'],
  ['1000,5', '1 000,5'],
  ['1000.5', '1 000,5'],
  ['1000,50', '1 000,50'],
  ['1000,567', '1 000,56'],
  ['-1234567,89', '-1 234 567,89'],
  ['−1000', '-1 000'],
  ['0', '0'],
  ['0001000', '1 000'],
  ['0,5', '0,5'],
  [',5', '0,5'],
  ['1000,', '1 000,'],
  ['-', '-'],
  ['', ''],
  ['abc1000def', '1 000'],
])('formatMoneyInput(%j) === %j', (raw, expected) => {
  expect(formatMoneyInput(raw)).toBe(expected);
});

test('normalizeMoneyInput removes group spaces and keeps the decimal separator', () => {
  expect(normalizeMoneyInput('1 000 000')).toBe('1000000');
  expect(normalizeMoneyInput('1\u00a0234,50')).toBe('1234,50');
  expect(normalizeMoneyInput('-1\u202f000')).toBe('-1000');
});

test('moneyCaretPosition keeps the caret after the same significant characters', () => {
  expect(moneyCaretPosition('1000', 4, '1 000')).toBe(5);
  expect(moneyCaretPosition('1000', 2, '1 000')).toBe(3);
  expect(moneyCaretPosition('1000', 1, '1 000')).toBe(1);
  expect(moneyCaretPosition('1000', 0, '1 000')).toBe(0);
  expect(moneyCaretPosition('1 000', 3, '1 000')).toBe(3);
});
