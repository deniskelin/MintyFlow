import {
  notificationSettingsSchema,
  notificationSettingsPatchSchema,
  notificationTestResultSchema,
  type NotificationSettings,
  type NotificationSettingsPatch,
} from './contracts';
import { parseResponse, type ResponseSchema } from './api';

export type Preference = NotificationSettings['preferences'][number];
export type Scope = Preference['scope'];
export type Values = Preference['values'];
export type Channel = NotificationSettings['channels'][number]['channel'];

export class NotificationError extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}
export async function request<T>(path: string, schema: ResponseSchema<T>, method = 'GET', body?: unknown) {
  const response = await fetch('/api/' + path, {
    method,
    signal: AbortSignal.timeout(10000),
    cache: 'no-store',
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new NotificationError(response.status);
  return parseResponse(response, schema);
}
export function getPreferences(portfolioId: string) {
  return request(
    'notification-settings' + (portfolioId ? '?' + new URLSearchParams({ portfolioId }).toString() : ''),
    notificationSettingsSchema,
  );
}
export function patchPreferences(input: NotificationSettingsPatch) {
  const result = notificationSettingsPatchSchema.safeParse(input);
  if (!result.success) throw new NotificationError(400);
  return request('notification-settings', notificationSettingsSchema, 'PATCH', result.data);
}
export function testTelegram() {
  return request('notification-channels/telegram/test', notificationTestResultSchema, 'POST', {});
}
function key({ portfolioId, category, type, channel }: Scope) {
  return [portfolioId, category, type, channel].join('/');
}
export function fields(values: Values) {
  return Object.keys(values) as (keyof Values)[];
}
export function read(rows: Preference[], scope: Scope): Values {
  return rows.find((p) => key(p.scope) === key(scope))?.values ?? {};
}
// Храним только введённые поля. При повторной загрузке чужие изменения в остальных полях сохраняются.
export function update(saved: Preference[], draft: Preference[], edits: Preference[]) {
  const next = new Map(draft.map((p) => [key(p.scope), p]));
  for (const { scope, values } of edits) {
    const id = key(scope);
    const current = { ...next.get(id)?.values, ...values };
    const original = read(saved, scope);
    for (const field of fields(current)) {
      if (JSON.stringify(current[field] ?? null) === JSON.stringify(original[field] ?? null)) delete current[field];
    }
    if (fields(current).length) next.set(id, { scope, values: current });
    else next.delete(id);
  }
  return [...next.values()];
}
export function resetPortfolio(saved: Preference[], draft: Preference[], portfolioId: string) {
  const rows = new Map(
    [...saved, ...draft].filter((p) => p.scope.portfolioId === portfolioId).map((p) => [key(p.scope), p.scope]),
  );
  return [...rows.values()].flatMap((scope) => {
    const current = { ...read(saved, scope), ...read(draft, scope) };
    const keys = fields(current).filter((field) => current[field] != null);
    return keys.length ? [{ scope, values: Object.fromEntries(keys.map((field) => [field, null])) }] : [];
  });
}

export function localMinute(now: Date, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(now)
    .replace(' ', 'T');
}
export function morning(now: Date, timeZone: string, monday: boolean) {
  const day = new Date(localMinute(now, timeZone).slice(0, 10) + 'T00:00Z');
  day.setUTCDate(day.getUTCDate() + (monday ? (8 - day.getUTCDay()) % 7 || 7 : 1));
  return day.toISOString().slice(0, 10) + 'T09:00';
}
export function pauseInstant(local: string, timeZone: string) {
  const target = Date.parse(local + 'Z');
  if (!Number.isFinite(target)) return '';
  // Проверяем смещения по обе стороны перевода часов. При повторе берём первый момент.
  const offsets = new Set(
    [-1, 1].map((day) => {
      const sample = target + day * 86400000;
      return Date.parse(localMinute(new Date(sample), timeZone) + 'Z') - sample;
    }),
  );
  const candidates = [...offsets].map((offset) => target - offset).sort((a, b) => a - b);
  for (const value of candidates)
    if (localMinute(new Date(value), timeZone) === local) return new Date(value).toISOString();
  const [before, after] = candidates;
  if (before !== undefined && after !== undefined) {
    for (let value = before; value <= after; value += 60000)
      if (localMinute(new Date(value), timeZone) >= local) return new Date(value).toISOString();
  }
  return '';
}
