import { expect, test } from 'vitest';
import { digestInterval } from '../../src/notification-digest-time.js';
import {
  buildDigests,
  groupDigestChanges,
  type DigestChange,
  type DigestItem,
  type DigestOptions,
} from '../../src/notification-digest.js';

const daily = { frequency: 'daily', time: '02:30' } as const;

test.each([
  ['2026-03-08T06:59:59Z', '2026-03-07', '2026-03-07T07:30:00Z', '2026-03-08T07:00:00Z'],
  ['2026-03-08T07:00:00Z', '2026-03-08', '2026-03-08T07:00:00Z', '2026-03-09T06:30:00Z'],
])('moves the missing New York minute to the start of the next hour at %s', (now, date, scheduled, next) => {
  expect(digestInterval(daily, 'America/New_York', new Date(now))).toMatchObject({
    date,
    scheduledAt: new Date(scheduled),
    nextAt: new Date(next),
  });
});

test('both copies of a repeated hour have one slot, including the second 01:10', () => {
  const results = ['05:30', '06:10', '06:30'].map((time) =>
    digestInterval({ ...daily, time: '01:30' }, 'America/New_York', new Date('2026-11-01T' + time + 'Z')),
  );
  for (const result of results)
    expect(result).toEqual({
      from: '2026-10-31',
      date: '2026-11-01',
      scheduledAt: new Date('2026-11-01T05:30Z'),
      nextAt: new Date('2026-11-02T06:30Z'),
    });
});

test('weekly schedule uses local ISO weekday and crosses the calendar year', () => {
  expect(
    digestInterval({ frequency: 'weekly', day: 1, time: '00:15' }, 'Asia/Kathmandu', new Date('2027-01-03T18:30Z')),
  ).toEqual({
    from: '2026-12-28',
    date: '2027-01-04',
    scheduledAt: new Date('2027-01-03T18:30Z'),
    nextAt: new Date('2027-01-10T18:30Z'),
  });
});

test.each([
  ['2026', '28'],
  ['2028', '29'],
])('monthly day 31 clamps in February %s and recovers in March', (year, last) => {
  const schedule = { frequency: 'monthly', day: 31, time: '09:00' } as const;
  const slot = digestInterval(schedule, 'Europe/Moscow', new Date(year + '-03-30T12:00Z'));
  expect(slot).toEqual({
    from: year + '-01-31',
    date: year + '-02-' + last,
    scheduledAt: new Date(year + '-02-' + last + 'T06:00Z'),
    nextAt: new Date(year + '-03-31T06:00Z'),
  });
  expect(digestInterval(schedule, 'Europe/Moscow', slot.nextAt).from).toBe(slot.date);
});

const interval = digestInterval(daily, 'UTC', new Date('2026-12-30T12:00Z'));
const options: DigestOptions = {
  channels: ['center', 'push', 'email', 'push'],
  portfolioIds: [],
  sections: ['income', 'risks'],
  splitByPortfolio: false,
};
const row: DigestItem = {
  portfolioId: 'p',
  id: '1',
  date: interval.from,
  type: 'INCOME',
  section: 'income',
  importance: 'normal',
  money: { currency: 'RUB', minor: 9007199254740993n },
};
const input = {
  userId: 'user',
  scheduleId: 'rule',
  interval,
  options,
  accessiblePortfolioIds: ['p', 'q'],
  items: [
    row,
    row,
    { ...row, portfolioId: 'q', money: { currency: 'RUB', minor: 7n } },
    { ...row, id: '2', money: { currency: 'USD', minor: 150n } },
    { ...row, id: '3', section: 'expenses' as const },
    { ...row, portfolioId: 'revoked' },
  ],
};

test('aggregates only selected sections by original currency and issues one key per channel', () => {
  const result = buildDigests(input);
  expect(result.map((r) => r.channel)).toEqual(['center', 'push', 'email']);
  expect(result[0]?.items).toHaveLength(3);
  expect(result[0]?.totals).toEqual([
    { section: 'income', type: null, currency: 'RUB', minor: '9007199254741000' },
    { section: 'income', type: null, currency: 'USD', minor: '150' },
  ]);
  const existingKeys = new Set(result.map((r) => r.key));
  expect(buildDigests({ ...input, items: [row], existingKeys })).toEqual([]);
  expect(buildDigests({ ...input, userId: 'other', existingKeys })).toHaveLength(3);
  expect(
    buildDigests({ ...input, interval: digestInterval(daily, 'UTC', interval.nextAt), existingKeys }),
  ).toHaveLength(3);
});

test('scenario 18 removes revoked portfolios even when the source has stale rows', () => {
  const split = { ...options, splitByPortfolio: true, channels: ['center'] as const };
  const result = buildDigests({ ...input, options: split });
  expect(result.map((r) => r.portfolioId)).toEqual(['p', 'q']);
  expect(new Set(result.map((r) => r.key)).size).toBe(2);
  expect(buildDigests({ ...input, options: { ...split, portfolioIds: ['q', 'revoked'] } })).toEqual([result[1]]);
  expect(
    buildDigests({
      ...input,
      accessiblePortfolioIds: ['q'],
      options: { ...split, portfolioIds: ['p'], skipEmpty: false },
    }),
  ).toEqual([]);
  expect(buildDigests({ ...input, items: [] })).toEqual([]);
  expect(buildDigests({ ...input, items: [], options: { ...split, skipEmpty: false } })).toHaveLength(2);
  expect(buildDigests({ ...input, options: { ...options, channels: [] } })).toEqual([]);
});

test('groups by participant, portfolio and type for a half-open quarter hour and retains critical changes', () => {
  const change = (id: string, ms: number, extra: Partial<DigestChange> = {}): DigestChange => ({
    id,
    at: new Date(ms),
    actorId: 'alice',
    portfolioId: 'p',
    type: 'edit',
    importance: 'normal',
    ...extra,
  });
  const first = change('a', 0);
  const risk = change('b', 899999, { importance: 'critical' });
  const events = [
    risk,
    first,
    first,
    change('c', 900000),
    change('d', 10, { actorId: 'bob' }),
    change('e', 11, { portfolioId: 'q' }),
    change('f', 12, { type: 'delete' }),
    change('g', 13, { portfolioId: 'revoked' }),
  ];
  const groups = groupDigestChanges(events, ['p', 'q']);
  expect(groups).toHaveLength(5);
  expect(groups[0]).toEqual({ first, events: [first, risk], highlights: [risk] });
  expect(groups.at(-1)?.first.id).toBe('c');
  const batch = [
    change('i', 0, { importId: 'batch' }),
    change('j', 1800000, { importId: 'batch', type: 'create', importance: 'important' }),
  ];
  expect(groupDigestChanges(batch, ['p'])).toEqual([{ first: batch[0], events: batch, highlights: [batch[1]] }]);
});
