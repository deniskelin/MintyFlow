import { BadRequestException, Controller, Get, Headers, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { analyticsReport } from '@mintyflow/core';
import type { AnalyticsReport } from '@mintyflow/contracts';
import { coreEnvelopes } from './envelopes.js';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { dateOnly, typeQuery, operationQuery } from './accounts.js';
import { reference } from './operations.js';
import { accessible } from './portfolio-access.js';
import { ReadsPlan } from './plan-read.js';

const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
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
    @Query('portfolio') portfolio?: string,
  ) {
    const { user } = await this.access.require(cookie);
    const fromDate = dateOnly(from),
      toDate = dateOnly(to),
      todayDate = dateOnly(today);
    const months = monthIndex(toDate) - monthIndex(fromDate) + 1;
    if (toDate < fromDate || months > 36 || toDate > '9998-12-31' || todayDate > '9996-12-31')
      throw new BadRequestException();
    const id = reference({ portfolio }, 'portfolio');
    const scope = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: {
            ...accessible(user.id),
            archived: false,
            ...(id ? { id } : user.selection.length ? { id: { in: user.selection } } : {}),
          },
          select: {
            types: typeQuery,
            operations: operationQuery,
            envelopes: { select: { id: true, categoryId: true, month: true, amount: true } },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (id && !scope.length) throw new NotFoundException();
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
