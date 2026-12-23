import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { CreditSaveInput, CreditSpendInput, CreditStatementInput } from '@mintyflow/contracts';
import { AuthGuard } from '../access.js';
import { PortfolioRollback, Portfolio, PortfolioWrite, type WritePortfolioRequest } from '../portfolio-request.js';
import { CreditReport } from './report.js';
import { spendCredit } from './spend.js';

@Controller('api/portfolios/:portfolioId/credit')
@UseGuards(AuthGuard)
export class CreditController {
  @Post(':id/statement')
  @PortfolioWrite()
  async reconcile(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreditStatementInput,
  ) {
    return CreditReport.reconcile(ctx.tx, ctx.portfolioId, id, body, ctx.userId);
  }

  @Post(':id/spend')
  @PortfolioWrite()
  async spend(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreditSpendInput,
  ) {
    return spendCredit(ctx.tx, ctx.portfolioId, id, body, ctx.userId);
  }

  @Post(':id/preview')
  @PortfolioWrite()
  async preview(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreditSaveInput,
  ) {
    throw new PortfolioRollback(await CreditReport.preview(ctx.tx, ctx.portfolioId, id, body, ctx.userId));
  }

  @Post(':id')
  @PortfolioWrite()
  async save(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreditSaveInput,
  ) {
    return CreditReport.save(ctx.tx, ctx.portfolioId, id, body, ctx.userId);
  }
}
