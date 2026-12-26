import { describe, expect, test } from 'vitest';
import {
  calculateFamilyMonth,
  familyCandidates,
  operationProgress,
  type FamilyMonthLink,
  type FamilyMonthOperation,
  type FamilyMonthPerson,
} from '../../src/family-contributions-model.js';

const anna = '00000000-0000-4000-8000-000000000001';
const boris = '00000000-0000-4000-8000-000000000002';
const vera = '00000000-0000-4000-8000-000000000003';
const portfolioId = '00000000-0000-4000-8000-000000000010';

function operation(
  id: string,
  amount: bigint,
  payments: { date: string; amount: bigint }[],
  overrides: Partial<FamilyMonthOperation> = {},
): FamilyMonthOperation {
  return {
    id,
    kind: 'TRANSFER_IN',
    name: '',
    planned: '2027-01-10',
    due: '2027-01-10',
    amount,
    closed: false,
    cancelled: false,
    payments,
    ...overrides,
  };
}

function link(
  id: string,
  pledgeId: string,
  beneficiaryId: string | null,
  op: FamilyMonthOperation,
): FamilyMonthLink {
  return { id, pledgeId, beneficiaryId, createdAt: '2027-01-01T00:00:00.000Z', operation: op };
}

const people: FamilyMonthPerson[] = [
  { id: anna, label: 'anna@family.test', role: 'OWNER', active: true },
  { id: boris, label: 'boris@family.test', role: 'MANAGER', active: true },
  { id: vera, label: 'vera@family.test', role: 'VIEWER', active: true },
];

describe('family contribution month calculation', () => {
  test('reproduces the January example without netting excess against debt', () => {
    const month = calculateFamilyMonth({
      portfolioId,
      month: '2027-01',
      people,
      pledges: [
        { id: 'pledge-anna', participantId: anna, promised: 3_000_000n, dueDate: '2027-01-25' },
        { id: 'pledge-boris', participantId: boris, promised: 2_000_000n, dueDate: '2027-01-20' },
      ],
      links: [
        link(
          'l1',
          'pledge-anna',
          anna,
          operation('op-1', 1_000_000n, [{ date: '2027-01-05', amount: 1_000_000n }], { closed: true }),
        ),
        link(
          'l2',
          'pledge-anna',
          anna,
          operation('op-2', 1_500_000n, [{ date: '2027-01-15', amount: 1_500_000n }], { closed: true }),
        ),
        link(
          'l3',
          'pledge-boris',
          boris,
          operation('op-3', 2_200_000n, [{ date: '2027-01-12', amount: 2_200_000n }], { closed: true }),
        ),
      ],
    });
    expect(month.rows).toEqual([
      expect.objectContaining({
        participantId: anna,
        label: 'anna@family.test',
        role: 'OWNER',
        active: true,
        promised: '3000000',
        contributed: '2500000',
        remaining: '500000',
        excess: '0',
        planned: '0',
        unplanned: '500000',
        dueDate: '2027-01-25',
      }),
      expect.objectContaining({
        participantId: boris,
        promised: '2000000',
        contributed: '2200000',
        remaining: '0',
        excess: '200000',
        planned: '0',
        unplanned: '0',
        dueDate: '2027-01-20',
      }),
      expect.objectContaining({
        participantId: vera,
        promised: '0',
        contributed: '0',
        remaining: '0',
        excess: '0',
        planned: '0',
        unplanned: '0',
        dueDate: null,
      }),
    ]);
    expect(month.totals).toEqual({
      promised: '5000000',
      contributed: '4700000',
      remaining: '500000',
      excess: '200000',
      difference: '300000',
      planned: '0',
      unplanned: '500000',
    });
    expect(month.deadline).toBe('2027-01-25');
    expect(month.rows[0]!.links.map((item) => item.actualDates)).toEqual([
      [{ date: '2027-01-05', amount: '1000000' }],
      [{ date: '2027-01-15', amount: '1500000' }],
    ]);
  });

  test('separates planned and confirmed transfers and recalculates on cancellation', () => {
    const planned = operation('op-plan', 1_000_000n, [{ date: '2027-02-03', amount: 400_000n }]);
    const pledge = { id: 'pledge', participantId: anna, promised: 1_000_000n, dueDate: null };
    const base = {
      portfolioId,
      month: '2027-02',
      people: [people[0]!],
      pledges: [pledge],
      links: [link('l1', 'pledge', anna, planned)],
    };
    const partial = calculateFamilyMonth(base);
    expect(partial.rows[0]).toMatchObject({
      promised: '1000000',
      contributed: '400000',
      remaining: '600000',
      planned: '600000',
      unplanned: '0',
    });
    const cancelled = calculateFamilyMonth({
      ...base,
      links: [link('l1', 'pledge', anna, { ...planned, cancelled: true })],
    });
    expect(cancelled.rows[0]).toMatchObject({
      promised: '1000000',
      contributed: '400000',
      remaining: '600000',
      planned: '0',
      unplanned: '600000',
    });
    expect(operationProgress({ ...planned, closed: true })).toEqual({ contributed: 400_000n, planned: 0n });
    expect(operationProgress({ ...planned, cancelled: true })).toEqual({ contributed: 400_000n, planned: 0n });
  });

  test('tracks a participant without a pledge and a deleted participant', () => {
    const month = calculateFamilyMonth({
      portfolioId,
      month: '2027-03',
      people: [people[0]!, { id: vera, label: 'vera@family.test', role: null, active: false }],
      pledges: [{ id: 'deleted-pledge', participantId: null, promised: 100_000n, dueDate: '2027-03-31' }],
      links: [
        link(
          'l1',
          'deleted-pledge',
          null,
          operation('op-del', 100_000n, [{ date: '2027-03-05', amount: 100_000n }], { closed: true }),
        ),
        link(
          'l2',
          'deleted-pledge',
          vera,
          operation('op-vera', 200_000n, [{ date: '2027-03-06', amount: 200_000n }], { closed: true }),
        ),
      ],
    });
    expect(month.rows.find((row) => row.participantId === null)).toMatchObject({
      label: 'Удалённый участник',
      role: null,
      active: false,
      promised: '100000',
      contributed: '100000',
      remaining: '0',
    });
    expect(month.rows.find((row) => row.participantId === vera)).toMatchObject({
      label: 'vera@family.test',
      role: null,
      active: false,
      promised: '0',
      contributed: '200000',
      excess: '200000',
      remaining: '0',
    });
    expect(month.totals).toMatchObject({
      promised: '100000',
      contributed: '300000',
      excess: '200000',
      difference: '-200000',
    });
  });

  test('lists candidate operations with linked flags and hides cancelled plans', () => {
    const active = operation('op-active', 1_000_000n, [{ date: '2027-01-05', amount: 250_000n }]);
    const cancelled = operation('op-cancelled', 500_000n, [], { cancelled: true });
    const candidates = familyCandidates([active, cancelled], new Set(['op-active']));
    expect(candidates).toEqual([
      {
        operationId: 'op-active',
        kind: 'TRANSFER_IN',
        name: '',
        planned: '2027-01-10',
        due: '2027-01-10',
        contributed: '250000',
        plannedOutstanding: '750000',
        linked: true,
      },
    ]);
  });
});
