import { afterAll, describe, expect, test } from 'vitest';
import { localDate, quietNow, todayIn, validTimezone } from '../../src/timezone.js';

const originalPlanningDate = process.env.TEST_PLANNING_DATE;

afterAll(() => {
  if (originalPlanningDate === undefined) delete process.env.TEST_PLANNING_DATE;
  else process.env.TEST_PLANNING_DATE = originalPlanningDate;
});

describe('user timezone helpers', () => {
  test('accepts IANA timezones and rejects invalid values', () => {
    expect(validTimezone('Europe/Moscow')).toBe('Europe/Moscow');
    expect(validTimezone('Asia/Vladivostok')).toBe('Asia/Vladivostok');
    expect(validTimezone('UTC')).toBe('UTC');
    for (const value of [undefined, '', null, 'Mars/Olympus', '../etc/passwd', 'x'.repeat(65)]) {
      expect(() => validTimezone(value)).toThrow();
    }
  });

  test('localDate changes the calendar day at user timezone midnight', () => {
    const instant = new Date('2026-12-18T23:30:00Z');
    expect(localDate(instant, 'Europe/Moscow')).toBe('2026-12-19');
    expect(localDate(instant, 'America/Los_Angeles')).toBe('2026-12-18');
    expect(localDate(instant, 'Asia/Vladivostok')).toBe('2026-12-19');

    const afternoon = new Date('2026-12-18T10:30:00Z');
    expect(localDate(afternoon, 'Pacific/Kiritimati')).toBe('2026-12-19');
    expect(localDate(afternoon, 'UTC')).toBe('2026-12-18');
  });

  test('todayIn respects a fixed planning date and otherwise uses the user timezone', () => {
    const instant = new Date('2026-12-18T23:30:00Z');
    process.env.TEST_PLANNING_DATE = '2026-12-12';
    expect(todayIn('Asia/Vladivostok', instant)).toBe('2026-12-12');

    delete process.env.TEST_PLANNING_DATE;
    expect(todayIn('Asia/Vladivostok', instant)).toBe('2026-12-19');
    expect(todayIn('America/Los_Angeles', instant)).toBe('2026-12-18');
  });

  test('quietNow handles intervals across midnight and keeps the end exclusive', () => {
    const at = (iso: string) => new Date(iso);
    expect(quietNow(at('2026-12-18T12:00:00Z'), 'UTC', null, null)).toBe(false);
    expect(quietNow(at('2026-12-18T12:00:00Z'), 'UTC', '12:00', '12:00')).toBe(false);

    expect(quietNow(at('2026-12-18T09:00:00Z'), 'Europe/Moscow', '23:00', '07:00')).toBe(false);
    expect(quietNow(at('2026-12-18T20:00:00Z'), 'Europe/Moscow', '23:00', '07:00')).toBe(true);
    expect(quietNow(at('2026-12-18T20:30:00Z'), 'Europe/Moscow', '23:00', '07:00')).toBe(true);
    expect(quietNow(at('2026-12-18T03:30:00Z'), 'Europe/Moscow', '23:00', '07:00')).toBe(true);
    expect(quietNow(at('2026-12-18T04:00:00Z'), 'Europe/Moscow', '23:00', '07:00')).toBe(false);

    expect(quietNow(at('2026-12-18T09:00:00Z'), 'Europe/Moscow', '09:00', '18:00')).toBe(true);
    expect(quietNow(at('2026-12-18T15:00:00Z'), 'Europe/Moscow', '09:00', '18:00')).toBe(false);

    // 00:30 в Камчатке — тихие часы по местному времени, хотя в UTC ещё предыдущий день.
    expect(quietNow(at('2026-12-18T12:30:00Z'), 'Asia/Kamchatka', '23:00', '07:00')).toBe(true);
    expect(quietNow(at('2026-12-18T12:30:00Z'), 'UTC', '23:00', '07:00')).toBe(false);
  });
});
