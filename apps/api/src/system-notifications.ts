import { readSchedule } from './notification-schedule.js';
import { cancelJobs, enqueuePersonal, eventUuid } from './external-delivery.js';
import { createHash } from 'node:crypto';
import { notificationPreferenceSchema } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import { notificationRules } from './notification-rules.js';

type Tx = Prisma.TransactionClient;
type Channel = 'telegram' | 'email' | 'push';

export const systemTargets = {
  updateAvailable: 'update',
  connectionLost: 'offline',
  connectionRestored: 'offline',
  syncPending: 'queue',
  syncConflict: 'queue',
  syncError: 'queue',
  syncRestored: 'queue',
  copyFailed: 'offline',
  copyRestored: 'offline',
  importFinished: 'exchange',
  exportReady: 'exchange',
  archiveImported: 'dataArchive',
  archiveImportFailed: 'dataArchive',
  archiveExportReady: 'dataArchive',
  archiveExportFailed: 'dataArchive',
  deliveryFailed: 'notificationSettings',
  reconnectRequired: 'notificationSettings',
  channelRestored: 'notificationSettings',
} as const;

type SystemType = keyof typeof systemTargets;
type ChannelType = 'deliveryFailed' | 'reconnectRequired' | 'channelRestored';
type Event = { id: string } & (
  { type: ChannelType; channel: Channel } | { type: Exclude<SystemType, ChannelType>; channel?: never }
);

export { systemDeliveryAllowed } from './activity-delivery.js';

export function notifyChannel(tx: Tx, userId: string, event: { type: ChannelType; channel: Channel; id: string }) {
  return record(tx, userId, event);
}

export function notifySystem(tx: Tx, userId: string, event: Extract<Event, { channel?: never }>) {
  return record(tx, userId, event);
}

function advances(previous: string, type: string, recovered: boolean, info: boolean) {
  return (
    !previous.endsWith('Restored') &&
    (recovered ||
      info ||
      previous === 'syncPending' ||
      (previous === 'syncError' && type === 'syncConflict') ||
      (previous === 'deliveryFailed' && type === 'reconnectRequired'))
  );
}

async function record(tx: Tx, userId: string, event: Event) {
  const { type, channel } = event;
  const target = systemTargets[type];
  const family =
    target === 'offline'
      ? type.startsWith('copy')
        ? 'copy'
        : 'connection'
      : target === 'dataArchive'
        ? type.startsWith('archiveImport')
          ? 'archiveImport'
          : 'archiveExport'
        : target === 'exchange'
          ? type
          : target;
  const cardKey =
    'system:' + family + ':' + createHash('sha256').update([userId, channel, event.id].join(':')).digest('hex');
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      status: true,
      timezone: true,
      notificationSettings: { select: { preferences: true, schedule: true } },
    },
  });
  if (user?.status !== 'ACTIVE') return;
  const now = new Date();
  const context = {
    now,
    timezone: user.timezone,
    schedule: readSchedule(user.notificationSettings?.schedule),
    preferences: notificationPreferenceSchema.array().parse(user.notificationSettings?.preferences ?? []),
  };
  const enabled = notificationRules(context).resolve(type, 'center').mode !== 'off';
  const recovered = type.endsWith('Restored');
  const info = [
    'archiveImported',
    'archiveExportReady',
    'importFinished',
    'exportReady',
    'updateAvailable',
  ].includes(type);
  const status = recovered ? 'completed' : info ? 'informational' : 'active';
  const importance =
    recovered || info || type === 'syncPending' || type === 'connectionLost' ? 'normal' : 'important';
  const episode = eventUuid(cardKey);
  const eventId = eventUuid(cardKey, type);
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE id=${userId}::uuid FOR NO KEY UPDATE`;
  const previous = await tx.externalEpisode.findUnique({ where: { id: episode } });
  const old = await tx.notification.findUnique({
    where: { userId_cardKey: { userId, cardKey } },
    select: { type: true },
  });
  const prior = previous?.type ?? old?.type;
  if (prior === type || (prior && !advances(prior, type, recovered, info))) return;
  await tx.externalEpisode.upsert({
    where: { id: episode },
    create: { id: episode, userId, type, occurredAt: now },
    update: { type, occurredAt: now },
  });
  if (prior) await cancelJobs(tx, { userId, signal: { path: ['episode'], equals: episode } });
  const reason = channel ?? null;
  await enqueuePersonal(
    tx,
    context,
    { userId, portfolioId: null, type, eventId, source: { episode, reason, importance } },
    { type, active: true, reason, importance },
  );
  // Один ключ на эпизод. Конкурентные повторы ждут фиксации первой вставки.
  const inserted =
    enabled &&
    !recovered &&
    (await tx.notification.createMany({
      data: { id: episode, userId, cardKey, type, importance, status, reason: channel ?? null, sourceVersion: 1 },
      skipDuplicates: true,
    }));
  // При эскалации и восстановлении читаем версию после конкурирующей записи.
  if (!inserted || !inserted.count) {
    await tx.$queryRaw`SELECT id FROM "Notification" WHERE "userId" = ${userId}::uuid AND "cardKey" = ${cardKey} FOR UPDATE`;
  }
  const card = await tx.notification.findUnique({ where: { userId_cardKey: { userId, cardKey } } });
  if (!card) return;
  let { version, sourceVersion } = card;
  if (!inserted || !inserted.count) {
    if (card.type === type || card.status !== 'active' || (!enabled && !recovered)) return;
    if (!advances(card.type, type, recovered, info)) return;
    await tx.notification.update({
      where: { id: card.id, version },
      data: {
        type,
        status,
        importance,
        version: { increment: 1 },
        sourceVersion: { increment: 1 },
        ...(!recovered && { readAt: null, placement: 'inbox', snoozedUntil: null }),
      },
    });
    version++;
    sourceVersion++;
  }
  await tx.notificationEvent.create({
    data: {
      externalManaged: true,
      notificationId: card.id,
      version,
      sourceVersion,
      type,
      status,
      source: cardKey,
      occurredAt: now,
    },
  });
}
