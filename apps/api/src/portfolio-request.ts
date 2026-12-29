import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma, User } from './generated/prisma/client.js';
import type { PortfolioAuditDeclaration } from './portfolio-audit.js';

type Tx = Prisma.TransactionClient;
const PORTFOLIO_REQUEST = 'mintyflow:portfolio-request';

export type PortfolioRole = 'OWNER' | 'MANAGER' | 'VIEWER';

type PortfolioContextBase = {
  user: User;
  userId: string;
  portfolioId: string;
  role: PortfolioRole;
};

export type ReadPortfolioRequest = PortfolioContextBase & { tx: null; archived: boolean };

export type WritePortfolioRequest = PortfolioContextBase &
  PortfolioAuditDeclaration & {
    tx: Tx;
    requireWrite(): Promise<void>;
    setFinalize(finalize: (tx: Tx, result: unknown) => unknown): void;
  };

export type TransactionRequest = PortfolioAuditDeclaration & {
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
export type PortfolioRequestMode = 'read' | 'transaction' | 'preview' | PortfolioWriteMode;

// Шов запроса портфеля: обработчик получает сессию, портфель, роль и (для записи) транзакцию.
export const PortfolioRead = () => SetMetadata(PORTFOLIO_REQUEST, 'read');
export const PortfolioWrite = (mode: PortfolioWriteMode = 'writable') => SetMetadata(PORTFOLIO_REQUEST, mode);
export const PortfolioTransaction = () => SetMetadata(PORTFOLIO_REQUEST, 'transaction');
export const PortfolioPreview = () => SetMetadata(PORTFOLIO_REQUEST, 'preview');

export const Portfolio = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<PortfolioHttpRequest>();
  if (!request.portfolioRequest) throw new Error('Шов PortfolioRequest не активирован для маршрута.');
  return request.portfolioRequest;
});

export { PORTFOLIO_REQUEST };
export type { PortfolioHttpRequest };
