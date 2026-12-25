import { describe, expect, test } from 'vitest';
import type { CreditPolicy } from '@mintyflow/contracts';
import { createCreditPolicyDraft, type CreditDraftState, type CreditPolicyDraftInput } from './credit-policy-draft';
import { ru } from './ru';

const source = '00000000-0000-4000-8000-000000000001';

function baseState(overrides: Partial<CreditDraftState> = {}): CreditDraftState {
  return {
    mode: 'CALENDAR',
    planning: 'AUTO',
    strategy: 'MIN',
    interestMode: 'CUSTOM',
    feePeriod: 'MONTH_DAY',
    interestPeriod: 'YEAR',
    recurring: true,
    manual: [],
    ...overrides,
  };
}

function baseValues(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    start: '2026-12-01',
    source,
    basis: 'EXCESS',
    accountLimit: '550000',
    cap: '40000',
    paidCap: '10000',
    feeRate: '3',
    low: '1000',
    high: '5000',
    annual: '24',
    interest: '125',
    minimum: '5000',
    rate: '5',
    minimumCap: '8',
    minimumStep: '100',
    percent: '10',
    fixed: '2500',
    leadDays: '2',
    days: '15',
    monthDay: '18',
    cycle: '30',
    grace: '45',
    closingDay: '18',
    paymentDay: '11',
    reset: '',
    paymentDue: '',
    reminders: '7, 3, 1',
    graceDays: '14,7',
    recurringDestination: source,
    recurringDay: '18',
    interestStart: '2026-12-01',
    interestDays: '20',
    interestCycle: '31',
    interestMonthDay: '5',
    interestCap: '20000',
    interestReset: '2026-12-31',
    'target-group1': '2027-01-11',
    ...overrides,
  };
}

function input(overrides: Partial<CreditPolicyDraftInput> = {}): CreditPolicyDraftInput {
  return {
    state: baseState(),
    values: baseValues(),
    multiple: {
      eligible: ['PURCHASE', 'WITHDRAW'],
      applies: ['WITHDRAW', 'TRANSFER'],
      alerts: ['PAYMENT', 'GRACE'],
      interestApplies: ['WITHDRAW', 'TRANSFER'],
    },
    cardLimit: '50000001',
    revision: 7,
    accounts: [{ id: source, name: 'Зарплатный' }],
    ...overrides,
  };
}

describe('credit policy draft', () => {
  test('collects modes, limits, minimum and recurring draw into one policy', () => {
    const draft = createCreditPolicyDraft(
      input({
        state: baseState({
          manual: [
            { due: '2027-01-11', amount: '3220,50', minimum: '5500', asOf: '2026-12-20' },
            { due: '', amount: '0' },
          ],
        }),
        existing: { start: '2026-01-01', draws: [] } as unknown as CreditPolicy,
      }),
    );
    expect(draft.sourceName).toBe('Зарплатный');
    expect(draft.policy).toMatchObject({
      start: '2026-12-01',
      source,
      mode: 'CALENDAR',
      planning: 'AUTO',
      strategy: 'MIN',
      closingDay: 18,
      paymentDay: 11,
      grace: 45,
      cycle: 30,
      eligible: ['PURCHASE', 'WITHDRAW'],
      basis: 'EXCESS',
      accountLimit: '55000000',
      cap: '4000000',
      paidCap: '1000000',
      feeRate: 300,
      low: '100000',
      high: '500000',
      applies: ['WITHDRAW', 'TRANSFER'],
      period: 'MONTH_DAY',
      monthDay: 18,
      days: 15,
      annual: 2400,
      interest: '12500',
      rate: 500,
      minimum: '500000',
      minimumCap: 800,
      minimumStep: '10000',
      percent: 1000,
      fixed: '250000',
      leadDays: 2,
      alerts: ['PAYMENT', 'GRACE'],
      reminders: [7, 3, 1],
      graceDays: [14, 7],
      recurringDraw: { day: 18, destination: source },
      manual: [{ due: '2027-01-11', amount: '322050', minimum: '550000', asOf: '2026-12-20' }],
      targets: { group1: '2027-01-11' },
      revision: 7,
      interestLimit: {
        start: '2026-12-01',
        period: 'YEAR',
        days: 20,
        cycle: 31,
        monthDay: 5,
        cap: '2000000',
        applies: ['WITHDRAW', 'TRANSFER'],
        reset: '2026-12-31',
        used: '0',
      },
    });
    expect(draft.policy.draws).toEqual([]);
  });

  test.each([
    ['MANUAL', 'MANUAL', 'ONLY', ['PURCHASE'], 31, 55, 17, 12],
    ['CYCLE', 'CYCLE', 'OFFER', ['WITHDRAW'], 45, 20, 17, 12],
    ['CALENDAR', 'CALENDAR', 'AUTO', ['PURCHASE'], 31, 55, 18, 11],
    ['FIRST', 'FIRST', 'ONLY', ['PURCHASE'], 31, 55, 17, 12],
    ['EACH', 'EACH', 'ONLY', ['PURCHASE'], 31, 55, 17, 12],
  ] as const)(
    'handles %s grace mode',
    (mode, expectedMode, planning, eligible, cycle, grace, closingDay, paymentDay) => {
      const existing = {
        start: '2026-01-01',
        eligible: ['PURCHASE'],
        cycle: 31,
        grace: 55,
        closingDay: 17,
        paymentDay: 12,
      } as unknown as CreditPolicy;
      const values = baseValues({
        cycle: mode === 'CYCLE' ? '45' : '',
        grace: mode === 'CYCLE' ? '20' : '',
        closingDay: mode === 'CALENDAR' ? '18' : '',
        paymentDay: mode === 'CALENDAR' ? '11' : '',
      });
      const draft = createCreditPolicyDraft(
        input({
          existing,
          state: baseState({ mode, planning, interestMode: 'NONE' }),
          values,
          multiple: { eligible },
        }),
      );
      expect(draft.policy).toMatchObject({
        mode: expectedMode,
        planning,
        eligible,
        cycle,
        grace,
        closingDay,
        paymentDay,
      });
    },
  );

  test('manual mode keeps the existing eligible kinds and ignores the form field', () => {
    const draft = createCreditPolicyDraft(
      input({
        existing: { start: '2026-01-01', eligible: ['PURCHASE'] } as unknown as CreditPolicy,
        state: baseState({ mode: 'MANUAL', interestMode: 'NONE' }),
        multiple: { eligible: ['WITHDRAW'] },
      }),
    );
    expect(draft.policy.eligible).toEqual(['PURCHASE']);
  });

  test('supports all interest limit modes and keeps used counter only for the same reset', () => {
    const existing = {
      start: '2026-01-01',
      interestLimit: {
        start: '2026-01-01',
        period: 'MONTH',
        days: 30,
        cycle: 30,
        monthDay: 1,
        cap: '100',
        applies: ['WITHDRAW'],
        reset: '2026-12-25',
        used: '500',
      },
    } as unknown as CreditPolicy;
    const none = createCreditPolicyDraft(input({ state: baseState({ interestMode: 'NONE' }) }));
    expect(none.policy.interestLimit).toBeUndefined();
    const linked = createCreditPolicyDraft(input({ state: baseState({ interestMode: 'LINKED' }) }));
    expect(linked.policy.interestLimit).toBe('LINKED');
    const sameReset = createCreditPolicyDraft(
      input({
        existing,
        state: baseState({ interestMode: 'CUSTOM', interestPeriod: 'MONTH' }),
        values: baseValues({
          interestStart: '2026-01-01',
          interestPeriod: 'MONTH',
          interestCap: '100',
          interestReset: '2026-12-25',
        }),
      }),
    );
    expect(sameReset.policy.interestLimit).toMatchObject({ reset: '2026-12-25', used: '500' });
    const newReset = createCreditPolicyDraft(
      input({
        existing,
        state: baseState({ interestMode: 'CUSTOM', interestPeriod: 'MONTH' }),
        values: baseValues({
          interestStart: '2026-01-01',
          interestPeriod: 'MONTH',
          interestCap: '100',
          interestReset: '2026-12-26',
        }),
      }),
    );
    expect(newReset.policy.interestLimit).toMatchObject({ reset: '2026-12-26', used: '0' });
  });

  test('defaults minimum and percent values and handles disabled recurring draw', () => {
    const draft = createCreditPolicyDraft(
      input({
        state: baseState({ recurring: false, interestMode: 'NONE' }),
        values: baseValues({ percent: '', fixed: '', recurringDestination: '', minimumCap: '0', minimumStep: '0' }),
      }),
    );
    expect(draft.policy).toMatchObject({
      percent: 10000,
      fixed: '0',
      minimumCap: 0,
      minimumStep: '0',
      recurringDraw: null,
    });
    const noDestination = createCreditPolicyDraft(
      input({
        state: baseState({ recurring: true, interestMode: 'NONE' }),
        values: baseValues({ recurringDestination: '' }),
      }),
    );
    expect(noDestination.policy.recurringDraw).toBeNull();
  });

  test('adds inclusive recurring draw with default day and resolves source name', () => {
    const draft = createCreditPolicyDraft(
      input({
        state: baseState({ recurring: true, interestMode: 'NONE' }),
        values: baseValues({ recurringDestination: source, recurringDay: '' }),
      }),
    );
    expect(draft.policy.recurringDraw).toEqual({ day: 1, destination: source });
    expect(draft.sourceName).toBe('Зарплатный');
  });

  test.each([
    ['minimum', 'abc'],
    ['rate', '10,125'],
    ['interest', 'нет'],
    ['cap', ''],
  ])('rejects invalid %s value %j', (key, value) => {
    expect(() => createCreditPolicyDraft(input({ values: baseValues({ [key]: value }) }))).toThrow(ru.invalidMoney);
  });

  test('rejects invalid custom interest cap and manual obligation amount', () => {
    expect(() =>
      createCreditPolicyDraft(
        input({ values: baseValues({ interestCap: 'x' }), state: baseState({ interestMode: 'CUSTOM' }) }),
      ),
    ).toThrow(ru.invalidMoney);
    expect(() =>
      createCreditPolicyDraft(input({ state: baseState({ manual: [{ due: '2027-01-11', amount: 'x' }] }) })),
    ).toThrow(ru.invalidMoney);
  });
});
