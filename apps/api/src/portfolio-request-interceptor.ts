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
import { audit, clientOf } from './audit.js';
import { Database } from './database.js';
import { accessible, lock, permission, recordActor, touchedPortfolios } from './portfolio-access.js';
import { portfolioAudit } from './portfolio-audit.js';
import { actualizePlan } from './plan.js';
import {
  PORTFOLIO_REQUEST,
  PortfolioRollback,
  type LifecyclePortfolioRequest,
  type PortfolioHttpRequest,
  type PortfolioRequestMode,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import {
  beginSyncCommand,
  cachedSyncCommand,
  commandContext,
  completeSyncCommand,
  type SyncCommandContext,
} from './sync-command.js';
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
        this.runTransaction(
          request,
          next,
          (tx) => {
            request.portfolioRequest = { user: session.user, userId, tx };
          },
          command,
          userId,
        ),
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

    const command = this.commandFor(request, userId);
    return from(
      this.runTransaction(
        request,
        next,
        async (tx) => {
          if (mode === 'lifecycle') {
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
              async requireWrite() {
                await recordActor(tx, userId);
              },
              portfolio: {
                ownerId: portfolio.ownerId,
                name: portfolio.name,
                archived: portfolio.archived,
                purgeAt: portfolio.purgeAt,
              },
            };
            request.portfolioRequest = lifecycle;
            return;
          }
          // permission() блокирует строку портфеля и проверяет архив/удаление.
          const role = await permission(tx, portfolioId, userId);
          if (mode === 'writable' && role === 'VIEWER') throw new ForbiddenException();
          if (mode === 'owner' && role !== 'OWNER') throw new ForbiddenException();
          if (mode !== 'any') await recordActor(tx, userId);
          const portfolioRequest: WritePortfolioRequest = {
            user: session.user,
            userId,
            portfolioId,
            role,
            tx,
            async requireWrite() {
              if (role === 'VIEWER') throw new ForbiddenException();
              await recordActor(tx, userId);
            },
          };
          request.portfolioRequest = portfolioRequest;
        },
        command,
        userId,
      ),
    );
  }

  private commandFor(request: PortfolioHttpRequest, userId: string): SyncCommandContext | undefined {
    const rawKey = request.headers['idempotency-key'];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    const endpoint = (request.path ?? '').replace(/^\/api/, '');
    return commandContext(userId, key, endpoint, request.body);
  }

  private async runTransaction(
    request: PortfolioHttpRequest,
    next: CallHandler,
    prepare: (tx: Prisma.TransactionClient) => Promise<void> | void,
    command: SyncCommandContext | undefined,
    userId: string,
  ) {
    let rollback: { result: unknown } | undefined;
    try {
      return await this.db.$transaction(
        async (tx) => {
          if (command) {
            const existing = await beginSyncCommand(tx, command);
            if (existing.cached) return existing.value;
          }
          await prepare(tx);
          try {
            const result = await lastValueFrom(next.handle() as Observable<unknown>);
            const portfolioIds = touchedPortfolios(tx);
            for (const id of portfolioIds) await actualizePlan(tx, id);
            const hint =
              request.portfolioRequest && 'audit' in request.portfolioRequest
                ? request.portfolioRequest.audit
                : undefined;
            const event = portfolioAudit(request, result, hint);
            if (event) {
              await audit(tx, {
                actorId: userId,
                category: event.category,
                action: event.action,
                portfolioIds,
                entityId: event.entityId ?? null,
                ...(event.metadata === undefined ? {} : { metadata: event.metadata }),
              });
            }
            if (command) await completeSyncCommand(tx, command, result);
            return result;
          } catch (error) {
            if (error instanceof PortfolioRollback) rollback = { result: error.result };
            throw error;
          } finally {
            delete request.portfolioRequest;
          }
        },
        { timeout: 20000 },
      );
    } catch (error) {
      if (rollback) return rollback.result;
      if (command) {
        const prior = await cachedSyncCommand(this.db, command);
        if (prior.found) return prior.value;
      }
      throw error;
    }
  }
}
