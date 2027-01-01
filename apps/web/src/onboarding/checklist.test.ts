import { expect, test } from 'vitest';
import type { Intro, Portfolio } from '@mintyflow/contracts';
import { checklistRows } from './checklist';

function item(overrides: Partial<Portfolio> = {}): Portfolio {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    name: 'Личный',
    color: '#059669',
    minimum: '0',
    archived: false,
    calendar: { loaded: false, available: false, offer: false, changes: [] },
    series: [],
    templates: [],
    categories: [],
    cancelledTransfers: 0,
    rows: [],
    banks: [],
    types: [],
    accounts: [],
    totals: { free: '0', net: '0', savings: '0', borrowed: '0' },
    role: 'OWNER',
    members: [],
    invites: 0,
    hasGoals: false,
    envelopes: [],
    credits: [],
    ...overrides,
  };
}

function intro(overrides: Partial<Intro> = {}): Intro {
  return {
    revision: 0,
    status: 'finished',
    goals: ['planning', 'savings'],
    completed: [],
    links: {},
    hidden: false,
    family: false,
    ...overrides,
  };
}

test('viewer and archived portfolios do not get editable checklist actions', () => {
  expect(checklistRows(item({ role: 'VIEWER' }), intro({ goals: [] }))).toEqual([]);
  expect(checklistRows(item({ archived: true }), intro({ goals: [] }))).toEqual([]);
});

test('checklist follows selected goals and puts the next pending step first', () => {
  const loans = checklistRows(
    item({ accounts: [{ base: 'DEBIT' }] as Portfolio['accounts'] }),
    intro({ goals: ['loans'] }),
  );
  expect(loans.map((row) => row.key)).toEqual(['loan', 'account']);
  expect(loans[0]).toMatchObject({ key: 'loan', done: false });
  expect(loans[1]).toMatchObject({ key: 'account', done: true });

  const family = checklistRows(
    item({ series: [{ id: 's' }] as Portfolio['series'], members: [{ id: 'm' }] as Portfolio['members'] }),
    intro({ goals: ['family'], family: true }),
  );
  expect(family.find((row) => row.key === 'family')).toMatchObject({ done: true });
  expect(family[0]?.done).toBe(false);
  expect(family.at(-1)?.done).toBe(true);
});

test('checklist does not offer invitations to a manager and keeps completed items behind pending ones', () => {
  const manager = checklistRows(
    item({ role: 'MANAGER', accounts: [{ base: 'DEBIT' }] as Portfolio['accounts'] }),
    intro({ goals: ['family'], family: true }),
  );
  expect(manager.some((row) => row.key === 'family')).toBe(false);

  const done = checklistRows(
    item({
      series: [{ id: 's' }] as Portfolio['series'],
      envelopes: [{ id: 'e' }] as Portfolio['envelopes'],
      hasGoals: true,
    }),
    intro({ goals: ['planning', 'savings'] }),
  );
  expect(done[0]).toMatchObject({ key: 'account', done: false });
  expect(done.slice(1).every((row) => row.done)).toBe(true);
});
