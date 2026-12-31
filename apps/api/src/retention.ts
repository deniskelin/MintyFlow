import type { Database } from './database.js';

const batchSize = 5000;
const maxBatches = 40;
const dayMs = 86_400_000;
const budgetMs = 45_000;

async function deleteInBatches(remove: () => Promise<number>, deadline: number) {
  for (let index = 0; index < maxBatches; index++) {
    if (Date.now() >= deadline) break;
    const removed = await remove();
    if (removed < batchSize) break;
  }
}

export async function pruneOldChannelQueue(db: Database, now: Date, deadline = Date.now() + budgetMs) {
  const cutoff = new Date(now.getTime() - 30 * dayMs);
  const day = cutoff.toISOString().slice(0, 10);
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "ChannelDelivery"
    WHERE ctid IN (
      SELECT ctid FROM "ChannelDelivery"
      WHERE "occurredAt" < ${cutoff}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "ExternalEpisode"
    WHERE ctid IN (
      SELECT ctid FROM "ExternalEpisode"
      WHERE "occurredAt" < ${cutoff}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "EmailReservation"
    WHERE ctid IN (
      SELECT ctid FROM "EmailReservation"
      WHERE day < ${day}
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "PushSubscription"
    WHERE ctid IN (
      SELECT p.ctid FROM "PushSubscription" p
      JOIN "Session" s ON s.id = p."sessionId"
      WHERE s."expiresAt" <= ${now}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
}

export async function pruneOldAuditEvents(db: Database, now: Date, deadline = Date.now() + budgetMs) {
  const days = Number(process.env.MINTYFLOW_AUDIT_RETENTION_DAYS);
  if (!Number.isFinite(days) || days <= 0) return;
  const cutoff = new Date(now.getTime() - days * dayMs);
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "AuditEvent"
    WHERE ctid IN (
      SELECT ctid FROM "AuditEvent"
      WHERE "createdAt" <= ${cutoff}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
}

export async function pruneOldNotifications(
  db: Database,
  now: Date,
  historyCutoff: Date,
  deadline = Date.now() + budgetMs,
) {
  const dayCutoff = new Date(now.getTime() - dayMs);
  const attemptCutoff = new Date(now.getTime() - 30 * dayMs);
  const configuredSyncDays = process.env.MINTYFLOW_SYNC_COMMAND_RETENTION_DAYS;
  const syncDays =
    configuredSyncDays === undefined || configuredSyncDays === '' ? 3650 : Number(configuredSyncDays);
  const syncCutoff = Number.isFinite(syncDays) && syncDays > 0 ? new Date(now.getTime() - syncDays * dayMs) : null;
  const configuredCommandDays = process.env.MINTYFLOW_NOTIFICATION_COMMAND_RETENTION_DAYS;
  const commandDays =
    configuredCommandDays === undefined || configuredCommandDays === '' ? 3650 : Number(configuredCommandDays);
  const commandCutoff =
    Number.isFinite(commandDays) && commandDays > 0 ? new Date(now.getTime() - commandDays * dayMs) : null;
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "NotificationSnapshot"
    WHERE ctid IN (
      SELECT ctid FROM "NotificationSnapshot"
      WHERE "createdAt" <= ${dayCutoff}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  if (commandCutoff) {
    await deleteInBatches(
      () => db.$executeRaw`
      DELETE FROM "NotificationCommand"
      WHERE ctid IN (
        SELECT ctid FROM "NotificationCommand"
        WHERE "createdAt" <= ${commandCutoff}::timestamptz
        LIMIT ${batchSize}
      )
    `,
      deadline,
    );
  }
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "DeliveryAttempt"
    WHERE ctid IN (
      SELECT ctid FROM "DeliveryAttempt"
      WHERE at <= ${attemptCutoff}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "TelegramDelivery"
    WHERE ctid IN (
      SELECT ctid FROM "TelegramDelivery"
      WHERE "createdAt" <= ${historyCutoff}::timestamptz
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  if (syncCutoff) {
    await deleteInBatches(
      () => db.$executeRaw`
      DELETE FROM "SyncCommand"
      WHERE ctid IN (
        SELECT ctid FROM "SyncCommand"
        WHERE "createdAt" <= ${syncCutoff}::timestamptz
        LIMIT ${batchSize}
      )
    `,
      deadline,
    );
  }
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "NotificationDigestInterval"
    WHERE ctid IN (
      SELECT d.ctid FROM "NotificationDigestInterval" d
      WHERE d."scheduledAt" <= ${now}::timestamptz - INTERVAL '30 days'
        AND d."scheduledAt" <= ${now}::timestamptz - INTERVAL '24 hours' * COALESCE(
          (SELECT s."historyDays" FROM "NotificationSettings" s WHERE s."userId" = d."userId"), 90
        )
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
  await deleteInBatches(
    () => db.$executeRaw`
    DELETE FROM "Notification"
    WHERE ctid IN (
      SELECT n.ctid FROM "Notification" n
      WHERE n.status IN ('informational','completed','cancelled','stale')
        AND n."updatedAt" <= ${now}::timestamptz - INTERVAL '30 days'
        AND n."updatedAt" <= ${now}::timestamptz - INTERVAL '24 hours' * COALESCE(
          (SELECT s."historyDays" FROM "NotificationSettings" s WHERE s."userId" = n."userId"), 90
        )
      LIMIT ${batchSize}
    )
  `,
    deadline,
  );
}
