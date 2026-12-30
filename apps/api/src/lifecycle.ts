import { removeInvitations } from './membership-notifications.js';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Access, AuthGuard } from './access.js';
import type { ArchiveLifecycleInput, SelectionInput } from '@mintyflow/contracts';
import { accessible, lock } from './portfolio-access.js';
import { Database } from './database.js';
import { writePortfolio } from './portfolio-write.js';
import { notifyPortfolioDeletion } from './portfolio-notifications.js';
import { Portfolio, PortfolioWrite, type LifecyclePortfolioRequest } from './portfolio-request.js';

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class LifecycleController implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  onModuleInit() {
    const clean = () =>
      writePortfolio({
        db: this.db,
        actorId: '',
        mutate: async (tx, write) => {
          const now = new Date();
          await removeInvitations(tx, { expiresAt: { lte: now } });
          const expired = await tx.portfolio.findMany({
            where: { purgeAt: { lte: now } },
            select: { id: true },
            orderBy: { id: 'asc' },
          });
          const removed: string[] = [];
          for (const item of expired) {
            const locked = await lock(tx, item.id);
            if (!locked?.purgeAt || locked.purgeAt.getTime() > now.getTime()) continue;
            await notifyPortfolioDeletion(tx, {
              portfolioId: item.id,
              portfolioName: locked.name,
              actorId: locked.ownerId,
              at: now,
            });
            removed.push(item.id);
          }
          await tx.operation.deleteMany({ where: { purgeAt: { lte: now } } });
          if (removed.length) await tx.portfolio.deleteMany({ where: { id: { in: removed } } });
          write.declareNoAudit();
        },
      }).catch(() => Logger.error('Не удалось очистить корзину портфелей.'));
    this.timer = setInterval(() => {
      void clean();
    }, 60000);
    this.timer.unref();
    return clean().then(() => undefined);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  @Post('selection')
  @HttpCode(204)
  async select(@Headers('cookie') cookie: string, @Body() body: SelectionInput) {
    const { userId } = await this.access.require(cookie);
    const ids = body.ids;
    if (
      !Array.isArray(ids) ||
      ids.some((id) => typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) ||
      new Set(ids).size !== ids.length
    )
      throw new BadRequestException();
    if (
      ids.length !==
      (await this.db.portfolio.count({ where: { ...accessible(userId), archived: false, id: { in: ids } } }))
    )
      throw new ForbiddenException();
    await this.db.user.update({ where: { id: userId }, data: { selection: ids } });
  }

  @Post(':id/lifecycle')
  @HttpCode(204)
  @PortfolioWrite('lifecycle')
  async change(
    @Portfolio() ctx: LifecyclePortfolioRequest,
    @Headers('cookie') cookie: string,
    @Body() body: ArchiveLifecycleInput,
  ) {
    const { tx, portfolioId: id, portfolio: item } = ctx;
    const action = body.action;
    if (action === 'PURGE' && body.confirm !== true) throw new BadRequestException();
    if (action === 'PURGE') await this.access.confirm(cookie, body);
    ctx.declareAudit({
      category: 'portfolio',
      action:
        'portfolio.' +
        (['RESTORE', 'ARCHIVE', 'TRASH', 'PURGE'].includes(action) ? action.toLowerCase() : 'lifecycle'),
      entityId: id,
      metadata: { action, ...(action === 'ARCHIVE' && item.archived && { alreadyArchived: true }) },
    });
    const now = Date.now();
    if (action === 'RESTORE' && (item.archived || item.purgeAt)) {
      await tx.portfolio.update({ where: { id }, data: { archived: false, purgeAt: null } });
      if (item.purgeAt) {
        const own = await tx.operation.findMany({
          where: { portfolioId: id, group: { not: null } },
          select: { group: true },
        });
        const peers = await tx.operation.findMany({
          where: {
            group: { in: own.map((r) => r.group!) },
            portfolioId: { not: id },
            portfolio: { purgeAt: null },
          },
          select: { group: true, portfolioId: true },
        });
        for (const peer of [...new Set(peers.map((p) => p.portfolioId))].sort()) await lock(tx, peer);
        await tx.operation.updateMany({
          where: { group: { in: peers.map((r) => r.group!) } },
          data: { detached: false },
        });
      }
      return;
    }
    if (action === 'ARCHIVE' && !item.purgeAt) {
      await removeInvitations(tx, { portfolioId: id });
      await tx.portfolio.update({ where: { id }, data: { archived: true } });
      return;
    }
    if ((body.name ?? '') !== item.name) throw new BadRequestException();
    if (action === 'TRASH' && !item.purgeAt) {
      const own = await tx.operation.findMany({
        where: { portfolioId: id, group: { not: null } },
        select: { group: true },
      });
      const peers = await tx.operation.findMany({
        where: { group: { in: own.map((r) => r.group!) }, portfolioId: { not: id } },
        select: { group: true, portfolioId: true },
      });
      for (const peer of [...new Set(peers.map((p) => p.portfolioId))].sort()) await lock(tx, peer);
      const group = { in: peers.map((r) => r.group!) };
      await tx.operation.updateMany({ where: { group, closed: false }, data: { cancelled: true } });
      await tx.operation.updateMany({ where: { group, payments: { some: {} } }, data: { detached: true } });
      await removeInvitations(tx, { portfolioId: id });
      await tx.notification.deleteMany({ where: { portfolioId: id } });
      await tx.telegramDelivery.deleteMany({ where: { portfolioId: id, status: { in: ['PENDING', 'RESERVED'] } } });
      await tx.portfolio.update({ where: { id }, data: { purgeAt: new Date(now + 30 * 86400000) } });
      return;
    }
    if (action === 'PURGE' && item.purgeAt) {
      await notifyPortfolioDeletion(tx, {
        portfolioId: id,
        portfolioName: item.name,
        actorId: ctx.userId,
      });
      await tx.portfolio.delete({ where: { id } });
      return;
    }
    throw new BadRequestException();
  }
}
