import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  type NestInterceptor,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { idSchema } from '@mintyflow/contracts';
import { Access, rememberSession, rememberedSession } from './access.js';
import { clientOf } from './audit.js';
import { Database } from './database.js';
import { accessible, lock, permission, recordActor } from './portfolio-access.js';
import {
  PORTFOLIO_REQUEST,
  type PortfolioHttpRequest,
  type PortfolioRequestContext,
  type PortfolioRequestMode,
  type LifecyclePortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import { writePortfolio, type PortfolioWriteScope } from './portfolio-write.js';
import { commandContext, type SyncCommandContext } from './sync-command.js';
import type { Prisma } from './generated/prisma/client.js';

@Injectable()
export class PortfolioRequestInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: Access,
    private readonly db: Database,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const mode = this.reflector.getAllAndOverride<PortfolioRequestMode>(PORTFOLIO_REQUEST, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!mode) return next.handle();
    const request = context.switchToHttp().getRequest<PortfolioHttpRequest>();
    const session =
      rememberedSession(request) ?? (await this.access.require(request.headers.cookie, clientOf(request)));
    rememberSession(request, session);
    const userId = session.userId;

    if (mode === 'transaction') {
      const command = this.commandFor(request, userId);
      return from(
        this.run(request, next, {
          userId,
          ...(command ? { command } : {}),
          prepare: (tx, write) => ({
            user: session.user,
            userId,
            tx,
            declareAudit: write.declareAudit,
            declareNoAudit: write.declareNoAudit,
          }),
        }),
      );
    }

    const rawId = request.params.portfolioId ?? request.params.id;
    const parsedId = idSchema.safeParse(rawId);
    if (!parsedId.success) throw new BadRequestException();
    const portfolioId = parsedId.data;

    if (mode === 'read') {
      const portfolio = await this.db.portfolio.findFirst({
        where: { id: portfolioId, ...accessible(userId) },
        select: {
          ownerId: true,
          archived: true,
          members: { where: { userId }, select: { role: true } },
        },
      });
      if (!portfolio) throw new NotFoundException();
      const role = portfolio.ownerId === userId ? 'OWNER' : portfolio.members[0]?.role;
      if (!role) throw new NotFoundException();
      request.portfolioRequest = {
        user: session.user,
        userId,
        portfolioId,
        role,
        tx: null,
        archived: portfolio.archived,
      };
      return next.handle();
    }

    const preview = mode === 'preview';
    const writeMode = mode;
    const command = preview ? undefined : this.commandFor(request, userId);
    return from(
      this.run(request, next, {
        userId,
        ...(command ? { command } : {}),
        ...(preview ? { preview: true } : {}),
        prepare: async (tx, write) => {
          if (writeMode === 'lifecycle') {
            const portfolio = await lock(tx, portfolioId);
            const now = Date.now();
            if (!portfolio || (portfolio.purgeAt && portfolio.purgeAt.getTime() <= now))
              throw new NotFoundException();
            if (portfolio.ownerId !== userId) throw new ForbiddenException();
            await recordActor(tx, userId);
            const lifecycle: LifecyclePortfolioRequest = {
              user: session.user,
              userId,
              portfolioId,
              role: 'OWNER',
              tx,
              declareAudit: write.declareAudit,
              declareNoAudit: write.declareNoAudit,
              async requireWrite() {
                await recordActor(tx, userId);
              },
              setFinalize: (finalize) => write.setFinalize(finalize),
              portfolio: {
                ownerId: portfolio.ownerId,
                name: portfolio.name,
                archived: portfolio.archived,
                purgeAt: portfolio.purgeAt,
              },
            };
            return lifecycle;
          }
          // permission() блокирует строку портфеля и проверяет архив/удаление.
          const role = await permission(tx, portfolioId, userId);
          if ((writeMode === 'writable' || writeMode === 'preview') && role === 'VIEWER')
            throw new ForbiddenException();
          if (writeMode === 'owner' && role !== 'OWNER') throw new ForbiddenException();
          if (writeMode !== 'any' || preview) await recordActor(tx, userId);
          const portfolioRequest: WritePortfolioRequest = {
            user: session.user,
            userId,
            portfolioId,
            role,
            tx,
            declareAudit: write.declareAudit,
            declareNoAudit: write.declareNoAudit,
            async requireWrite() {
              if (role === 'VIEWER') throw new ForbiddenException();
              await recordActor(tx, userId);
            },
            setFinalize: (finalize) => write.setFinalize(finalize),
          };
          return portfolioRequest;
        },
      }),
    );
  }

  private commandFor(request: PortfolioHttpRequest, userId: string): SyncCommandContext | undefined {
    const rawKey = request.headers['idempotency-key'];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    const endpoint = (request.path ?? '').replace(/^\/api/, '');
    return commandContext(userId, key, endpoint, request.body);
  }

  private run(
    request: PortfolioHttpRequest,
    next: CallHandler,
    params: {
      userId: string;
      command?: SyncCommandContext;
      preview?: boolean;
      prepare: (
        tx: Prisma.TransactionClient,
        write: PortfolioWriteScope,
      ) => PortfolioRequestContext | Promise<PortfolioRequestContext>;
    },
  ) {
    return writePortfolio({
      db: this.db,
      actorId: params.userId,
      ...(params.command ? { command: params.command } : {}),
      ...(params.preview ? { preview: true } : {}),
      mutate: async (tx, write) => {
        request.portfolioRequest = await params.prepare(tx, write);
        try {
          return await lastValueFrom(next.handle() as Observable<unknown>);
        } finally {
          delete request.portfolioRequest;
        }
      },
    });
  }
}
