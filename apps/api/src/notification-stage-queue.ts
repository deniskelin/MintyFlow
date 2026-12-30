import { notificationStageSchema, type NotificationCard, type NotificationSchedule } from '@mintyflow/contracts';
import { z } from 'zod';
import { cancelJobs, eventUuid } from './external-delivery.js';
import { Prisma, type ChannelDelivery } from './generated/prisma/client.js';
import { importanceSchema, planNotificationStages, readSchedule } from './notification-stages.js';

type Tx = Prisma.TransactionClient;
const snapshot = notificationStageSchema.extend({
  initialImportance: importanceSchema,
  runAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

export function restoreStage(job: ChannelDelivery) {
  const result = snapshot.safeParse(job.stage);
  if (!result.success || result.data.channel !== job.channel) return null;
  const stage = result.data;
  return { ...stage, runAt: new Date(stage.runAt), expiresAt: new Date(stage.expiresAt) };
}

// null исключает канал из цепочки, пустой объект сохраняет параллельную доставку.
export function stageFields(
  schedule: NotificationSchedule,
  channel: string,
  occurredAt: Date,
  importance: NotificationCard['importance'],
  expiresAt?: Date | null,
) {
  const { delivery } = schedule;
  if (channel === 'telegram' || delivery?.mode !== 'sequential') return {};
  const plan = planNotificationStages(delivery.stages, { occurredAt, importance, expiresAt: expiresAt ?? null });
  const stage = plan.find((s) => s.channel === channel);
  if (!stage || !stage.expiresAt) return null;
  return {
    runAt: new Date(Math.min(stage.runAt.getTime(), stage.expiresAt.getTime())),
    stage: { ...stage, runAt: stage.runAt.toISOString(), expiresAt: stage.expiresAt.toISOString() },
  };
}

// Старый SQL-триггер создаёт строки без снимка. Обрабатываем их до первого захвата.
export async function planCardJobs(tx: Tx, cardId: string, eventVersion: number) {
  const card = await tx.notification.findUnique({
    where: { id: cardId },
    select: {
      importance: true,
      userId: true,
      user: { select: { notificationSettings: { select: { schedule: true } } } },
      events: { where: { version: eventVersion }, select: { expiresAt: true } },
    },
  });
  const schedule = readSchedule(card?.user.notificationSettings?.schedule);
  if (!card || schedule.delivery?.mode !== 'sequential') return;
  const where = {
    cardId,
    eventVersion,
    userId: card.userId,
    channel: { in: ['email', 'push'] },
    stage: { equals: Prisma.DbNull },
    state: 'pending',
    attempt: 1,
  };
  for (const job of await tx.channelDelivery.findMany({ where })) {
    const data = stageFields(
      schedule,
      job.channel,
      job.occurredAt,
      importanceSchema.parse(card.importance),
      card.events[0]?.expiresAt,
    );
    if (!data) await cancelJobs(tx, { ...where, id: job.id });
    else await tx.channelDelivery.updateMany({ where: { ...where, id: job.id }, data });
  }
}

const cardSelect = {
  id: true,
  cardKey: true,
  readAt: true,
  importance: true,
  status: true,
  placement: true,
  snoozedUntil: true,
} as const;
type Signal = {
  activeKey?: string | undefined;
  episode?: string | undefined;
  informational?: boolean | undefined;
  accountId?: string | null | undefined;
  operationId?: string | null | undefined;
  reason?: string | null | undefined;
  date?: string | null | undefined;
};

// У финансовых каналов независимые ключи эпизода. Сначала сверяем устойчивый ключ,
// затем источник (для напоминаний, у которых ключ создаётся отдельно для каждого канала).
export async function stageCard(tx: Tx, job: ChannelDelivery, signal: Signal) {
  const { userId, portfolioId, type, notificationId } = job;
  const scope = { userId, portfolioId, type };
  if (!signal.activeKey && !signal.informational)
    return tx.notification.findFirst({
      where: { ...scope, id: signal.episode ?? notificationId },
      select: cardSelect,
    });
  const cards = await tx.notification.findMany({
    where: {
      ...scope,
      accountId: signal.accountId ?? null,
      operationId: signal.operationId ?? null,
      reason: signal.reason ?? null,
      ...(type !== 'cashGap' && { date: signal.date ?? null }),
      ...(signal.informational && { status: 'informational' }),
    },
    select: cardSelect,
  });
  if (signal.informational)
    return cards.find(
      (card) => eventUuid(userId, portfolioId!, JSON.stringify([card.cardKey, null])) === notificationId,
    );
  const exact = cards.find((card) => eventUuid(card.cardKey) === signal.activeKey);
  if (exact) return exact;
  const active = cards.filter((card) => card.status === 'active');
  return active.length === 1 ? active[0] : cards.length === 1 ? cards[0] : undefined;
}

export async function cancelNotificationStages(tx: Tx, userId: string, ids: string[]) {
  if (!ids.length) return;
  const targets = new Set(ids);
  const pending = await tx.channelDelivery.findMany({
    where: {
      userId,
      channel: { in: ['email', 'push'] },
      state: { in: ['pending', 'processing'] },
      claimed: false,
      OR: [{ stage: { not: Prisma.DbNull } }, { cardId: { in: ids } }],
    },
  });
  const cancelled: string[] = [];
  for (const job of pending) {
    if (job.cardId && !job.stage) {
      await planCardJobs(tx, job.cardId, job.eventVersion);
      if (!(await tx.channelDelivery.findUnique({ where: { id: job.id }, select: { stage: true } }))?.stage)
        continue;
    }
    const signal = job.signal;
    let cardId: string | undefined = job.cardId ?? job.notificationId;
    if (signal && typeof signal === 'object' && !Array.isArray(signal)) {
      if (typeof signal.episode === 'string') cardId = signal.episode;
      else if (signal.activeKey || signal.informational) cardId = (await stageCard(tx, job, signal))?.id;
    }
    if (cardId && targets.has(cardId)) cancelled.push(job.id);
  }
  if (cancelled.length) await cancelJobs(tx, { userId, id: { in: cancelled } });
}
