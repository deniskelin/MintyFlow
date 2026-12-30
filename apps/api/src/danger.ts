import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { DangerActionInput, DangerTransfer } from '@mintyflow/contracts';
import { Access, AuthGuard, clientCookie, cookieName, cookieOptions, deviceCookie } from './access.js';
import { lockActiveAdmins } from './admin-lock.js';
import { authorLabel, authorSelect } from './authors.js';
import { Database } from './database.js';
import type { Prisma } from './generated/prisma/client.js';
import { lock, recordActor } from './portfolio-access.js';
import { clearPayerEverywhere } from './payment-assignments.js';
import { notifyOwnershipTransfer, notifyPortfolioDeletion } from './portfolio-notifications.js';
import { writePortfolio } from './portfolio-write.js';
import { removeArchiveDir, removeArchivePath } from './data-archive/store.js';

export const RESET_PHRASE = 'СБРОСИТЬ';
export const DELETE_PHRASE = 'Удалить аккаунт';
export const LAST_ADMIN_MESSAGE = 'В экземпляре должен остаться хотя бы один администратор.';

export function matchesPhrase(value: string, expected: string) {
  const normalize = (text: string) => text.trim().toLocaleLowerCase('ru-RU');
  return normalize(value) === normalize(expected);
}

type OwnedPortfolio = {
  id: string;
  name: string;
  archived: boolean;
  purgeAt: Date | null;
  ownerId: string;
};

type ArchiveJobPaths = { id: string; archivePath: string | null; stagingPath: string | null };
type ArchiveJobLock = ArchiveJobPaths & { kind: string; status: string };

// Блокирует строки заданий архива до конца транзакции: confirmImport/resumeImport
// не смогут перевести задание в APPLYING параллельно с удалением данных.
async function lockUserArchiveJobs(tx: Prisma.TransactionClient, userId: string) {
  const jobs = await tx.$queryRaw<ArchiveJobLock[]>`
    SELECT id, kind::text AS kind, status::text AS status, "archivePath", "stagingPath"
    FROM "DataArchiveJob"
    WHERE "userId" = ${userId}::uuid
    ORDER BY id
    FOR UPDATE
  `;
  if (jobs.some((job) => job.kind === 'IMPORT' && job.status === 'APPLYING')) {
    throw new ConflictException('Дождитесь завершения импорта архива данных.');
  }
  return jobs;
}

async function removeArchiveJobFiles(jobs: readonly ArchiveJobPaths[]) {
  for (const job of jobs) {
    await removeArchivePath(job.archivePath);
    await removeArchivePath(job.stagingPath);
    await removeArchiveDir(`imports/${job.id}`);
    await removeArchiveDir(`exports/${job.id}`);
  }
}

async function lockOwnedPortfolios(tx: Prisma.TransactionClient, userId: string) {
  const ids = (
    await tx.portfolio.findMany({ where: { ownerId: userId }, select: { id: true }, orderBy: { id: 'asc' } })
  ).map((item) => item.id);
  const owned: OwnedPortfolio[] = [];
  for (const id of ids) {
    const item = await lock(tx, id);
    if (item?.ownerId === userId) owned.push({ id, ...item });
  }
  return owned;
}

async function transferOwnedPortfolio(
  tx: Prisma.TransactionClient,
  userId: string,
  portfolio: OwnedPortfolio,
  recipientId: string,
) {
  if (portfolio.purgeAt) throw new BadRequestException('Портфель из корзины нельзя передать.');
  if (recipientId === userId) throw new BadRequestException('Нельзя передать портфель самому себе.');
  const member = await tx.membership.findUnique({
    where: { portfolioId_userId: { portfolioId: portfolio.id, userId: recipientId } },
    select: { userId: true },
  });
  if (!member) throw new BadRequestException('Получатель не является участником портфеля.');
  await tx.membership.delete({
    where: { portfolioId_userId: { portfolioId: portfolio.id, userId: recipientId } },
  });
  await tx.portfolio.update({ where: { id: portfolio.id }, data: { ownerId: recipientId } });
  await tx.membership.upsert({
    where: { portfolioId_userId: { portfolioId: portfolio.id, userId } },
    create: { portfolioId: portfolio.id, userId, role: 'MANAGER' },
    update: { role: 'MANAGER' },
  });

  await notifyOwnershipTransfer(tx, {
    portfolioId: portfolio.id,
    portfolioName: portfolio.name,
    actorId: userId,
    recipientId,
  });
}

// Удаляет собственные портфели безвозвратно, предварительно передавая выбранные владения.
// Возвращает идентификаторы безвозвратно удалённых портфелей.
async function disposeOwnedPortfolios(tx: Prisma.TransactionClient, userId: string, transfers: DangerTransfer[]) {
  const owned = await lockOwnedPortfolios(tx, userId);
  const ownedById = new Map(owned.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const transferred = new Set<string>();
  await recordActor(tx, userId);
  for (const transfer of transfers) {
    if (seen.has(transfer.portfolioId)) throw new BadRequestException('Портфель указан в передаче несколько раз.');
    seen.add(transfer.portfolioId);
    const portfolio = ownedById.get(transfer.portfolioId);
    if (!portfolio) throw new BadRequestException('Портфель для передачи не принадлежит пользователю.');
    await transferOwnedPortfolio(tx, userId, portfolio, transfer.recipientId);
    transferred.add(portfolio.id);
  }
  const removed = owned
    .filter((item) => !transferred.has(item.id))
    .map((item) => item.id)
    .sort();
  if (!removed.length) return removed;
  const groups = [
    ...new Set(
      (
        await tx.operation.findMany({
          where: { portfolioId: { in: removed }, group: { not: null } },
          select: { group: true },
        })
      ).map((item) => item.group!),
    ),
  ];
  if (groups.length) {
    const peers = await tx.operation.findMany({
      where: { group: { in: groups }, portfolioId: { notIn: removed } },
      select: { group: true, portfolioId: true },
    });
    const peerIds = [...new Set(peers.map((item) => item.portfolioId))].sort();
    for (const peerId of peerIds) {
      if (!ownedById.has(peerId)) await lock(tx, peerId);
    }
    const peerGroups = [...new Set(peers.map((item) => item.group!))];
    if (peerGroups.length) {
      await tx.operation.updateMany({
        where: { group: { in: peerGroups }, portfolioId: { notIn: removed }, closed: false },
        data: { cancelled: true },
      });
      await tx.operation.updateMany({
        where: { group: { in: peerGroups }, portfolioId: { notIn: removed }, payments: { some: {} } },
        data: { detached: true },
      });
    }
  }
  for (const id of removed) {
    await notifyPortfolioDeletion(tx, {
      portfolioId: id,
      portfolioName: ownedById.get(id)!.name,
      actorId: userId,
    });
  }
  await tx.portfolio.deleteMany({ where: { id: { in: removed } } });
  await tx.telegramDelivery.deleteMany({ where: { portfolioId: { in: removed } } });
  return removed;
}

function assertPhrase(value: string, expected: string) {
  if (!matchesPhrase(value, expected)) throw new BadRequestException('Контрольная фраза не совпадает.');
}

@Controller('api/auth/danger')
@UseGuards(AuthGuard)
export class DangerController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async overview(@Headers('cookie') cookie: string) {
    const { user } = await this.access.require(cookie);
    const [portfolios, accounts, operations, admins] = await this.db.$transaction(
      [
        this.db.portfolio.findMany({
          where: { ownerId: user.id },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            name: true,
            archived: true,
            purgeAt: true,
            members: {
              where: { userId: { not: user.id } },
              orderBy: { userId: 'asc' },
              select: { userId: true, user: authorSelect },
            },
          },
        }),
        this.db.account.count({ where: { type: { portfolio: { ownerId: user.id } } } }),
        this.db.operation.count({ where: { portfolio: { ownerId: user.id } } }),
        this.db.user.count({ where: { isAdmin: true, status: 'ACTIVE' } }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const active = portfolios.filter((item) => !item.purgeAt && !item.archived).length;
    const archived = portfolios.filter((item) => !item.purgeAt && item.archived).length;
    const trashed = portfolios.filter((item) => !!item.purgeAt).length;
    return {
      isLastAdmin: user.isAdmin && admins <= 1,
      requiresPassword: !!user.passwordHash,
      totp: !!user.totpSecret,
      phrases: { reset: RESET_PHRASE, deleteAccount: user.email ?? DELETE_PHRASE },
      summary: { portfolios: portfolios.length, active, archived, trashed, accounts, operations },
      shared: portfolios
        .filter((item) => !item.purgeAt && item.members.length)
        .map((item) => ({
          id: item.id,
          name: item.name,
          archived: item.archived,
          members: item.members.map((member) => ({ id: member.userId, email: authorLabel(member.user) })),
        })),
    };
  }

  @Post('reset')
  @HttpCode(204)
  async reset(@Headers('cookie') cookie: string, @Body() body: DangerActionInput) {
    const initial = await this.access.require(cookie);
    assertPhrase(body.phrase, RESET_PHRASE);
    const { userId } = await this.access.confirm(cookie, body);
    if (initial.userId !== userId) throw new UnauthorizedException();
    const archiveJobs: ArchiveJobPaths[] = [];
    await writePortfolio({
      db: this.db,
      actorId: userId,
      mutate: async (tx, write) => {
        const jobs = await lockUserArchiveJobs(tx, userId);
        await disposeOwnedPortfolios(tx, userId, body.transfers);
        archiveJobs.push(...jobs);
        for (const job of jobs) {
          await tx.syncCommand.deleteMany({
            where: { userId, key: { startsWith: `${job.id}:` } },
          });
        }
        if (jobs.length) await tx.dataArchiveJob.deleteMany({ where: { userId } });
        await tx.user.update({ where: { id: userId }, data: { selection: [], intro: {}, onboarded: false } });
        write.declareAudit({
          category: 'profile',
          action: 'account.reset',
          targetUserId: userId,
          metadata: { transfers: body.transfers.length },
        });
      },
    });
    await removeArchiveJobFiles(archiveJobs);
  }

  @Post('delete-account')
  @HttpCode(204)
  async remove(
    @Headers('cookie') cookie: string,
    @Body() body: DangerActionInput,
    @Res({ passthrough: true }) response: Response,
  ) {
    const initial = await this.access.require(cookie);
    assertPhrase(body.phrase, initial.user.email ?? DELETE_PHRASE);
    const { userId } = await this.access.confirm(cookie, body);
    if (initial.userId !== userId) throw new UnauthorizedException();
    const archiveJobs: ArchiveJobPaths[] = [];
    await writePortfolio({
      db: this.db,
      actorId: userId,
      mutate: async (tx, write) => {
        const admins = await lockActiveAdmins(tx);
        const [current] = await tx.$queryRaw<{ id: string; email: string | null; isAdmin: boolean }[]>`
        SELECT id, email, "isAdmin" FROM "User" WHERE id = ${userId}::uuid FOR UPDATE
      `;
        if (!current) throw new UnauthorizedException();
        if (!matchesPhrase(body.phrase, current.email ?? DELETE_PHRASE))
          throw new BadRequestException('Контрольная фраза не совпадает.');
        if (current.isAdmin && admins.length <= 1) throw new ConflictException(LAST_ADMIN_MESSAGE);
        const jobs = await lockUserArchiveJobs(tx, userId);
        await disposeOwnedPortfolios(tx, userId, body.transfers);
        // Удаляем идентификаторы пользователя из чужих портфелей, сохраняя их финансовые данные.
        await tx.$executeRaw`
        UPDATE "Portfolio" SET "lastMove" = NULL WHERE "lastMove"->>'userId' = ${userId}
      `;
        await tx.$executeRaw`
        UPDATE "Portfolio"
        SET "calendarDismissed" = array_remove("calendarDismissed", ${userId}),
            "calendarSeen" = array_remove("calendarSeen", ${userId})
        WHERE ${userId} = ANY("calendarDismissed") OR ${userId} = ANY("calendarSeen")
      `;
        await tx.$executeRaw`
        UPDATE "Account"
        SET "credit" = jsonb_set("credit", '{authorId}', 'null'::jsonb)
        WHERE "credit" IS NOT NULL AND "credit"->>'authorId' = ${userId}
      `;
        await tx.$executeRaw`
        UPDATE "Account"
        SET "statements" = COALESCE((
          SELECT jsonb_agg(CASE WHEN entry->>'userId' = ${userId} THEN entry - 'userId' ELSE entry END)
          FROM jsonb_array_elements("statements") AS entry
        ), '[]'::jsonb)
        WHERE jsonb_typeof("statements") = 'array' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements("statements") AS entry WHERE entry->>'userId' = ${userId}
        )
      `;
        await tx.telegramDelivery.deleteMany({ where: { userId } });
        await tx.telegramLinkToken.deleteMany({ where: { userId } });
        await tx.telegramLoginRequest.deleteMany({ where: { userId } });
        await tx.syncCommand.deleteMany({ where: { userId } });
        archiveJobs.push(...jobs);
        await clearPayerEverywhere(tx, userId);
        // После удаления аккаунта триггеры журнала не должны ссылаться на удалённого автора.
        await tx.$queryRaw`SELECT set_config('mintyflow.actor', '', true)`;
        await tx.user.delete({ where: { id: userId } });
        write.declareAudit({
          category: 'profile',
          action: 'account.delete',
          targetUserId: userId,
          metadata: { transfers: body.transfers.length },
          // Устройства удаляются вместе с аккаунтом, поэтому событие остаётся без устройства.
          deviceId: null,
        });
      },
    });
    await removeArchiveJobFiles(archiveJobs);
    response.clearCookie(cookieName, cookieOptions);
    response.clearCookie(clientCookie, cookieOptions);
    response.clearCookie(deviceCookie, cookieOptions);
  }
}
