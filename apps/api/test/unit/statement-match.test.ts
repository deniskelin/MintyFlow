import { describe, expect, test } from 'vitest';
import {
  classifyImportRows,
  importKey,
  isMatchablePlan,
  matchPlan,
  matchPlans,
  type ImportMatchRow,
  type ImportPlan,
} from '../../src/statement-match.js';

function plan(overrides: Partial<ImportPlan> = {}): ImportPlan {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    kind: 'EXPENSE',
    due: '2027-07-05',
    planned: '2027-07-05',
    amount: 90000n,
    paid: 0n,
    outstanding: 90000n,
    accountId: 'acc-1',
    categoryId: null,
    name: 'Интернет',
    comment: '',
    tags: [],
    revision: 0,
    closed: false,
    cancelled: false,
    ...overrides,
  };
}

function row(overrides: Partial<ImportMatchRow> = {}): ImportMatchRow {
  return {
    kind: 'EXPENSE',
    date: '2027-07-06',
    amount: 95000n,
    accountId: 'acc-1',
    name: 'Интернет',
    done: true,
    ...overrides,
  };
}

describe('statement match', () => {
  test('matches another date and amount with an explanation', () => {
    const candidate = matchPlan(row(), plan());
    expect(candidate).toMatchObject({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Интернет',
      due: '2027-07-05',
      planned: '2027-07-05',
      amount: 90000n,
      paid: 0n,
      outstanding: 90000n,
      dateDeltaDays: 1,
      amountDelta: 5000n,
    });
    expect(candidate?.reasons).toEqual(['direction', 'account', 'near-date', 'amount-more', 'name']);
  });

  test('keeps the open account compatible and rejects an account mismatch', () => {
    expect(matchPlan(row(), plan({ accountId: null }))?.reasons).toContain('open-account');
    expect(matchPlan(row(), plan({ accountId: 'acc-2' }))).toBeNull();
    expect(matchPlan(row({ accountId: null }), plan({ accountId: null }))).toBeNull();
  });

  test('rejects other directions, dates outside the window and unrelated descriptions', () => {
    expect(matchPlan(row(), plan({ kind: 'INCOME' }))).toBeNull();
    expect(matchPlan(row({ date: '2027-07-13' }), plan({ due: '2027-07-05' }))).toBeNull();
    expect(matchPlan(row({ date: '2027-07-12' }), plan({ due: '2027-07-05' }))?.dateDeltaDays).toBe(7);
    expect(matchPlan(row({ name: 'Продукты', amount: 70000n }), plan())).toBeNull();
    expect(
      matchPlan(row({ name: 'Продукты', categoryId: 'food', amount: 70000n }), plan({ categoryId: 'internet' })),
    ).toBeNull();
  });

  test('treats equal amounts and category or comment matches as evidence', () => {
    expect(matchPlan(row({ date: '2027-07-05', name: '', amount: 90000n }), plan())?.reasons).toEqual([
      'direction',
      'account',
      'same-date',
      'amount-equal',
    ]);
    expect(
      matchPlan(row({ name: 'Оплата', categoryId: 'internet' }), plan({ categoryId: 'internet' }))?.reasons,
    ).toContain('category');
    expect(
      matchPlan(row({ name: 'Оплата', comment: 'домашний интернет' }), plan({ comment: 'Интернет' }))?.reasons,
    ).toContain('comment');
    expect(
      matchPlan(row({ name: 'Интернет', tags: ['Дом'] }), plan({ tags: ['дом', 'связь'] }))?.reasons,
    ).toContain('tags');
  });

  test('special operations are never plain plan matches', () => {
    for (const special of [
      { group: 'g' },
      { transfer: 'TRANSFER' },
      { sourceId: 'source' },
      { creditKey: 'card:draw/1' },
      { creditTransfer: true },
      { loanPenalty: '100' },
      { hasRefunds: true },
      { closed: true },
      { cancelled: true },
      { outstanding: 0n },
    ]) {
      expect(isMatchablePlan(plan(special))).toBe(false);
      expect(matchPlan(row(), plan(special))).toBeNull();
    }
    expect(isMatchablePlan(plan())).toBe(true);
  });

  test('several similar plans are ambiguous and only one is suggested when clearly better', () => {
    const first = plan();
    const second = plan({
      id: '00000000-0000-4000-8000-000000000002',
      due: '2027-07-06',
      planned: '2027-07-06',
    });
    const ambiguous = matchPlans(row(), [first, second]);
    expect(ambiguous.plans).toHaveLength(2);
    expect(ambiguous.ambiguous).toBe(true);
    expect(ambiguous.suggestedPlanId).toBeNull();

    const exact = matchPlans(row({ name: 'Интернет', date: '2027-07-05', amount: 90000n }), [
      first,
      plan({
        id: '00000000-0000-4000-8000-000000000003',
        name: 'Связь',
        categoryId: 'other',
        due: '2027-07-06',
        planned: '2027-07-06',
      }),
    ]);
    expect(exact.plans).toHaveLength(2);
    expect(exact.suggestedPlanId).toBe(first.id);
  });

  test('classifies recorded rows, plan matches, new rows and within-file duplicates', () => {
    const recorded = plan({
      id: '00000000-0000-4000-8000-000000000010',
      due: '2027-07-01',
      planned: '2027-07-01',
    });
    const rows = [
      row({ date: '2027-07-01', amount: 50000n, name: 'Магазин' }),
      row({ date: '2027-07-01', amount: 50000n, name: 'Магазин' }),
      row(),
      row(),
      row({ date: '2027-07-09', name: 'Кафе', amount: 30000n }),
    ];
    const result = classifyImportRows(rows, {
      facts: [{ kind: 'EXPENSE', date: '2027-07-01', amount: 50000n, accountId: 'acc-1' }],
      openPlans: [{ kind: 'EXPENSE', due: '2027-07-05', amount: 90000n, accountId: 'acc-1' }],
      plans: [plan()],
    });
    expect(result.infos.map((info) => info.classification)).toEqual([
      'already-recorded',
      'already-recorded',
      'plan-match',
      'plan-match',
      'new',
    ]);
    expect(result.duplicates).toEqual([0, 1, 3]);
    expect(result.infos[2]!.suggestedPlanId).toBe(plan().id);
    expect(result.infos[2]!.duplicate).toBe(false);
    expect(result.infos[3]!.duplicate).toBe(true);
    expect(recorded.id).not.toBe(plan().id);

    const planned = classifyImportRows(
      [
        { kind: 'INCOME', date: '2027-07-10', amount: 10000n, accountId: null, done: false },
        { kind: 'INCOME', date: '2027-07-10', amount: 10000n, accountId: null, done: false },
      ],
      { facts: [], openPlans: [], plans: [] },
    );
    expect(planned.infos.map((info) => info.classification)).toEqual(['new', 'new']);
    expect(planned.duplicates).toEqual([1]);

    const duplicatePlan = classifyImportRows(
      [{ kind: 'EXPENSE', date: '2027-07-05', amount: 90000n, accountId: 'acc-1', done: false }],
      {
        facts: [],
        openPlans: [{ kind: 'EXPENSE', due: '2027-07-05', amount: 90000n, accountId: 'acc-1' }],
        plans: [],
      },
    );
    expect(duplicatePlan.infos[0]).toMatchObject({ classification: 'already-recorded', duplicate: true });
    expect(duplicatePlan.duplicates).toEqual([0]);
    expect(importKey('EXPENSE', '2027-07-05', 90000n, null)).toBe('EXPENSE|2027-07-05|90000|');
  });
});
