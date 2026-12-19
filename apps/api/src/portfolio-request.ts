import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma, User } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
const PORTFOLIO_REQUEST = 'mintyflow:portfolio-request';

export type PortfolioRole = 'OWNER' | 'MANAGER' | 'VIEWER';

export type PortfolioAuditHint = {
  action?: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
};

type PortfolioContextBase = {
  user: User;
  userId: string;
  portfolioId: string;
  role: PortfolioRole;
};

export type ReadPortfolioRequest = PortfolioContextBase & { tx: null; archived: boolean };

export type WritePortfolioRequest = PortfolioContextBase & {
  tx: Tx;
  requireWrite(): Promise<void>;
  audit?: PortfolioAuditHint;
};

export type TransactionRequest = {
  user: User;
  userId: string;
  tx: Tx;
};

export type LifecyclePortfolio = {
  ownerId: string;
  name: string;
  archived: boolean;
  purgeAt: Date | null;
};

export type LifecyclePortfolioRequest = WritePortfolioRequest & { portfolio: LifecyclePortfolio };

export type PortfolioRequestContext =
  ReadPortfolioRequest | WritePortfolioRequest | TransactionRequest | LifecyclePortfolioRequest;

type PortfolioHttpRequest = Request & { portfolioRequest?: PortfolioRequestContext };

export type PortfolioWriteMode = 'writable' | 'owner' | 'any' | 'lifecycle';
export type PortfolioRequestMode = 'read' | 'transaction' | PortfolioWriteMode;

// Откат транзакции с возвратом значения: используется предпросмотром изменений.
export class PortfolioRollback<T = unknown> extends Error {
  constructor(readonly result: T) {
    super('portfolio-rollback');
    this.name = 'PortfolioRollback';
  }
}

// Шов запроса портфеля: обработчик получает сессию, портфель, роль и (для записи) транзакцию.
export const PortfolioRead = () => SetMetadata(PORTFOLIO_REQUEST, 'read');
export const PortfolioWrite = (mode: PortfolioWriteMode = 'writable') => SetMetadata(PORTFOLIO_REQUEST, mode);
export const PortfolioTransaction = () => SetMetadata(PORTFOLIO_REQUEST, 'transaction');

export const Portfolio = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<PortfolioHttpRequest>();
  if (!request.portfolioRequest) throw new Error('Шов PortfolioRequest не активирован для маршрута.');
  return request.portfolioRequest;
});

export { PORTFOLIO_REQUEST };
export type { PortfolioHttpRequest };
