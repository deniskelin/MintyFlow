import { describe, expect, test } from 'vitest';
import {
  auditRangeFromBounds,
  auditTimezone,
  localDateIn,
  nextDateOnly,
  startOfLocalDay,
  startOfNextLocalDay,
} from '../../src/audit-time.js';

describe('audit timezone helpers', () => {
  test('normalizes stored timezone and falls back to UTC', () => {
    expect(auditTimezone('Europe/Moscow')).toBe('Europe/Moscow');
    expect(auditTimezone('Asia/Vladivostok')).toBe('Asia/Vladivostok');
    expect(auditTimezone('UTC')).toBe('UTC');
    for (const value of [undefined, null, '', '  ', 'Mars/Olympus', '../etc/passwd', 'x'.repeat(65)]) {
      expect(auditTimezone(value)).toBe('UTC');
    }
  });

  test('localDateIn handles positive, negative offsets and DST transitions', () => {
    const instant = new Date('2026-12-18T23:30:00Z');
    expect(localDateIn(instant, 'Asia/Vladivostok')).toBe('2026-12-19');
    expect(localDateIn(instant, 'Europe/Moscow')).toBe('2026-12-19');
    expect(localDateIn(instant, 'America/Los_Angeles')).toBe('2026-12-18');
    expect(localDateIn(instant, 'UTC')).toBe('2026-12-18');

    const newYorkLateEvening = new Date('2026-12-21T03:30:00Z');
    expect(localDateIn(newYorkLateEvening, 'America/New_York')).toBe('2026-12-20');
    expect(localDateIn(newYorkLateEvening, 'UTC')).toBe('2026-12-21');

    // За час до перевода часов в США ещё EST, через час — уже EDT.
    expect(localDateIn(new Date('2026-03-08T04:30:00Z'), 'America/New_York')).toBe('2026-03-07');
    expect(localDateIn(new Date('2026-03-08T07:30:00Z'), 'America/New_York')).toBe('2026-03-08');
  });

  test('nextDateOnly moves across month, year and leap day', () => {
    expect(nextDateOnly('2026-12-31')).toBe('2027-01-01');
    expect(nextDateOnly('2024-02-28')).toBe('2024-02-29');
    expect(nextDateOnly('2024-02-29')).toBe('2024-03-01');
    expect(() => nextDateOnly('2026-02-31')).toThrow(RangeError);
  });

  test('startOfLocalDay converts local midnight to UTC with offset and DST', () => {
    expect(startOfLocalDay('2026-12-21', 'UTC').toISOString()).toBe('2026-12-21T00:00:00.000Z');
    expect(startOfLocalDay('2026-12-21', 'Europe/Moscow').toISOString()).toBe('2026-12-20T21:00:00.000Z');
    expect(startOfLocalDay('2026-12-21', 'Asia/Vladivostok').toISOString()).toBe('2026-12-20T14:00:00.000Z');
    expect(startOfLocalDay('2026-12-21', 'America/New_York').toISOString()).toBe('2026-12-21T05:00:00.000Z');
    expect(startOfLocalDay('2026-07-15', 'America/New_York').toISOString()).toBe('2026-07-15T04:00:00.000Z');

    // Весной сутки длятся 23 часа, осенью — 25 часов.
    const springStart = startOfLocalDay('2026-03-08', 'America/New_York');
    const springEnd = startOfLocalDay('2026-03-09', 'America/New_York');
    expect(springStart.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(springEnd.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    expect(springEnd.getTime() - springStart.getTime()).toBe(23 * 3600 * 1000);

    const autumnStart = startOfLocalDay('2026-11-01', 'America/New_York');
    const autumnEnd = startOfLocalDay('2026-11-02', 'America/New_York');
    expect(autumnStart.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(autumnEnd.toISOString()).toBe('2026-11-02T05:00:00.000Z');
    expect(autumnEnd.getTime() - autumnStart.getTime()).toBe(25 * 3600 * 1000);

    // В Сан-Паулу в 2018 году часы перевели в полночь: сутки начинаются в 01:00.
    const skippedMidnight = startOfLocalDay('2018-11-04', 'America/Sao_Paulo');
    expect(skippedMidnight.toISOString()).toBe('2018-11-04T03:00:00.000Z');
    expect(localDateIn(skippedMidnight, 'America/Sao_Paulo')).toBe('2018-11-04');

    expect(startOfNextLocalDay('2026-12-30', 'Asia/Vladivostok').toISOString()).toBe(
      startOfLocalDay('2026-12-31', 'Asia/Vladivostok').toISOString(),
    );
    expect(Number.isFinite(startOfNextLocalDay('9999-12-31', 'UTC').getTime())).toBe(true);
    expect(Number.isFinite(startOfLocalDay('0001-01-01', 'UTC').getTime())).toBe(true);
    expect(startOfLocalDay('0001-01-01', 'Pacific/Kiritimati').toISOString()).toBe('0001-01-01T10:29:20.000Z');
  });

  test('auditRangeFromBounds returns local dates for event bounds', () => {
    expect(auditRangeFromBounds(null, new Date(), 'UTC')).toBeNull();
    expect(auditRangeFromBounds(new Date(), null, 'UTC')).toBeNull();
    const early = new Date('2026-12-21T02:00:00Z');
    const late = new Date('2026-12-21T06:00:00Z');
    expect(auditRangeFromBounds(early, late, 'UTC')).toEqual({ from: '2026-12-21', to: '2026-12-21' });
    expect(auditRangeFromBounds(early, late, 'America/New_York')).toEqual({
      from: '2026-12-20',
      to: '2026-12-21',
    });
    expect(auditRangeFromBounds(early, late, 'Asia/Vladivostok')).toEqual({
      from: '2026-12-21',
      to: '2026-12-21',
    });
  });
});
