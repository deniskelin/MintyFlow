import { BadRequestException, Controller, Get, Headers, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { analyticsReport, validateAnalytics } from '@mintyflow/core';
import type { AnalyticsReport } from '@mintyflow/contracts';
import { coreEnvelopes } from './envelopes.js';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { typeQuery, operationQuery } from './accounts.js';
import { accessible } from './portfolio-access.js';
import { requestedPortfolios } from './portfolio-query.js';
import { ReadsPlan } from './plan-read.js';

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class AnalyticsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Get('analytics')
  @ReadsPlan()
  async report(
    @Headers('cookie') cookie: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('today') today: string,
    @Query('portfolio') portfolio?: string | string[],
  ) {
    const { user } = await this.access.require(cookie);
    const period = validateAnalytics({ from, to, today });
    if (!period.ok) throw new BadRequestException();
    const { from: fromDate, to: toDate, today: todayDate } = period.value;
    const requested = requestedPortfolios(portfolio);
    const scope = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: {
            ...accessible(user.id),
            archived: false,
            ...(requested.single
              ? { id: requested.single }
              : requested.ids.length
                ? { id: { in: [...requested.ids] } }
                : {}),
          },
          select: {
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (requested.single && !scope.length) throw new NotFoundException();
    const report = analyticsReport(
      scope,
      fromDate,
      toDate,
      todayDate,
      coreEnvelopes(scope.flatMap((p) => p.envelopes)),
    ) as AnalyticsReport;
    return report;
  }
}
