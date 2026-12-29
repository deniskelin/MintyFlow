import { notificationPreferenceSchema, type NotificationSettings } from '@mintyflow/contracts';
import type { Prisma, TelegramSettings, TelegramPortfolioSettings } from './generated/prisma/client.js';
import type { Database } from './database.js';
import { mergePreferences, notificationRules } from './notification-rules.js';
import {
  defaultNotificationEvents,
  mergeEvents,
  parseEventsInput,
  type NotificationEventsInput,
} from './telegram-config.js';

type Tx = Prisma.TransactionClient;
type Preferences = NotificationSettings['preferences'];
const types = Object.keys(defaultNotificationEvents) as (keyof NotificationEventsInput)[];
export const preferencesSchema = notificationPreferenceSchema.array();

export function legacyPreferences(settings: TelegramSettings | null, overrides: TelegramPortfolioSettings[]) {
  const rows: Preferences = [];
  function add(events: NotificationEventsInput, portfolioId?: string) {
    for (const type of types) {
      const item = events[type];
      const values = {
        mode: item?.enabled == null ? null : item.enabled ? ('immediate' as const) : ('off' as const),
        ...(type === 'upcoming' && { daysBefore: events.upcoming?.daysBefore ?? null }),
        ...(type === 'cashGap' && { daysAhead: events.cashGap?.daysAhead ?? null }),
      };
      rows.push({ scope: { channel: 'telegram', type, ...(portfolioId && { portfolioId }) }, values });
    }
  }
  if (settings) {
    const { enabled, quietStart: start, quietEnd: end } = settings;
    rows.push({
      scope: { channel: 'telegram' },
      values: { enabled, quiet: start && end && start !== end ? { start, end } : null },
    });
    add(mergeEvents(settings.events));
  }
  for (const row of overrides) {
    rows.push({
      scope: { channel: 'telegram', portfolioId: row.portfolioId },
      values: { enabled: row.enabled ? null : false },
    });
    add(parseEventsInput(row.events), row.portfolioId);
  }
  return rows;
}

// Старая панель заменяет только управляемые ею поля своего уровня.
export async function syncTelegram(
  tx: Tx,
  userId: string,
  source: 'import' | 'account' | 'reset' | 'restore' | { portfolioId: string },
) {
  const stored = await tx.notificationSettings.upsert({
    where: { userId },
    create: { userId },
    update: { telegramImported: true },
  });
  const current = preferencesSchema.parse(stored.preferences);
  const settings = typeof source === 'object' ? null : await tx.telegramSettings.findUnique({ where: { userId } });
  const overrides =
    source === 'account' || source === 'reset'
      ? []
      : await tx.telegramPortfolioSettings.findMany({
          where: { userId, ...(typeof source === 'object' && source) },
        });
  const rows = legacyPreferences(settings, overrides);
  const other = current.filter((p) => p.scope.channel !== 'telegram');
  const preferences =
    source === 'reset'
      ? other
      : source === 'import'
        ? mergePreferences(rows, current)
        : mergePreferences(source === 'restore' ? other : current, rows);
  await tx.notificationSettings.update({
    where: { userId },
    data: { preferences, telegramImported: true, version: { increment: 1 } },
  });
  if (source === 'reset') await tx.telegramPortfolioSettings.deleteMany({ where: { userId } });
}

export async function migrateTelegram(db: Database) {
  const users = await db.user.findMany({
    where: {
      OR: [{ telegramSettings: { isNot: null } }, { telegramPortfolios: { some: {} } }],
      NOT: { notificationSettings: { is: { telegramImported: true } } },
    },
    select: { id: true },
  });
  for (const { id } of users)
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id}::uuid FOR NO KEY UPDATE`;
      if ((await tx.notificationSettings.findUnique({ where: { userId: id } }))?.telegramImported) return;
      await syncTelegram(tx, id, 'import');
    });
}

// Представление для прежней панели и отката. Ограничения времени не меняют сохранённый выбор.
export async function mirrorTelegram(tx: Tx, userId: string, preferences: Preferences, allowed: Set<string>) {
  const rows = preferences.filter((p) => p.scope.channel === 'telegram');
  const channel = rows.find((p) => !p.scope.portfolioId && !p.scope.type && !p.scope.category)?.values;
  const enabled =
    channel?.enabled !== false &&
    channel?.mode !== 'off' &&
    (channel?.enabled === true || channel?.mode === 'immediate');
  // Выключение канала и портфеля не меняет переключатели отдельных типов в старой панели.
  const eventPreferences = preferences.map(({ scope, values }) => {
    if (scope.type || scope.category) return { scope, values };
    const copy = { ...values };
    delete copy.enabled;
    return { scope, values: copy };
  });
  function events(portfolioId?: string) {
    const { resolve } = notificationRules({
      preferences: eventPreferences,
      now: new Date(),
      timezone: 'UTC',
      ...(portfolioId && { portfolioId }),
    });
    return Object.fromEntries(
      types.map((type) => {
        const v = resolve(type, 'telegram').values;
        return [
          type,
          {
            enabled: v.mode === 'immediate' && v.enabled !== false,
            ...(type === 'upcoming' && { daysBefore: v.daysBefore }),
            ...(type === 'cashGap' && { daysAhead: v.daysAhead }),
          },
        ];
      }),
    );
  }
  const data = {
    enabled,
    quietStart: channel?.quiet?.start ?? null,
    quietEnd: channel?.quiet?.end ?? null,
    events: events(),
  };
  await tx.telegramSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  await tx.telegramPortfolioSettings.deleteMany({ where: { userId, portfolioId: { in: [...allowed] } } });
  for (const portfolioId of allowed) {
    const local = preferences.filter(
      (p) => p.scope.portfolioId === portfolioId && (!p.scope.channel || p.scope.channel === 'telegram'),
    );
    if (!local.length) continue;
    const enabled = !local.some(
      (p) => !p.scope.type && !p.scope.category && (p.values.enabled === false || p.values.mode === 'off'),
    );
    const custom = local.some(
      (p) => p.scope.type || p.scope.category || p.values.daysAhead != null || p.values.daysBefore != null,
    );
    if (!enabled)
      await tx.telegramDelivery.updateMany({
        where: { userId, portfolioId, status: { in: ['PENDING', 'RESERVED'] } },
        data: { status: 'CANCELLED' },
      });
    await tx.telegramPortfolioSettings.create({
      data: { userId, portfolioId, enabled, events: custom ? events(portfolioId) : {} },
    });
  }
  if (!enabled)
    await tx.telegramDelivery.updateMany({
      where: { userId, status: { in: ['RESERVED', 'PENDING'] }, kind: { not: 'test' } },
      data: { status: 'CANCELLED' },
    });
}
