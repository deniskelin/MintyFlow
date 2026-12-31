import { idSchema, notificationTypeSchema, type NotificationType } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import type { DigestSection } from './notification-digest.js';
import { readDigest, type DigestReference } from './notification-digest-store.js';
import { readSchedule, vacationAllows } from './notification-schedule.js';
import { z } from 'zod';

type Tx = Prisma.TransactionClient;
const link = z.strictObject({ intervalId: idSchema });

export async function publishCenterDigest(tx: Tx, ref: DigestReference): Promise<void> {
  const { userId, intervalId, channel, portfolioId, key: cardKey } = ref;
  if (channel !== 'center') return;
  const digest = await readDigest(tx, ref);
  if (!digest) return;
  const updatedAt = digest.interval.scheduledAt;
  const settings = await tx.notificationSettings.findUnique({ where: { userId }, select: { schedule: true } });
  if (!vacationAllows(readSchedule(settings?.schedule), 'digest', updatedAt)) return;
  const event = { type: 'digest', status: 'informational', sourceVersion: 1 };
  const [created] = await tx.notification.createManyAndReturn({
    data: [{ ...event, userId, portfolioId, cardKey, signal: { intervalId }, importance: 'normal', updatedAt }],
    skipDuplicates: true,
    select: { id: true },
  });
  if (created)
    await tx.notificationEvent.create({
      data: {
        ...event,
        notificationId: created.id,
        version: 1,
        source: cardKey,
        externalManaged: true,
        occurredAt: updatedAt,
      },
    });
}

const labels: Record<DigestSection, string> = {
  today: 'Сегодня',
  tomorrow: 'Завтра',
  week: 'На неделю',
  income: 'Доходы',
  expenses: 'Расходы',
  debts: 'Просрочено',
  risks: 'Риски',
  budgets: 'Бюджеты',
  goals: 'Цели',
};
const kinds = new Map([
  ['EXPENSE', 'расход'],
  ['INCOME', 'доход'],
  ['FEE', 'комиссия'],
  ['INTEREST', 'проценты'],
  ['TRANSFER_OUT', 'перевод'],
]);

function amount(minor: string) {
  const digits = minor.replace('-', '').padStart(3, '0');
  return (minor.startsWith('-') ? '−' : '') + digits.slice(0, -2) + ',' + digits.slice(-2);
}

export async function digestContent(
  tx: Tx,
  row: {
    signal: unknown;
    userId: string;
    cardKey: string;
    portfolioId: string | null;
  },
  titles: Record<NotificationType, string>,
) {
  const parsed = link.safeParse(row.signal);
  if (!parsed.success) return;
  const { userId, cardKey: key, portfolioId } = row;
  const digest = await readDigest(tx, { userId, key, portfolioId, channel: 'center', ...parsed.data });
  if (!digest) return;
  const { items, totals, interval } = digest;
  const critical = items.filter((i) => i.importance === 'critical').length;
  const important = items.filter((i) => i.importance === 'important').length;
  const parts = [interval.date];
  if (critical) parts.push('Критические события: ' + critical);
  if (important) parts.push('Важные события: ' + important);
  if (!items.length) parts.push('Нет событий');
  for (const section of new Set(items.map((i) => i.section)))
    parts.push(labels[section] + ': ' + items.filter((i) => i.section === section).length);
  const events = new Map<string, number>();
  for (const item of items) {
    if ('money' in item) continue;
    const type = notificationTypeSchema.safeParse(item.type);
    if (!type.success) continue;
    const title = titles[type.data];
    events.set(title, (events.get(title) ?? 0) + 1);
  }
  const details = [...events].map(([title, count]) => title + ': ' + count);
  for (const { section, type, minor, currency } of totals) {
    const kind = type && kinds.get(type);
    details.push(labels[section] + (kind ? ' (' + kind + ')' : '') + ': ' + amount(minor) + ' ' + currency);
  }
  for (const line of details) {
    if (parts.join(' · ').length + line.length > 2040) {
      parts.push('…');
      break;
    }
    parts.push(line);
  }
  return {
    message: parts.join(' · '),
    importance: critical ? 'critical' : important ? 'important' : 'normal',
    date: interval.date,
  };
}
