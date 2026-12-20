import { expect, test } from 'vitest';
import { kopeks, parseDateOnly } from '@mintyflow/core';
import { demoForecast, family, purchase } from './demo-model';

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
