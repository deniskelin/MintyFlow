import { BadRequestException } from '@nestjs/common';
import type { Prisma } from './generated/prisma/client.js';
import { SeriesPlanStore, type SeriesVersion } from './storage/series.js';

type Tx = Prisma.TransactionClient;

// Ответственным за платёж может быть только активный участник портфеля с правом записи.
export async function eligiblePayer(tx: Tx, portfolioId: string, userId: string) {
  const portfolio = await tx.portfolio.findUnique({
    where: { id: portfolioId },
    select: { ownerId: true, archived: true, purgeAt: true },
  });
  if (!portfolio || portfolio.archived || portfolio.purgeAt) return false;
  if (portfolio.ownerId === userId) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
    return user?.status === 'ACTIVE';
  }
  const member = await tx.membership.findUnique({
    where: { portfolioId_userId: { portfolioId, userId } },
    select: { role: true, user: { select: { status: true } } },
  });
  return member?.role === 'MANAGER' && member.user.status === 'ACTIVE';
}

export async function validatePayer(
  tx: Tx,
  portfolioId: string,
  payerId: string | null | undefined,
  kind: string,
  closed: boolean,
) {
  if (!payerId) return null;
  if (kind !== 'EXPENSE' || closed) throw new BadRequestException();
  if (!(await eligiblePayer(tx, portfolioId, payerId))) throw new BadRequestException();
  return payerId;
}

export async function clearOperationDeliveries(tx: Tx, operationIds: readonly string[]) {
  if (!operationIds.length) return;
  // До фонового пересчёта старое назначение уже не должно давать действие или доставку.
  const ids = [...operationIds];
  const cards = await tx.notification.findMany({
    where: { operationId: { in: ids }, assigned: true, status: 'active' },
    select: {
      id: true,
      userId: true,
      operationId: true,
      version: true,
      sourceVersion: true,
      type: true,
      cardKey: true,
    },
  });
  if (cards.length) {
    const operations = await tx.operation.findMany({
      where: { id: { in: ids } },
      select: { id: true, payerId: true },
    });
    const payers = new Map(operations.map((o) => [o.id, o.payerId]));
    const now = new Date();
    for (const card of cards) {
      if (card.operationId && payers.get(card.operationId) === card.userId) continue;
      await tx.notificationEvent.updateMany({
        where: { notificationId: card.id, expiresAt: null },
        data: { expiresAt: now },
      });
      await tx.notification.update({
        where: { id: card.id, version: card.version },
        data: {
          status: 'stale',
          assigned: false,
          placement: 'archive',
          snoozedUntil: null,
          version: { increment: 1 },
          events: {
            create: {
              version: card.version + 1,
              type: card.type,
              status: 'stale',
              source: card.cardKey,
              sourceVersion: card.sourceVersion,
              occurredAt: now,
            },
          },
        },
      });
    }
  }
  await tx.telegramDelivery.deleteMany({
    where: { operationId: { in: ids }, status: 'PENDING' },
  });
}

function versionsWithoutPayer(versions: readonly SeriesVersion[], userId: string) {
  let changed = false;
  const next = versions.map((version) => {
    if (version.plan.payerId !== userId) return version;
    changed = true;
    return { ...version, plan: { ...version.plan, payerId: null } };
  });
  return changed ? next : null;
}

// При отзыве доступа или смене роли на наблюдателя снимаем назначения и ожидающие напоминания.
export async function clearPayerAssignments(tx: Tx, portfolioId: string, userId: string) {
  const operations = await tx.operation.findMany({
    where: { portfolioId, payerId: userId },
    select: { id: true },
  });
  if (operations.length) {
    await tx.operation.updateMany({
      where: { portfolioId, payerId: userId },
      data: { payerId: null },
    });
    await clearOperationDeliveries(
      tx,
      operations.map((operation) => operation.id),
    );
  }
  const series = await tx.recurringSeries.findMany({
    where: { portfolioId },
    select: { id: true, versions: true },
  });
  for (const item of series) {
    const next = versionsWithoutPayer(SeriesPlanStore.decodeVersions(item.versions), userId);
    if (!next) continue;
    await tx.recurringSeries.update({
      where: { id: item.id },
      data: { versions: SeriesPlanStore.encodeVersions(next), revision: { increment: 1 } },
    });
  }
  return operations.length;
}

// Блокировка пользователя администратором также лишает его права оплаты во всех портфелях.
export async function clearPayerEverywhere(tx: Tx, userId: string) {
  const operations = await tx.operation.findMany({
    where: { payerId: userId },
    select: { id: true },
  });
  if (operations.length) {
    await tx.operation.updateMany({ where: { payerId: userId }, data: { payerId: null } });
    await clearOperationDeliveries(
      tx,
      operations.map((operation) => operation.id),
    );
  }
  const series = await tx.recurringSeries.findMany({
    where: {
      portfolio: { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
    },
    select: { id: true, versions: true },
  });
  for (const item of series) {
    const next = versionsWithoutPayer(SeriesPlanStore.decodeVersions(item.versions), userId);
    if (!next) continue;
    await tx.recurringSeries.update({
      where: { id: item.id },
      data: { versions: SeriesPlanStore.encodeVersions(next), revision: { increment: 1 } },
    });
  }
  return operations.length;
}
