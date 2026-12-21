import { expect, test } from 'vitest';
import { kopeks, parseDateOnly } from '@mintyflow/core';
import { compareMortgage, demoForecast, family, purchase } from './demo-model';

test('purchase creates a shortfall before payday without changing the original family', () => {
  const initial = family();
  const baseline = demoForecast(initial);
  expect(baseline.opening).toBe(6000000n);
  expect(baseline.lowest.free).toBe(1500000n);
  const bought = demoForecast([...initial, purchase]);
  expect(bought.lowest).toMatchObject({ date: '2026-12-10', free: -500000n });
  expect(bought.closing).toBe(baseline.closing - 2000000n);
  const edited = { ...purchase, amount: kopeks(1500001n) };
  expect(demoForecast([...initial, edited]).lowest.free).toBe(-1n);
  expect(demoForecast([...initial, { ...edited, due: parseDateOnly('2026-12-16') }]).lowest.free).toBe(1500000n);
  initial.splice(0);
  expect(demoForecast(initial).closing).toBe(baseline.opening);
  expect(demoForecast(family())).toEqual(baseline);
});

test('extra principal is charged once alongside the instalment, including after a purchase', () => {
  const entries = family();
  const result = compareMortgage(entries, kopeks(5000000n))!;
  expect(result.term.count).toBe(48);
  expect(result.payment.count).toBe(49);
  expect(result.term.next).toBeGreaterThan(result.payment.next);
  expect(result.term.saving).toBeGreaterThan(result.payment.saving);
  expect(result.payment.saving).toBeGreaterThan(0n);
  expect(result.lowest.free).toBe(-3500000n);
  expect(compareMortgage([...entries, purchase], kopeks(5000000n))?.lowest.free).toBe(-5500000n);
  expect(compareMortgage(entries.slice(1), kopeks(5000000n))).toBeUndefined();
  expect(demoForecast(entries).lowest.free).toBe(1500000n);
});
