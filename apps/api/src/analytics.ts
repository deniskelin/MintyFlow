import { BadRequestException, Controller, Get, Headers, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { allocate, comparePlan, financialStats, ledger, progress, project, totals } from '@mintyflow/core';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { dateOnly, typeQuery, operationQuery } from './accounts.js';
import { reference } from './operations.js';
import { accessible } from './portfolio-access.js';
import { ensureCredits } from './credit.js';
import { ensureSeries } from './series.js';

const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class AnalyticsController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Get('analytics')
  async report(
    @Headers('cookie') cookie: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('today') today: string,
    @Query('portfolio') portfolio?: string,
  ) {
    const { user } = await this.access.require(cookie);
    dateOnly(from);
    dateOnly(to);
    dateOnly(today);
    const months = monthIndex(to) - monthIndex(from) + 1;
    if (to < from || months > 36 || to > '9998-12-31' || today > '9996-12-31') throw new BadRequestException();
    const id = reference({ portfolio }, 'portfolio');
    await ensureSeries(this.db, user.id);
    await ensureCredits(this.db, user.id);
    const scope = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: {
            ...accessible(user.id),
            archived: false,
            id: id ?? (user.selection.length ? { in: user.selection } : undefined),
          },
          select: { types: typeQuery, operations: operationQuery },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (id && !scope.length) throw new NotFoundException();
    const accounts = scope.flatMap((p) =>
      p.types.flatMap((type) => type.accounts.map((a) => ({ ...a, base: type.base, typeRules: type.rules }))),
    );
    const operations = scope.flatMap((p) => p.operations);
    const byId = new Map(operations.map((o) => [o.id, o]));
    const inPeriod = (date: string) => date >= from && date <= to;
    const facts = operations.flatMap((o) =>
      o.payments
        .filter((p) => inPeriod(p.date))
        .map((p) => ({ amount: p.amount, date: p.date, kind: o.kind, transfer: o.transfer })),
    );
    const actual = operations.map((o) => ({ ...o, closed: true }));
    const final = ledger(accounts, actual, to, today).accounts.filter(
      (a) => a.opening <= to && (!a.archivedOn || a.archivedOn > to),
    );
    const stats = financialStats(facts, from, to, totals(final, to).savings);
    const assets = final.map(({ id, name, base, balance, limit }) => ({ id, name, base, balance, limit }));
    const start = from.slice(0, 7) + '-01';
    const trend = (metric: string) =>
      project(accounts, metric === 'free' ? operations : actual, start, months, today, metric)
        .filter((d) => inPeriod(d.date))
        .map((d) => ({ date: d.date, close: d.close }));
    const free = trend('free'),
      net = trend('net'),
      debt = trend('debt'),
      savings = trend('savings');
    const timeline = free.map(({ date, close }, i) => ({
      date,
      free: close,
      net: net[i].close,
      debt: debt[i].close,
      savings: savings[i].close,
    }));
    const outgoing = new Set(operations.filter((o) => o.kind === 'TRANSFER_OUT').map((o) => o.group));
    const lines = [];
    for (const o of operations) {
      if (o.group && o.kind === 'TRANSFER_IN' && outgoing.has(o.group)) continue;
      const initial = o.initialPlan as { amount: string; date: string } | null;
      const source = o.sourceId ? (byId.get(o.sourceId) ?? o) : o;
      const remaining = progress(o).outstanding;
      const payments = o.payments
        .filter((p) => inPeriod(p.date))
        .map(({ date, accountId, amount }) => ({ date, accountId, amount }));
      if (!payments.length && !(initial && inPeriod(initial.date)) && !(remaining && inPeriod(o.due))) continue;
      const fact = payments.reduce((sum, p) => sum + p.amount, 0n);
      const plan = initial && inPeriod(initial.date) ? BigInt(initial.amount) : 0n;
      const current = inPeriod(o.due) ? remaining : 0n;
      const split = allocate(
        fact,
        source.splits.map((s) => s.amount),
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
        overdue: remaining > 0n && o.due < today,
      });
    }
    return JSON.parse(
      JSON.stringify({ stats, assets, timeline, lines }, (_, v) => (typeof v === 'bigint' ? String(v) : v)),
    );
  }
}
