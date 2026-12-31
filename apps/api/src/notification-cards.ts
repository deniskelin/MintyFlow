import { newsContent } from './notification-news.js';
import { centerStageVisible, importanceSchema } from './notification-stages.js';
import { activityTitles, personalActivityTypes, activityTypes } from '@mintyflow/contracts';
import { activityContent } from './activity-cards.js';
import {
  financialTitles,
  financialSignalSchema,
  financialEventSchema,
  idSchema,
  notificationCardSchema,
  notificationCategories,
  notificationTypeSchema,
  type NotificationCard,
  type NotificationType,
} from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import { accessible } from './portfolio-access.js';
import { groupCards } from './notification-card-groups.js';
import { digestContent } from './notification-digest-center.js';
import { readSchedule, vacationAllows } from './notification-schedule.js';

const titles: Record<NotificationType, string> = {
  ...financialTitles,
  ...activityTitles,
  upcoming: 'Приближается платёж',
  dueToday: 'Платёж сегодня',
  overdue: 'Платёж просрочен',
  assigned: 'Вам назначен платёж',
  cashGap: 'Кассовый разрыв',
  credit: 'Предупреждение по кредиту',
  invitation: 'Приглашение в портфель',
  roleChanged: 'Ваша роль изменилась',
  news: 'Новости приложения',
  digest: 'Сводка по расписанию',
  accessRevoked: 'Доступ к портфелю отозван',
  ownership: 'Вы стали владельцем портфеля',
  portfolioDeleted: 'Портфель удалён',
};
const creditReasons: Record<string, string> = {
  PAYMENT: 'Приближается платёж',
  GRACE: 'Заканчивается льготный период',
  SHORT: 'Не хватает средств на платёж',
  CAP: 'Превышен лимит снятия без комиссии',
  LIMIT: 'Заканчивается доступный лимит',
  BLOCK: 'Повторное снятие заблокировано',
  CHANGE: 'Изменился план погашения',
  OVERDUE: 'Платёж просрочен',
};

export const historyDays = 90;
export const dayMs = 86_400_000;

// Идентификаторы в карточке не дают права на источник. Проверяем его и текущую роль
// независимо от задержки обработчика, даже для сохранённой записи и старого снимка.
export async function visibleCards(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
  where: Prisma.NotificationWhereInput = {},
) {
  const detail = typeof where.id === 'string' && Object.keys(where).length === 1;
  const groups = await cardGroups(tx, userId, now, where);
  return groups.filter(({ members }) => !detail || members.some((m) => m.id === where.id)).map(({ card }) => card);
}

export async function cardGroups(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
  where: Prisma.NotificationWhereInput = {},
) {
  const settings = await tx.notificationSettings.findUnique({
    where: { userId },
    select: { historyDays: true, schedule: true },
  });
  const days = settings?.historyDays ?? historyDays;
  const schedule = readSchedule(settings?.schedule);
  // Для детализации группы нужны остальные действия, но не вся история сводок.
  const scope =
    schedule.grouping?.enabled && typeof where.id === 'string' && Object.keys(where).length === 1
      ? { OR: [where, { cardKey: { startsWith: 'activity:' }, portfolioId: { not: null } }] }
      : where;
  const portfolios = await tx.portfolio.findMany({
    where: { ...accessible(userId) },
    select: {
      id: true,
      name: true,
      archived: true,
      ownerId: true,
      owner: { select: { status: true } },
      members: {
        where: { OR: [{ userId }, { role: 'MANAGER', user: { status: 'ACTIVE' } }] },
        select: { userId: true, role: true },
      },
      goals: { select: { id: true, name: true } },
      categories: { select: { id: true, name: true } },
      notificationJob: { select: { pending: true } },
    },
  });
  const allowed = new Map(portfolios.filter((p) => !p.archived).map((p) => [p.id, p]));
  const rows = await tx.notification.findMany({
    where: {
      userId,
      AND: [
        scope,
        { OR: [{ status: 'active' }, { updatedAt: { gt: new Date(now.getTime() - days * dayMs) } }] },
        {
          OR: [
            { portfolioId: { in: [...allowed.keys()] } },
            { portfolioId: null, type: 'news' },
            { portfolioId: null, type: { in: personalActivityTypes } },
            { portfolioId: null, type: 'digest' },
            {
              portfolioId: { in: portfolios.filter((p) => p.archived).map((p) => p.id) },
              type: 'portfolioArchived',
            },
            { type: { in: ['invitation', 'accessRevoked', 'portfolioDeleted'] } },
          ],
        },
      ],
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  });
  const inviteIds = rows.flatMap((r) =>
    r.type === 'invitation' && r.reason && idSchema.safeParse(r.reason).success ? [r.reason] : [],
  );
  const invitations = inviteIds.length
    ? await tx.invitation.findMany({
        where: {
          id: { in: inviteIds },
          recipientId: userId,
          expiresAt: { gt: now },
          portfolio: { archived: false, purgeAt: null, ownerId: { not: userId }, members: { none: { userId } } },
        },
        select: { id: true, portfolioId: true },
      })
    : [];
  const invites = new Map(invitations.map((i) => [i.id, i.portfolioId]));
  const operationIds = rows.flatMap((r) => (r.operationId ? [r.operationId] : []));
  const operations = operationIds.length
    ? await tx.operation.findMany({
        where: {
          id: { in: operationIds },
          portfolioId: { in: [...allowed.keys()] },
          purgeAt: null,
          suspended: false,
        },
        select: {
          id: true,
          portfolioId: true,
          name: true,
          payerId: true,
          closed: true,
          cancelled: true,
          kind: true,
          group: true,
          creditKey: true,
          accountId: true,
          due: true,
        },
      })
    : [];
  const plans = new Map(operations.map((o) => [o.id, o]));
  const accountIds = rows.flatMap((r) => (r.accountId ? [r.accountId] : []));
  const accounts = accountIds.length
    ? await tx.account.findMany({
        where: { id: { in: accountIds }, type: { portfolioId: { in: [...allowed.keys()] } } },
        select: { id: true, name: true, archivedOn: true, type: { select: { portfolioId: true, base: true } } },
      })
    : [];
  const credits = new Map(accounts.map((a) => [a.id, a]));
  const cards: NotificationCard[] = [];
  const auditIds = new Map<string, bigint>();
  for (const row of rows) {
    const type = notificationTypeSchema.parse(row.type);
    const { id, version, status, importance, portfolioId, operationId, accountId } = row;
    if (
      row.stageStartedAt &&
      !row.readAt &&
      row.placement === 'inbox' &&
      !centerStageVisible(
        settings?.schedule,
        { occurredAt: row.stageStartedAt, importance: importanceSchema.parse(row.initialImportance ?? importance) },
        { now, importance: importanceSchema.parse(importance), type },
      )
    )
      continue;
    const active = status === 'active';
    const actions: NotificationCard['actions'] = [];
    let message = titles[type];
    let subscriptionReason = 'Включены уведомления об изменениях доступа';
    const source: Partial<NotificationCard> = {};
    const activity = activityTypes.safeParse(type);
    if (type === 'news') {
      if (portfolioId !== null) continue;
      const content = newsContent(row.signal, settings?.schedule);
      if (!content) continue;
      source.title = content.title;
      message = content.message;
      subscriptionReason = content.subscriptionReason;
    } else if (type === 'digest') {
      if (!vacationAllows(schedule, type, now)) continue;
      const digest = await digestContent(tx, row, titles);
      if (!digest) continue;
      message = digest.message;
      source.date = digest.date;
      source.importance = importanceSchema.parse(digest.importance);
      if (portfolioId) {
        const portfolio = allowed.get(portfolioId);
        if (!portfolio) continue;
        source.portfolioId = portfolioId;
        message = (portfolio.name + ' · ' + message).slice(0, 2048);
      }
      subscriptionReason = 'Включена сводка по расписанию';
    } else if (activity.success) {
      const content = activityContent(activity.data, portfolioId, portfolios);
      if (!content) continue;
      message = content.message;
      subscriptionReason = content.subscriptionReason;
      if (content.portfolioId) source.portfolioId = content.portfolioId;
      if (content.open) actions.push('open');
      if (schedule.grouping?.enabled && content.portfolioId && !active) {
        const audit = /^activity:(\d+):/.exec(row.cardKey);
        if (audit) auditIds.set(id, BigInt(audit[1]!));
      }
    } else if (type === 'invitation') {
      if (
        !active ||
        !row.reason ||
        !invites.has(row.reason) ||
        (portfolioId && invites.get(row.reason) !== portfolioId)
      )
        continue;
      source.invitationId = row.reason;
      actions.push('open', 'accept', 'decline');
      subscriptionReason = 'Приглашение адресовано вам';
      message = 'Вы можете принять или отклонить приглашение';
    } else if (type !== 'accessRevoked' && type !== 'portfolioDeleted') {
      const p = portfolioId && allowed.get(portfolioId);
      if (!p) continue;
      const writer = p.ownerId === userId || p.members.some((m) => m.userId === userId && m.role === 'MANAGER');
      source.portfolioId = p.id;
      message = p.name;
      const category = notificationCategories[type];
      if (category !== 'membership') {
        // До обработки новой версии плана не показываем устаревшие суммы и действия.
        if (active && p.notificationJob?.pending) continue;
        if (row.date) source.date = row.date;
        if (row.remaining !== null) source.remaining = row.remaining.toString();
        if (financialEventSchema.safeParse(type).success) {
          const parsed = financialSignalSchema.safeParse(row.signal);
          if (!parsed.success) continue;
          const signal = parsed.data;
          const target = signal.target;
          if (target) {
            const entity =
              target.kind === 'goal'
                ? p.goals.find((g) => g.id === target.goalId)
                : p.categories.find((c) => c.id === target.categoryId);
            if (!entity) continue;
            message += ' · ' + entity.name;
            if (target.kind === 'goal' && !writer) target.action = 'open';
          }
          if (operationId) {
            const operation = plans.get(operationId);
            if (!operation || operation.portfolioId !== p.id) continue;
            source.operationId = operationId;
            message += ' · ' + operation.name;
          }
          if (accountId) {
            const account = credits.get(accountId);
            if (!account || account.type.portfolioId !== p.id) continue;
            source.accountId = accountId;
            if (!operationId) message += ' · ' + account.name;
          }
          source.signal = signal;
          subscriptionReason = 'Включено правило «' + titles[type] + '»';
        } else if (category === 'payments') {
          const plan = operationId && plans.get(operationId);
          if (
            !plan ||
            plan.portfolioId !== p.id ||
            (active && (plan.closed || plan.cancelled || plan.due !== row.date))
          )
            continue;
          const assigned = writer && plan.payerId === userId;
          if (active && type === 'assigned' && !assigned) continue;
          source.operationId = plan.id;
          if (plan.accountId) source.accountId = plan.accountId;
          if (
            plan.payerId &&
            plan.kind === 'EXPENSE' &&
            !plan.group &&
            ((plan.payerId === p.ownerId && p.owner.status === 'ACTIVE') ||
              p.members.some((m) => m.userId === plan.payerId && m.role === 'MANAGER'))
          )
            source.payerId = plan.payerId;
          message = p.name + ' · ' + plan.name;
          subscriptionReason =
            assigned && row.assigned ? 'Вы назначены ответственным за платёж' : 'Включены напоминания о платежах';
          if (
            active &&
            writer &&
            plan.kind === 'EXPENSE' &&
            plan.accountId &&
            !plan.group &&
            !plan.creditKey &&
            (row.remaining ?? 0n) > 0n
          )
            actions.push('confirm', 'partialPayment');
        } else if (type === 'credit') {
          const account = accountId && credits.get(accountId);
          if (
            !account ||
            account.type.base !== 'CREDIT' ||
            account.type.portfolioId !== p.id ||
            (active && account.archivedOn)
          )
            continue;
          source.accountId = account.id;
          message = p.name + ' · ' + account.name + ' · ' + (creditReasons[row.reason ?? ''] ?? titles.credit);
          subscriptionReason = 'Включены предупреждения по кредитам';
        } else subscriptionReason = 'Включены предупреждения о кассовом разрыве';
      }
      actions.unshift('open');
    }
    const requiresAction = active && actions.length > 0;
    if (requiresAction) actions.push('snooze');
    cards.push(
      notificationCardSchema.parse({
        id,
        version,
        type,
        status,
        importance,
        actions,
        requiresAction,
        title: titles[type],
        message,
        subscriptionReason,
        ...source,
        updatedAt: row.updatedAt.toISOString(),
        readAt: row.readAt?.toISOString() ?? null,
        saved: row.saved,
        placement:
          row.placement === 'snoozed'
            ? { kind: 'snoozed', until: row.snoozedUntil?.toISOString() }
            : { kind: row.placement },
      }),
    );
  }
  return groupCards(tx, userId, cards, auditIds);
}
