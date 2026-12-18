import { BadRequestException } from '@nestjs/common';

export function validTimezone(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 64 || !/^[A-Za-z0-9_+./-]+$/.test(value))
    throw new BadRequestException('Некорректный часовой пояс.');
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value }).format(new Date());
  } catch {
    throw new BadRequestException('Неизвестный часовой пояс.');
  }
  return value;
}

export function localDate(now: Date, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Дата пользователя для пользовательских сценариев; в тестах закреплена TEST_PLANNING_DATE. */
export function todayIn(timezone: string, now = new Date()) {
  return process.env.TEST_PLANNING_DATE ?? localDate(now, timezone);
}

export function quietNow(now: Date, timezone: string, start: string | null, end: string | null) {
  if (!start || !end || start === end) return false;
  const current = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return start < end ? current >= start && current < end : current >= start || current < end;
}
