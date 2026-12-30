import { createHash } from 'node:crypto';
import { notificationPreferenceSchema, notificationTypeSchema } from '@mintyflow/contracts';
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

export function systemDeliveryAllowed(type: string, reason: string | null, channel: Channel) {
  if (type !== 'deliveryFailed' && type !== 'reconnectRequired') return true;
  return (reason === 'telegram' || reason === 'email' || reason === 'push') && reason !== channel;
}

export function notifyChannel(tx: Tx, userId: string, event: { type: ChannelType; channel: Channel; id: string }) {
  return record(tx, userId, event);
}

export function notifySystem(tx: Tx, userId: string, event: Extract<Event, { channel?: never }>) {
  return record(tx, userId, event);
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
    select: { status: true, timezone: true, notificationSettings: { select: { preferences: true } } },
  });
  if (user?.status !== 'ACTIVE') return;
  const now = new Date();
  const rules = notificationRules({
    now,
    timezone: user.timezone,
    preferences: notificationPreferenceSchema.array().parse(user.notificationSettings?.preferences ?? []),
  });
  const known = notificationTypeSchema.safeParse(type);
  const enabled = known.success
    ? rules.resolve(known.data, 'center').mode !== 'off'
    : rules.channels.some((c) => c.channel === 'center' && c.enabled);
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
  // Один ключ на эпизод. Конкурентные повторы ждут фиксации первой вставки.
  const inserted =
    enabled &&
    !recovered &&
    (await tx.notification.createMany({
      data: { userId, cardKey, type, importance, status, reason: channel ?? null, sourceVersion: 1 },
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
    if (
      !recovered &&
      !info &&
      !(
        card.type === 'syncPending' ||
        (card.type === 'syncError' && type === 'syncConflict') ||
        (card.type === 'deliveryFailed' && type === 'reconnectRequired')
      )
    )
      return;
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
    data: { notificationId: card.id, version, sourceVersion, type, status, source: cardKey, occurredAt: now },
  });
}
