import { BadRequestException, Controller, Get, Headers, NotFoundException, Query, UseGuards } from '@nestjs/common';
import {
  allocate,
  comparePlan,
  financialStats,
  ledger,
  project,
  totals,
  kopeks,
  toDateOnly,
  ZERO,
} from '@mintyflow/core';
import type { AnalyticsReport } from '@mintyflow/contracts';
import { coreAccount, coreOperation, progressOf } from './core-adapters.js';
import { coreEnvelopes } from './envelopes.js';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { dateOnly, typeQuery, operationQuery } from './accounts.js';
import { reference } from './operations.js';
import { accessible } from './portfolio-access.js';
import { ReadsPlan } from './plan-read.js';
import { PortfolioStorage } from './storage/portfolio.js';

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
    const envelopes = coreEnvelopes(scope.flatMap((p) => p.envelopes));
    const accounts = scope.flatMap((p) =>
      p.types.flatMap((type) => type.accounts.map((a) => coreAccount(a, type.base, type.rules))),
    );
    const operations = scope.flatMap((p) => p.operations);
    const coreOperations = operations.map(coreOperation);
    const byId = new Map(operations.map((o) => [o.id, o]));
    const inPeriod = (date: string) => date >= fromDate && date <= toDate;
    const facts = operations.flatMap((o) =>
      o.payments
        .filter((p) => inPeriod(p.date))
        .map((p) => ({ amount: kopeks(p.amount), date: toDateOnly(p.date), kind: o.kind, transfer: o.transfer })),
    );
    const actual = operations.map((o) => ({ ...o, closed: true }));
    const actualCore = actual.map(coreOperation);
    const final = ledger(accounts, actualCore, toDate, todayDate).accounts.filter(
      (a) => a.opening <= toDate && (!a.archivedOn || a.archivedOn > toDate),
    );
    const stats = financialStats(facts, fromDate, toDate, totals(final, toDate).savings);
    const assets = final.map(({ id, name, base, balance, limit }) => ({ id, name, base, balance, limit }));
    const start = toDateOnly(from.slice(0, 7) + '-01');
    const trend = (metric: string) =>
      project(
        accounts,
        metric === 'free' ? coreOperations : actualCore,
        start,
        months,
        todayDate,
        metric,
        envelopes,
      )
        .filter((d) => inPeriod(d.date))
        .map((d) => ({ date: d.date, close: d.close }));
    const free = trend('free'),
      net = trend('net'),
      debt = trend('debt'),
      savings = trend('savings');
    const timeline = free.map(({ date, close }, i) => ({
      date,
      free: close,
      net: net[i]!.close,
      debt: debt[i]!.close,
      savings: savings[i]!.close,
    }));
    const outgoing = new Set(operations.filter((o) => o.kind === 'TRANSFER_OUT').map((o) => o.group));
    const lines = [];
    for (const o of operations) {
      if (o.group && o.kind === 'TRANSFER_IN' && outgoing.has(o.group)) continue;
      const initial = PortfolioStorage.decodeInitialPlan(o.initialPlan);
      const source = o.sourceId ? (byId.get(o.sourceId) ?? o) : o;
      const remaining = progressOf(o).outstanding;
      const payments = o.payments
        .filter((p) => inPeriod(p.date))
        .map(({ date, accountId, amount }) => ({ date, accountId, amount }));
      if (!payments.length && !(initial && inPeriod(initial.date)) && !(remaining && inPeriod(o.due))) continue;
      const fact = kopeks(payments.reduce((sum, p) => sum + p.amount, 0n));
      const plan = initial && inPeriod(initial.date) ? kopeks(BigInt(initial.amount)) : ZERO;
      const current = inPeriod(o.due) ? remaining : ZERO;
      const split = allocate(
        fact,
        source.splits.map((s) => kopeks(s.amount)),
      );
      const categories = source.splits.length
        ? source.splits.map((s, i) => ({ categoryId: s.categoryId, amount: split[i] }))
        : [{ categoryId: source.categoryId, amount: fact }];
      const comparison = comparePlan(
        plan,
        fact,
        o.kind === 'INCOME' || o.kind === 'REFUND' || o.kind === 'ADJUST_UP',
      );
      lines.push({
        id: o.id,
        name: o.name,
        kind: o.kind,
        transfer: o.transfer,
        accountId: o.accountId,
        initial,
        due: o.due,
        remaining: current,
        plan,
        fact,
        payments,
        ...comparison,
        categories,
        tags: source.tags,
        cancelled: o.cancelled,
        overdue: remaining > ZERO && o.due < todayDate,
      });
    }
    const report = JSON.parse(
      JSON.stringify({ stats, assets, timeline, lines }, (_, v: unknown) =>
        typeof v === 'bigint' ? String(v) : v,
      ),
    ) as AnalyticsReport;
    return report;
  }
}
