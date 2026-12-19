import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { BadRequestException } from '@nestjs/common';
import type { Database } from './database.js';

export type NotificationEvents = {
  upcoming: { enabled: boolean; daysBefore: number };
  overdue: { enabled: boolean };
  cashGap: { enabled: boolean; daysAhead: number };
  credit: { enabled: boolean };
  ownership: { enabled: boolean };
  portfolioDeleted: { enabled: boolean };
};

export type NotificationEventsInput = {
  upcoming?: { enabled?: boolean; daysBefore?: number };
  overdue?: { enabled?: boolean };
  cashGap?: { enabled?: boolean; daysAhead?: number };
  credit?: { enabled?: boolean };
  ownership?: { enabled?: boolean };
  portfolioDeleted?: { enabled?: boolean };
};

export const defaultNotificationEvents: NotificationEvents = {
  upcoming: { enabled: true, daysBefore: 2 },
  overdue: { enabled: true },
  cashGap: { enabled: true, daysAhead: 7 },
  credit: { enabled: true },
  ownership: { enabled: true },
  portfolioDeleted: { enabled: true },
};

function object(value: unknown): { [key: string]: unknown } {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as { [key: string]: unknown }) : {};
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
  for (const key of ['ownership', 'portfolioDeleted'] as const) {
    if (key in root) {
      const item = object(root[key]);
      result[key] = {};
      const enabled = flag(item.enabled);
      if (enabled !== undefined) result[key].enabled = enabled;
    }
  }
  return result;
}

export function mergeEvents(...overrides: unknown[]): NotificationEvents {
  const result: NotificationEvents = {
    upcoming: { ...defaultNotificationEvents.upcoming },
    overdue: { ...defaultNotificationEvents.overdue },
    cashGap: { ...defaultNotificationEvents.cashGap },
    credit: { ...defaultNotificationEvents.credit },
    ownership: { ...defaultNotificationEvents.ownership },
    portfolioDeleted: { ...defaultNotificationEvents.portfolioDeleted },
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
    if (parsed.ownership) Object.assign(result.ownership, parsed.ownership);
    if (parsed.portfolioDeleted) Object.assign(result.portfolioDeleted, parsed.portfolioDeleted);
  }
  return result;
}

export function validClock(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new BadRequestException('Время указывается в формате ЧЧ:ММ.');
  return value;
}

export async function botUsername(db: Database) {
  const info = await db.telegramBotInfo.findUnique({ where: { id: 1 } });
  return info?.username ?? process.env.TELEGRAM_BOT_USERNAME?.trim() ?? null;
}

function testTelegramTtlMs() {
  const value = Number(process.env.TEST_TELEGRAM_TTL_MS);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function linkTokenTtlMs() {
  return testTelegramTtlMs() ?? 15 * 60_000;
}

export function loginRequestTtlMs() {
  return testTelegramTtlMs() ?? 5 * 60_000;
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
