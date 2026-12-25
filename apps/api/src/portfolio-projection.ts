import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from './access.js';
import { dateOnly } from './accounts.js';
import { toDateOnly } from '@mintyflow/core';
import { CreditReport } from './credit/index.js';
import { Database } from './database.js';
import { loadLoanRules, portfolioSelection, presentPortfolio } from './portfolios.js';
import { balanceAt } from './operations.js';
import { ReadsPlan } from './plan-read.js';
import { Portfolio, PortfolioRead, type ReadPortfolioRequest } from './portfolio-request.js';
import type { Prisma } from './generated/prisma/client.js';

// Проекция одного портфеля: срез рабочего пространства для экрана, которому не нужны остальные портфели.
export const PortfolioProjection = {
  async portfolio(tx: Prisma.TransactionClient, portfolioId: string, userId: string, date: string, today: string) {
    const row = await tx.portfolio.findUnique({ where: { id: portfolioId }, select: portfolioSelection() });
    if (!row) throw new NotFoundException();
    const rules = await loadLoanRules(tx, [portfolioId]);
    const reports = await CreditReport.reports(tx, userId, portfolioId);
    return {
      ...rules(portfolioId),
      ...presentPortfolio(row, userId, toDateOnly(date), toDateOnly(today)),
      credits: reports.filter((report) => row.types.some((type) => type.accounts.some((a) => a.id === report.id))),
    };
  },
  async accountBalance(tx: Prisma.TransactionClient, portfolioId: string, accountId: string, date: string) {
    const account = await tx.account.findFirst({
      where: { id: accountId, archivedOn: null, type: { portfolioId } },
    });
    if (!account) throw new NotFoundException();
    const balance = await balanceAt(tx, account, date);
    return { accountId: account.id, date, balance: String(balance) };
  },
};

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class PortfolioProjectionController {
  constructor(private readonly db: Database) {}

  @Get(':id/projection')
  @ReadsPlan()
  @PortfolioRead()
  async get(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Query('date') date?: string,
    @Query('today') rawToday?: string,
  ) {
    const today = rawToday === undefined ? new Date().toISOString().slice(0, 10) : dateOnly(rawToday);
    const day = date === undefined ? today : dateOnly(date);
    return this.db.$transaction(
      (tx) => PortfolioProjection.portfolio(tx, ctx.portfolioId, ctx.userId, day, today),
      {
        isolationLevel: 'RepeatableRead',
        timeout: 20000,
      },
    );
  }

  @Get(':id/accounts/:accountId/balance')
  @ReadsPlan()
  @PortfolioRead()
  async balance(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Query('date') date: string,
  ) {
    const day = dateOnly(date);
    return this.db.$transaction((tx) => PortfolioProjection.accountBalance(tx, ctx.portfolioId, accountId, day), {
      isolationLevel: 'RepeatableRead',
      timeout: 20000,
    });
  }
}
