import { z } from 'zod';
import { describe, expect, test } from 'vitest';
import { buildPolicy } from '../../src/credit/policy.js';
import { CreditPolicyStore, StatementStore } from '../../src/storage/credit.js';
import { decodePauses, decodeSchedule, decodeVersions, SeriesPlanStore } from '../../src/storage/series.js';
import { PortfolioStorage } from '../../src/storage/portfolio.js';
import { SnapshotStore } from '../../src/storage/snapshots.js';
import { StorageFormatError } from '../../src/storage/common.js';

describe('storage adapters', () => {
  test('credit policy decodes legacy data and versioned envelopes', () => {
    const policy = buildPolicy(
      {
        start: '2026-12-01',
        source: '00000000-0000-4000-8000-000000000001',
        manual: [{ due: '2026-12-25', amount: '1000000' }],
      },
      '00000000-0000-4000-8000-000000000002',
    );
    const raw = z.json().parse(CreditPolicyStore.encode(policy));
    expect(CreditPolicyStore.decode(raw)).toEqual(policy);
    expect(CreditPolicyStore.decode({ $version: 1, data: raw })).toEqual(policy);
    expect(() => CreditPolicyStore.decode({ start: 'bad' })).toThrow(StorageFormatError);
  });

  test('credit statements round-trip and legacy entries without userId are accepted', () => {
    const legacy = [
      {
        previous: {
          debt: '0',
          available: '0',
          minimum: '0',
          interest: '0',
          free: '0',
          due: '2026-12-01',
          grace: '0',
        },
        current: {
          debt: '1',
          available: '1',
          minimum: '1',
          interest: '1',
          free: '1',
          due: '2026-12-02',
          grace: '1',
        },
        date: '2026-12-01',
        charged: false,
        at: '2026-12-01T00:00:00.000Z',
      },
    ];
    expect(StatementStore.decode(legacy)).toHaveLength(1);
    expect(StatementStore.decode(null)).toEqual([]);
    expect(() => StatementStore.decode([{ broken: true }])).toThrow(StorageFormatError);
  });

  test('series schedule, versions and pauses decode and encode', () => {
    const schedule = decodeSchedule({
      start: '2026-12-01',
      unit: 'MONTH',
      interval: 1,
      weekdays: [1],
      days: [1],
      ordinal: 1,
      weekday: 1,
      offset: 0,
      months: [],
      dates: [],
      missing: 'LAST',
      weekend: 'KEEP',
      calendar: 'WEEK',
    });
    expect(decodeSchedule(SeriesPlanStore.encodeSchedule(schedule))).toEqual(schedule);
    const versions = decodeVersions([
      {
        from: '',
        plan: {
          name: 'Аренда',
          kind: 'EXPENSE',
          amount: '10000',
          categoryId: null,
          accountId: null,
          comment: '',
          tags: [],
        },
      },
    ]);
    expect(decodeVersions(SeriesPlanStore.encodeVersions(versions))).toEqual(versions);
    const pauses = decodePauses([{ from: '2026-12-10', until: '2026-12-12' }]);
    expect(decodePauses(SeriesPlanStore.encodePauses(pauses))).toEqual(pauses);
    expect(() => decodePauses([{ from: 1 }])).toThrow(StorageFormatError);
  });

  test('portfolio JSON columns are parsed on the boundary', () => {
    const lastMove = {
      id: '00000000-0000-4000-8000-000000000001',
      userId: '00000000-0000-4000-8000-000000000002',
      undo: 'undo-token',
      states: [
        {
          id: '00000000-0000-4000-8000-000000000003',
          due: '2026-12-10',
          planned: '2026-12-10',
          exception: false,
          manualDate: false,
          provisional: false,
        },
      ],
      expected: 'digest',
      schedule: null,
    };
    expect(PortfolioStorage.decodeLastMove(PortfolioStorage.encodeLastMove(lastMove))).toEqual(lastMove);
    expect(PortfolioStorage.decodeInitialPlan({ date: '2026-12-10', amount: '10000' })).toEqual({
      date: '2026-12-10',
      amount: '10000',
    });
    expect(PortfolioStorage.decodeInitialPlan(null)).toBeNull();
    expect(PortfolioStorage.decodeCalendarChanges([{ name: 'Аренда', before: 'a', after: 'b' }])).toEqual([
      { name: 'Аренда', before: 'a', after: 'b' },
    ]);
    expect(() => PortfolioStorage.decodeLastMove({ id: 'bad' })).toThrow(StorageFormatError);
  });

  test('snapshot plan and forecast reject corrupted forms', () => {
    expect(() =>
      SnapshotStore.decodePlan({
        accounts: [],
        operations: [],
        minimum: '0',
      }),
    ).not.toThrow();
    expect(() =>
      SnapshotStore.decodeForecast({ asOf: '2026-12-01', through: '2026-12-02', days: [{ date: 'bad' }] }),
    ).toThrow(StorageFormatError);
  });
});
test('credit policy preserves independent, linked and unset interest limits', () => {
  const base = { start: '2026-01-01', mode: 'EACH', planning: 'ONLY' };
  const limit = { start: base.start, period: 'DAYS', days: 30, cycle: 30, cap: '0', applies: ['WITHDRAW'] };
  for (const interestLimit of [limit, 'LINKED'] as const) {
    const decoded = CreditPolicyStore.decode({ ...base, interestLimit });
    expect(CreditPolicyStore.decode(z.json().parse(CreditPolicyStore.encode(decoded))).interestLimit).toEqual(
      interestLimit === 'LINKED' ? interestLimit : { ...interestLimit, monthDay: 1 },
    );
  }
  expect(CreditPolicyStore.decode(base).interestLimit).toBeUndefined();
  expect(() => CreditPolicyStore.decode({ ...base, interestLimit: { ...limit, days: 0 } })).toThrow(
    StorageFormatError,
  );
});
