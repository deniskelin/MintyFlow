import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { SeriesChangeInput, SeriesCreateInput, SeriesPreviewInput } from '@mintyflow/contracts';
import { AuthGuard } from '../access.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from '../portfolio-request.js';
import { linkIntro } from '../intro.js';
import { SeriesPlan } from './service.js';

@Controller('api/portfolios/:portfolioId/series')
@UseGuards(AuthGuard)
export class SeriesController {
  @Post(':id/change')
  @PortfolioWrite()
  async change(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SeriesChangeInput,
  ) {
    return SeriesPlan.change(ctx.tx, ctx.portfolioId, id, body);
  }

  @Post('preview')
  @PortfolioWrite()
  async preview(@Portfolio() ctx: WritePortfolioRequest, @Body() body: SeriesPreviewInput) {
    return SeriesPlan.preview(ctx.tx, ctx.portfolioId, body);
  }

  @Post()
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: SeriesCreateInput) {
    const result = await SeriesPlan.create(ctx.tx, ctx.portfolioId, body, ctx.userId);
    if (body.introRevision !== undefined)
      await linkIntro(ctx, body.introRevision, body.kind === 'INCOME' ? 'income' : 'expense', result.id);
    return result;
  }
}
