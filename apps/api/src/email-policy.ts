import {
  dateSchema,
  idSchema,
  notificationPreferenceSchema,
  notificationTypeSchema,
  notificationCategories,
  activityTypes,
  financialCategories,
  type NotificationType,
} from '@mintyflow/contracts';
import { systemDeliveryAllowed } from './activity-delivery.js';
import { z } from 'zod';
import type { Prisma } from './generated/prisma/client.js';
import { visibleCards, dayMs } from './notification-cards.js';
import { notificationRules } from './notification-rules.js';
import { authorizeDigest, postpone, quietSummary } from './notification-digest-external.js';
import { vacationAllows } from './notification-schedule.js';
import { accessible } from './portfolio-access.js';
import { localDate, quietNow } from './timezone.js';
import { decideNotificationStage, importanceSchema, readSchedule } from './notification-stages.js';
import { planCardJobs, restoreStage, stageCard, stageFields } from './notification-stage-queue.js';

type Tx = Prisma.TransactionClient;
export async function lockRecipient(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR NO KEY UPDATE`;
}

export async function enqueueExternal(tx: Tx, notificationId: string, version: number, occurredAt: Date) {
  await tx.$executeRaw`SELECT enqueue_channels(${notificationId}::uuid,${version}::integer,${occurredAt}::timestamptz)`;
  await planCardJobs(tx, notificationId, version);
}

const sourceSchema = z.strictObject({
  quietSince: z.iso.datetime().optional(),
  quietSummary: z.boolean().optional(),
  operationId: idSchema.nullish(),
  accountId: idSchema.nullish(),
  invitationId: idSchema.nullish(),
  date: dateSchema.nullish(),
  assigned: z.boolean().optional(),
  activeKey: idSchema.optional(),
  episode: idSchema.optional(),
  informational: z.boolean().optional(),
  reason: z.string().nullable().optional(),
  importance: importanceSchema.optional(),
  activity: z.strictObject({ own: z.boolean(), affected: z.boolean() }).optional(),
});
export type Channel = 'telegram' | 'email' | 'push';
export type ExternalSignal = {
  channel?: Channel;
  userId: string;
  portfolioId: string | null;
  type: NotificationType;
  sourceVersion: number;
  eventId: string;
  occurredAt: Date;
  source: z.infer<typeof sourceSchema>;
};
// Независимая от центра постановка с устойчивым UUID. Передаём только признаки для повторной проверки.
export async function enqueueExternalSignal(tx: Tx, input: ExternalSignal) {
  const { userId, portfolioId, type, sourceVersion, eventId, occurredAt } = input;
  if (occurredAt.getTime() <= Date.now() - dayMs || occurredAt.getTime() > Date.now() + 60000) return;
  const signal = sourceSchema.parse(input.source);
  const email =
    input.channel && input.channel !== 'email'
      ? null
      : await tx.emailBinding.findFirst({
          where: { userId, verifiedAt: { lte: occurredAt } },
          select: { verifiedId: true },
        });
  const devices =
    input.channel && input.channel !== 'push'
      ? []
      : await tx.pushSubscription.findMany({
          where: { userId, state: 'active', connectedAt: { lte: occurredAt } },
          select: { id: true, version: true },
        });
  const bindings: { channel: Channel; bindingId: string; bindingVersion: number }[] = devices.map(
    ({ id, version }) => ({ channel: 'push', bindingId: id, bindingVersion: version }),
  );
  if (email?.verifiedId) bindings.push({ channel: 'email', bindingId: email.verifiedId, bindingVersion: 1 });
  if (input.channel === 'telegram') {
    const account = await tx.telegramAccount.findFirst({
      where: { userId, botState: 'OK', linkedAt: { lte: occurredAt } },
      select: { id: true, chatId: true, telegramId: true },
    });
    if (account && account.chatId === account.telegramId)
      bindings.push({ channel: 'telegram', bindingId: account.id, bindingVersion: 1 });
  }
  if (bindings.length) {
    const settings =
      input.channel === 'telegram'
        ? null
        : await tx.notificationSettings.findUnique({
            where: { userId },
            select: { schedule: true, preferences: true, user: { select: { timezone: true } } },
          });
    const schedule = readSchedule(settings?.schedule);
    const importance = signal.importance ?? (type === 'invitation' || type === 'upcoming' ? 'normal' : 'important');
    const rules =
      settings && schedule.delivery?.mode === 'sequential'
        ? notificationRules({
            now: occurredAt,
            timezone: settings.user.timezone,
            importance,
            preferences: notificationPreferenceSchema.array().parse(settings.preferences),
            ...(portfolioId && { portfolioId }),
            ...(signal.activity && { activity: signal.activity }),
            assignedToRecipient: !!signal.assigned,
            email: { available: true, connected: true },
            push: { available: true, connected: true },
          })
        : null;
    const data: Prisma.ChannelDeliveryCreateManyInput[] = [];
    for (const binding of bindings) {
      const fields = stageFields(schedule, binding.channel, occurredAt, importance);
      if (
        !fields ||
        rules?.resolve(type, binding.channel).reasons.some((r) => r !== 'paused' && r !== 'quietHours')
      )
        continue;
      data.push({
        ...binding,
        userId,
        portfolioId,
        type,
        signal,
        sourceVersion,
        notificationId: idSchema.parse(eventId),
        eventVersion: input.channel ? 1 : sourceVersion,
        occurredAt,
        runAt: occurredAt,
        ...fields,
      });
    }
    if (data.length) await tx.channelDelivery.createMany({ data, skipDuplicates: true });
  }
}
async function currentSource(tx: Tx, input: ExternalSignal, now: Date) {
  const { type, userId, portfolioId, source, sourceVersion } = input;
  if (type === 'accessRevoked' || type === 'portfolioDeleted') return !portfolioId;
  if (type === 'invitation')
    return (
      !!source.invitationId &&
      !!(await tx.invitation.findFirst({
        where: {
          id: source.invitationId,
          recipientId: userId,
          expiresAt: { gt: now },
          portfolio: { archived: false, purgeAt: null, ownerId: { not: userId }, members: { none: { userId } } },
        },
        select: { id: true },
      }))
    );
  const activity = activityTypes.safeParse(type).success;
  if (source.episode && notificationCategories[type] === 'system') {
    return (
      !portfolioId &&
      !!(await tx.externalEpisode.findFirst({ where: { id: source.episode, userId, type }, select: { id: true } }))
    );
  }
  if (activity && ['security', 'system'].includes(notificationCategories[type])) return !portfolioId;
  if (!portfolioId) return false;
  const portfolio = await tx.portfolio.findFirst({
    where: { id: portfolioId, ...accessible(userId), archived: type === 'portfolioArchived' },
    select: {
      ownerId: true,
      members: { where: { userId }, select: { role: true } },
      notificationJob: { select: { sourceVersion: true, pending: true } },
    },
  });
  if (!portfolio) return false;
  if (type === 'ownership') return portfolio.ownerId === userId;
  if (type === 'roleChanged') return true;
  if (activity) return !!source.activity;
  if (portfolio.notificationJob?.pending) return 'later';
  if (source.informational && type in financialCategories) return true;
  if (portfolio.notificationJob?.sourceVersion !== sourceVersion) return false;
  if (notificationCategories[type] === 'payments') {
    if (!source.operationId || !source.date) return false;
    if (
      (source.assigned || type === 'assigned') &&
      portfolio.ownerId !== userId &&
      portfolio.members[0]?.role !== 'MANAGER'
    )
      return false;
    return !!(await tx.operation.findFirst({
      where: {
        id: source.operationId,
        portfolioId,
        purgeAt: null,
        suspended: false,
        closed: false,
        cancelled: false,
        due: source.date,
        ...((type === 'assigned' || source.assigned) && { payerId: userId }),
      },
      select: { id: true },
    }));
  }
  if (type === 'credit')
    return (
      !!source.accountId &&
      !!(await tx.account.findFirst({
        where: { id: source.accountId, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
        select: { id: true },
      }))
    );
  return true;
}

export async function authorize(tx: Tx, id: string, now: Date) {
  const job = await tx.channelDelivery.findUnique({
    where: { id },
    include: {
      user: {
        select: {
          timezone: true,
          status: true,
          notificationSettings: { select: { preferences: true, schedule: true } },
        },
      },
      notification: {
        include: {
          portfolio: { select: { ownerId: true, notificationJob: { select: { pending: true } } } },
          events: { orderBy: { version: 'desc' }, take: 1 },
        },
      },
    },
  });
  if (
    !job ||
    job.state !== 'processing' ||
    job.claimed ||
    job.occurredAt.getTime() <= now.getTime() - dayMs ||
    job.user.status !== 'ACTIVE'
  )
    return null;
  const n = job.notification;
  const stage = job.stage === null ? null : restoreStage(job);
  if (job.stage !== null && !stage) return null;
  const event = n?.events[0];
  if (
    n &&
    ((n.type === 'ownership' && n.portfolio?.ownerId !== job.userId) ||
      n.userId !== job.userId ||
      n.portfolioId !== job.portfolioId ||
      n.type !== job.type ||
      n.sourceVersion !== job.sourceVersion ||
      (n.placement !== 'inbox' && !(stage && n.placement === 'snoozed')) ||
      !['active', 'informational'].includes(n.status) ||
      (event &&
        (event.version > job.eventVersion ||
          (event.version === job.eventVersion && event.expiresAt && event.expiresAt <= now))))
  )
    return null;
  const type = notificationTypeSchema.parse(job.type);
  const { timezone } = job.user;
  const channel = job.channel;
  if (channel !== 'email' && channel !== 'push' && channel !== 'telegram') return null;
  if (type === 'digest') {
    const values = await authorizeDigest(tx, job, now, timezone, job.user.notificationSettings);
    if (!values || values === 'later') return values;
    return { job, type, values, channel, targetId: job.notificationId };
  }
  const signal = n ? undefined : sourceSchema.parse(job.signal);
  const source = n ?? signal!;

  const day = localDate(now, timezone);
  const days = source.date ? (Date.parse(source.date) - Date.parse(day)) / dayMs : undefined;
  if (type === 'incomeExpected' && days !== undefined && days < 0) return null;
  if ((type === 'dueToday' && days !== 0) || (type === 'overdue' && (days === undefined || days >= 0))) return null;
  const reason = n?.reason ?? signal?.reason ?? null;
  if (!systemDeliveryAllowed(type, reason, channel)) return null;
  if (activityTypes.safeParse(type).success && job.portfolioId && !signal?.activity) return null;

  const stageTarget = stage ? (n ?? (await stageCard(tx, job, signal!))) : null;
  const importance = stageTarget ? importanceSchema.parse(stageTarget.importance) : signal?.importance;
  const schedule = channel === 'telegram' ? {} : readSchedule(job.user.notificationSettings?.schedule);
  const quietSince = signal?.quietSince ?? (n ? sourceSchema.safeParse(job.signal).data?.quietSince : undefined);
  const rule = notificationRules({
    now,
    timezone,
    schedule: { allowCriticalDuringQuiet: schedule.allowCriticalDuringQuiet },
    ...(signal?.activity && { activity: signal.activity }),
    ...(importance && { importance }),
    ...(n && !stage && channel !== 'telegram' && { importance: importanceSchema.parse(n.importance) }),
    assignedToRecipient: !!source.assigned,
    ...(days !== undefined && { daysUntil: days }),
    ...(job.portfolioId && { portfolioId: job.portfolioId }),
    [channel]: { available: true, connected: true },
    preferences: notificationPreferenceSchema.array().parse(job.user.notificationSettings?.preferences ?? []),
  }).resolve(type, channel);
  if (rule.reasons.some((r) => r !== 'paused' && r !== 'quietHours')) return null;
  if (
    type === 'credit' &&
    reason &&
    Object.entries(rule.values.creditReasons ?? {}).some(([key, enabled]) => key === reason && !enabled)
  )
    return null;
  if (type === 'cashGap' && days !== undefined && days > (rule.values.daysAhead ?? 7)) return null;
  const vacation = !vacationAllows(schedule, type, now);
  const quiet = rule.reasons.includes('quietHours');
  if (!stage && channel !== 'telegram' && (rule.mode === 'off' || vacation)) {
    if (quiet && schedule.quietExit === 'skip') return null;
    return postpone(tx, job, new Date(+now + 60000), quiet ? (quietSince ?? now.toISOString()) : undefined);
  }
  if (
    (!stage && rule.mode === 'off') ||
    (type === 'dueToday' && quietNow(now, timezone, '00:00', rule.values.dueTime ?? '09:00')) ||
    (n?.portfolio?.notificationJob?.pending && notificationCategories[type] !== 'membership')
  )
    return 'later';
  if (n) {
    const [card] = await visibleCards(tx, n.userId, now, { id: n.id, version: n.version });
    if (!card) return null;
  } else {
    const valid = await currentSource(
      tx,
      { ...job, channel, type, eventId: job.notificationId, source: signal! },
      now,
    );
    if (valid === 'later') return valid;
    if (!valid) return null;
  }
  let targetId = signal?.episode ?? job.notificationId;
  if (stage) {
    const card = stageTarget;
    if (schedule.delivery?.mode === 'sequential' && !schedule.delivery.stages.some((s) => s.channel === channel))
      return null;
    const decision = decideNotificationStage(stage, {
      now,
      hasAccess: true,
      job: { ...job, ownsReservation: true },
      active: !card || (card.placement !== 'archive' && ['active', 'informational'].includes(card.status)),
      readAt: card?.readAt ?? null,
      snoozedUntil: card?.snoozedUntil ?? null,
      importance: importance ?? stage.initialImportance,
      reasons: vacation ? [...rule.reasons, 'paused'] : rule.reasons,
      allowCriticalDuringQuietHours: !!schedule.allowCriticalDuringQuiet,
    });
    if (decision.action === 'wait') {
      if (quiet && schedule.quietExit === 'skip') return null;
      // Повторная проверка в хранилище транспорта тоже может застать новую паузу.
      return postpone(tx, job, decision.runAt, quiet ? (quietSince ?? now.toISOString()) : undefined);
    }
    if (decision.action !== 'deliver') return null;
    if (card) targetId = card.id;
  } else if (signal?.activeKey && job.portfolioId) {
    const cards = await tx.notification.findMany({
      where: {
        userId: job.userId,
        portfolioId: job.portfolioId,
        type,
        status: 'active',
        accountId: signal.accountId ?? null,
        operationId: signal.operationId ?? null,
        reason,
        date: signal.date ?? null,
      },
      select: { id: true, placement: true, snoozedUntil: true },
      take: 2,
    });
    const card = cards.length === 1 ? cards[0] : undefined;
    if (card?.placement === 'snoozed' && card.snoozedUntil && card.snoozedUntil > now) return 'later';
    if (card?.placement === 'archive') return null;
    if (card) targetId = card.id;
  }
  if (quietSince && channel !== 'telegram') {
    if (schedule.quietExit === 'skip') return null;
    if (schedule.quietExit === 'digest') {
      if (!(await quietSummary(tx, job, quietSince))) return null;
      return {
        job: { ...job, portfolioId: null },
        type: 'digest' as const,
        values: { privacy: 'minimal' as const },
        channel,
        targetId: job.id,
      };
    }
  }
  return { job, type, values: rule.values, channel, targetId };
}

export async function claim(tx: Tx, id: string, attempt: number) {
  return (
    (
      await tx.channelDelivery.updateMany({
        where: { id, attempt, state: 'processing', claimed: false },
        data: { claimed: true },
      })
    ).count === 1
  );
}
