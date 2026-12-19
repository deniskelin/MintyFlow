import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Access, AuthGuard, field } from './access.js';
import { accessible, lock, recordActor } from './portfolio-access.js';
import { Database } from './database.js';
import { writePortfolios } from './plan.js';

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
      this.db
        .$transaction([
          this.db.operation.deleteMany({ where: { purgeAt: { lte: new Date() } } }),
          this.db.portfolio.deleteMany({ where: { purgeAt: { lte: new Date() } } }),
        ])
        .catch(() => Logger.error('Не удалось очистить корзину портфелей.'));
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
  async select(@Headers('cookie') cookie: string, @Body() body: unknown) {
    const { userId } = await this.access.require(cookie);
    const ids = body && typeof body === 'object' && 'ids' in body ? body.ids : null;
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
  async change(@Headers('cookie') cookie: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const action = field(body, 'action');
    if (action === 'PURGE' && !(body && typeof body === 'object' && 'confirm' in body && body.confirm === true))
      throw new BadRequestException();
    const { userId } =
      action === 'PURGE' ? await this.access.confirm(cookie, body) : await this.access.require(cookie);
    await writePortfolios(
      this.db,
      async (tx) => {
        const item = await lock(tx, id);
        const now = Date.now();
        if (!item || (item.purgeAt && item.purgeAt.getTime() <= now)) throw new NotFoundException();
        if (item.ownerId !== userId) throw new ForbiddenException();
        await recordActor(tx, userId);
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
          await tx.invitation.deleteMany({ where: { portfolioId: id } });
          await tx.portfolio.update({ where: { id }, data: { archived: true } });
          return;
        }
        if (field(body, 'name') !== item.name) throw new BadRequestException();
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
          await tx.invitation.deleteMany({ where: { portfolioId: id } });
          await tx.portfolio.update({ where: { id }, data: { purgeAt: new Date(now + 30 * 86400000) } });
          return;
        }
        if (action === 'PURGE' && item.purgeAt) {
          await tx.portfolio.delete({ where: { id } });
          return;
        }
        throw new BadRequestException();
      },
      {
        actorId: userId,
        category: 'portfolio',
        action:
          'portfolio.' +
          (['RESTORE', 'ARCHIVE', 'TRASH', 'PURGE'].includes(action) ? action.toLowerCase() : 'lifecycle'),
        entityId: id,
        metadata: { action },
      },
    );
  }
}
