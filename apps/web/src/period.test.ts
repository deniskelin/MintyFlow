import { describe, expect, test } from 'vitest';
import { presetRange } from './period';

describe('presetRange', () => {
  test('next month selects the whole following calendar month', () => {
    expect(presetRange('nextMonth', '2026-12-12')).toEqual({
      mode: 'months',
      from: '2027-01-01',
      to: '2027-01-31',
    });
  });
});
