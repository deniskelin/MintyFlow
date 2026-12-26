import { describe, expect, test } from 'vitest';
import {
  familyContributionMonthSchema,
  familyContributionQuerySchema,
  familyLinkInputSchema,
  familyPledgeSaveInputSchema,
} from '../src/index.js';

describe('family contribution contracts', () => {
  test('validates month, zero promise and link inputs', () => {
    expect(familyContributionQuerySchema.safeParse({ month: '2027-01' }).success).toBe(true);
    expect(familyContributionQuerySchema.safeParse({ month: '2027-13' }).success).toBe(false);
    expect(familyContributionQuerySchema.safeParse({}).success).toBe(false);
    expect(
      familyPledgeSaveInputSchema.safeParse({
        month: '2027-01',
        participantId: '00000000-0000-4000-8000-000000000001',
        promisedAmount: '0',
        dueDate: null,
      }).success,
    ).toBe(true);
    expect(
      familyPledgeSaveInputSchema.safeParse({
        month: '2027-01',
        participantId: '00000000-0000-4000-8000-000000000001',
        promisedAmount: '-1',
      }).success,
    ).toBe(false);
    expect(
      familyLinkInputSchema.safeParse({
        pledgeId: '00000000-0000-4000-8000-000000000001',
        operationId: '00000000-0000-4000-8000-000000000002',
      }).success,
    ).toBe(true);
  });

  test('accepts a monthly table with totals, candidates and separate excess', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const parsed = familyContributionMonthSchema.safeParse({
      portfolioId: id,
      month: '2027-01',
      deadline: '2027-01-25',
      rows: [
        {
          participantId: id,
          label: 'anna@example.test',
          role: 'OWNER',
          active: true,
          pledgeId: id,
          promised: '3000000',
          contributed: '2500000',
          remaining: '500000',
          excess: '0',
          planned: '0',
          unplanned: '500000',
          dueDate: '2027-01-25',
          links: [],
        },
      ],
      totals: {
        promised: '5000000',
        contributed: '4700000',
        remaining: '500000',
        excess: '200000',
        difference: '300000',
        planned: '0',
        unplanned: '500000',
      },
      candidates: [
        {
          operationId: id,
          kind: 'TRANSFER_IN',
          name: '',
          planned: '2027-01-10',
          due: '2027-01-10',
          contributed: '0',
          plannedOutstanding: '3000000',
          linked: false,
        },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.totals.remaining).toBe('500000');
    expect(parsed.data?.totals.excess).toBe('200000');
  });
});
