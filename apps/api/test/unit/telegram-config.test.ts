import { afterEach, describe, expect, test } from 'vitest';
import {
  defaultNotificationEvents,
  linkTokenTtlMs,
  loginRequestTtlMs,
  mergeEvents,
  parseEventsInput,
  validClock,
} from '../../src/telegram-config.js';

const originalTtl = process.env.TEST_TELEGRAM_TTL_MS;

afterEach(() => {
  if (originalTtl === undefined) delete process.env.TEST_TELEGRAM_TTL_MS;
  else process.env.TEST_TELEGRAM_TTL_MS = originalTtl;
});

describe('Telegram notification config', () => {
  test('parses partial event overrides and rejects invalid values', () => {
    expect(parseEventsInput(undefined)).toEqual({});
    expect(parseEventsInput({})).toEqual({});
    expect(
      parseEventsInput({
        upcoming: { enabled: false, daysBefore: 0 },
        overdue: { enabled: true },
        cashGap: { enabled: false, daysAhead: 30 },
        credit: { enabled: false },
        ownership: { enabled: false },
        portfolioDeleted: { enabled: true },
        unknown: { enabled: true },
      }),
    ).toEqual({
      upcoming: { enabled: false, daysBefore: 0 },
      overdue: { enabled: true },
      cashGap: { enabled: false, daysAhead: 30 },
      credit: { enabled: false },
      ownership: { enabled: false },
      portfolioDeleted: { enabled: true },
    });
    expect(() => parseEventsInput({ upcoming: { enabled: 'yes' } })).toThrow();
    expect(() => parseEventsInput({ upcoming: { daysBefore: 15 } })).toThrow();
    expect(() => parseEventsInput({ cashGap: { daysAhead: 0 } })).toThrow();
    expect(() => parseEventsInput({ overdue: { enabled: 1 } })).toThrow();
    expect(() => parseEventsInput({ ownership: { enabled: 1 } })).toThrow();
  });

  test('merges defaults, user settings and portfolio overrides in order', () => {
    const merged = mergeEvents(
      {
        upcoming: { enabled: false, daysBefore: 5 },
        overdue: { enabled: false },
        cashGap: { enabled: false, daysAhead: 10 },
        ownership: { enabled: false },
      },
      {
        upcoming: { enabled: true },
        overdue: { enabled: true },
        credit: { enabled: false },
        portfolioDeleted: { enabled: false },
      },
    );
    expect(merged).toEqual({
      upcoming: { enabled: true, daysBefore: 5 },
      overdue: { enabled: true },
      cashGap: { enabled: false, daysAhead: 10 },
      credit: { enabled: false },
      ownership: { enabled: false },
      portfolioDeleted: { enabled: false },
    });
    expect(defaultNotificationEvents).toEqual({
      upcoming: { enabled: true, daysBefore: 2 },
      overdue: { enabled: true },
      cashGap: { enabled: true, daysAhead: 7 },
      credit: { enabled: true },
      ownership: { enabled: true },
      portfolioDeleted: { enabled: true },
    });
    expect(mergeEvents('broken', { upcoming: { daysBefore: 999 } })).toEqual(defaultNotificationEvents);
  });

  test('validClock accepts empty clearing and HH:MM only', () => {
    expect(validClock(undefined)).toBeNull();
    expect(validClock(null)).toBeNull();
    expect(validClock('')).toBeNull();
    expect(validClock('00:00')).toBe('00:00');
    expect(validClock('23:59')).toBe('23:59');
    expect(() => validClock('24:00')).toThrow();
    expect(() => validClock('9:00')).toThrow();
    expect(() => validClock(1200)).toThrow();
  });

  test('token TTLs use normal defaults and can be shortened by test env', () => {
    delete process.env.TEST_TELEGRAM_TTL_MS;
    expect(linkTokenTtlMs()).toBe(15 * 60_000);
    expect(loginRequestTtlMs()).toBe(5 * 60_000);

    process.env.TEST_TELEGRAM_TTL_MS = '4000';
    expect(linkTokenTtlMs()).toBe(4000);
    expect(loginRequestTtlMs()).toBe(4000);

    process.env.TEST_TELEGRAM_TTL_MS = 'not-a-number';
    expect(linkTokenTtlMs()).toBe(15 * 60_000);
    expect(loginRequestTtlMs()).toBe(5 * 60_000);
  });
});
