import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { CreditSaveInput, CreditSpendInput, CreditStatementInput } from '@mintyflow/contracts';
import { AuthGuard } from '../access.js';
import { PortfolioPreview, Portfolio, PortfolioWrite, type WritePortfolioRequest } from '../portfolio-request.js';
import { PortfolioRollback } from '../portfolio-write.js';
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
    const result = await CreditReport.reconcile(ctx.tx, ctx.portfolioId, id, body, ctx.userId);
    ctx.declareAudit({ category: 'credit', action: 'credit.reconcile', entityId: id });
    return result;
  }

  @Post(':id/spend')
  @PortfolioWrite()
  async spend(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreditSpendInput,
  ) {
    const result = await spendCredit(ctx.tx, ctx.portfolioId, id, body, ctx.userId);
    if (body.confirm === true) {
      const operationId = 'id' in result && typeof result.id === 'string' ? result.id : undefined;
      ctx.declareAudit({
        category: 'credit',
        action: 'credit.spend',
        entityId: id,
        ...(operationId ? { metadata: { operationId } } : {}),
      });
    } else {
      ctx.declareNoAudit();
    }
    return result;
  }

  @Post(':id/preview')
  @PortfolioPreview()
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
    const result = await CreditReport.save(ctx.tx, ctx.portfolioId, id, body, ctx.userId);
    ctx.declareAudit({ category: 'credit', action: 'credit.save', entityId: id });
    return result;
  }
}
