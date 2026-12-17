import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { BadRequestException } from '@nestjs/common';

export type NotificationEvents = {
  upcoming: { enabled: boolean; daysBefore: number };
  overdue: { enabled: boolean };
  cashGap: { enabled: boolean; daysAhead: number };
  credit: { enabled: boolean };
};

export type NotificationEventsInput = {
  upcoming?: { enabled?: boolean; daysBefore?: number };
  overdue?: { enabled?: boolean };
  cashGap?: { enabled?: boolean; daysAhead?: number };
  credit?: { enabled?: boolean };
};

export const defaultNotificationEvents: NotificationEvents = {
  upcoming: { enabled: true, daysBefore: 2 },
  overdue: { enabled: true },
  cashGap: { enabled: true, daysAhead: 7 },
  credit: { enabled: true },
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function flag(value: unknown, fallback?: boolean): boolean | undefined {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new BadRequestException('Некорректный переключатель уведомлений.');
  return value;
}

function integer(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new BadRequestException('Некорректный числовой параметр уведомлений.');
  return value;
}

export function parseEventsInput(value: unknown): NotificationEventsInput {
  if (value === undefined || value === null) return {};
  const root = object(value);
  const result: NotificationEventsInput = {};
  if ('upcoming' in root) {
    const item = object(root.upcoming);
    result.upcoming = {};
    const enabled = flag(item.enabled);
    if (enabled !== undefined) result.upcoming.enabled = enabled;
    const daysBefore = integer(item.daysBefore, 0, 14);
    if (daysBefore !== undefined) result.upcoming.daysBefore = daysBefore;
  }
  if ('overdue' in root) {
    const item = object(root.overdue);
    result.overdue = {};
    const enabled = flag(item.enabled);
    if (enabled !== undefined) result.overdue.enabled = enabled;
  }
  if ('cashGap' in root) {
    const item = object(root.cashGap);
    result.cashGap = {};
    const enabled = flag(item.enabled);
    if (enabled !== undefined) result.cashGap.enabled = enabled;
    const daysAhead = integer(item.daysAhead, 1, 30);
    if (daysAhead !== undefined) result.cashGap.daysAhead = daysAhead;
  }
  if ('credit' in root) {
    const item = object(root.credit);
    result.credit = {};
    const enabled = flag(item.enabled);
    if (enabled !== undefined) result.credit.enabled = enabled;
  }
  return result;
}

export function mergeEvents(...overrides: unknown[]): NotificationEvents {
  const result: NotificationEvents = {
    upcoming: { ...defaultNotificationEvents.upcoming },
    overdue: { ...defaultNotificationEvents.overdue },
    cashGap: { ...defaultNotificationEvents.cashGap },
    credit: { ...defaultNotificationEvents.credit },
  };
  for (const raw of overrides) {
    let parsed: NotificationEventsInput;
    try {
      parsed = parseEventsInput(raw);
    } catch {
      parsed = {};
    }
    if (parsed.upcoming) Object.assign(result.upcoming, parsed.upcoming);
    if (parsed.overdue) Object.assign(result.overdue, parsed.overdue);
    if (parsed.cashGap) Object.assign(result.cashGap, parsed.cashGap);
    if (parsed.credit) Object.assign(result.credit, parsed.credit);
  }
  return result;
}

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

export function validClock(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new BadRequestException('Время указывается в формате ЧЧ:ММ.');
  return value;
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

export function localDate(now: Date, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function botToken(): string | null {
  const file = process.env.TELEGRAM_BOT_TOKEN_FILE;
  if (file && existsSync(file)) {
    const value = readFileSync(file, 'utf8').trim();
    if (value) return value;
  }
  const value = process.env.TELEGRAM_BOT_TOKEN?.trim();
  return value || null;
}

export function telegramInternalToken() {
  if (process.env.TELEGRAM_INTERNAL_SECRET) {
    return createHmac('sha256', process.env.TELEGRAM_INTERNAL_SECRET)
      .update('mintyflow:telegram-internal')
      .digest('hex');
  }
  const key = readFileSync(process.env.PIN_KEY_FILE!);
  return createHmac('sha256', key).update('mintyflow:telegram-internal').digest('hex');
}

export function validInternalToken(value: string | undefined, expected: string) {
  if (!value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
