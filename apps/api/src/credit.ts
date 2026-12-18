import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { today } from './schedule.js';
import { randomUUID } from 'node:crypto';
import { planDraws, validateDraws, type DrawsReport } from './draws.js';
import { deferredWrites, type DeferredWrites } from './writes.js';
import {
  estimatedInterest,
  creditAlerts,
  type Draw,
  type Limits,
  obligations,
  signed,
  type CreditEvent,
  type Terms,
  kopeks,
  toDateOnly,
  sub,
  neg,
  ZERO,
  type DateOnly,
  type Kopeks,
} from '@mintyflow/core';
import { Access, AuthGuard, field } from './access.js';
import { progressOf } from './core-adapters.js';
import { Database } from './database.js';
import { accessible, writable } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { dateOnly } from './accounts.js';
import { balanceAt, amount, reference } from './operations.js';
import type { Account, Prisma } from './generated/prisma/client.js';
type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;
export type Policy = Terms &
  Limits & {
    annual: number;
    interest: string;
    paymentDue: DateOnly | '';
    reminders: number[];
    graceDays: number[];
    alerts: string[];
    draws: Draw[];
    source: string | null;
    planning: 'AUTO' | 'OFFER' | 'ONLY';
    authorId: string;
    targets: Record<string, string>;
  };
function choice<T extends string>(v: unknown, choices: readonly T[]) {
  if (v === undefined) return choices[0]!;
  if (!choices.includes(v as T)) throw new BadRequestException();
  return v as T;
}
function integer(v: unknown, def: number, lo = 0, hi = 10000) {
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new BadRequestException();
  return v;
}
function money(v: unknown) {
  if (v === undefined) return '0';
  if (typeof v !== 'string' || !/^\d{1,18}$/.test(v)) throw new BadRequestException();
  return v;
}
function strings(v: unknown, allowed: string[]) {
  if (
    !Array.isArray(v) ||
    v.length > allowed.length ||
    v.some((x) => typeof x !== 'string' || !allowed.includes(x))
  )
    throw new BadRequestException();
  return v as string[];
}
const allAlerts = ['PAYMENT', 'GRACE', 'SHORT', 'CAP', 'LIMIT', 'BLOCK', 'CHANGE', 'OVERDUE'];
function offsets(value: unknown) {
  if (!Array.isArray(value) || value.length > 60) throw new BadRequestException();
  return value.map((n) => integer(n, 0, 0, 365));
}
function policy(v: Input, authorId: string): Policy {
  const source = reference(v, 'source');
  const planning = choice(v.planning, ['AUTO', 'OFFER', 'ONLY'] as const);
  if (planning === 'AUTO' && !source) throw new BadRequestException();
  const mode = choice(v.mode, ['MANUAL', 'CYCLE', 'FIRST'] as const);
  const list = v.manual ?? [];
  if (!Array.isArray(list) || list.length > 120) throw new BadRequestException();
  const manual = list.map((x) => ({ due: dateOnly(field(x, 'due')), amount: String(amount(x)) }));
  const start = dateOnly(field(v, 'start'));
  if (
    start > '9900-01-01' ||
    manual.some((m) => m.due < start) ||
    new Set(manual.map((m) => m.due)).size !== manual.length
  )
    throw new BadRequestException();
  const targets: Record<string, string> = {};
  for (const [key, val] of Object.entries(v.targets ?? {})) {
    if (!reference({ key }, 'key') || typeof val !== 'string') throw new BadRequestException();
    targets[key] = dateOnly(val);
  }
  const inputs = v.draws ?? [];
  if (!Array.isArray(inputs) || inputs.length > 100) throw new BadRequestException();
  const draws = inputs.map((d: Input): Draw => {
    const group = reference(d, 'group'),
      destination = reference(d, 'destination');
    const kind = choice(d.kind, ['FIXED', 'PERCENT', 'FREE', 'AVAILABLE', 'PAYMENT'] as const);
    const value = money(d.value);
    if (!group || !destination || (kind === 'PERCENT' && BigInt(value) > 10000n)) throw new BadRequestException();
    return {
      group,
      destination,
      kind,
      value,
      offset: integer(d.offset, 7, 0, 730),
      ...(d.date ? { date: dateOnly(field(d, 'date')) } : {}),
      condition: choice(d.condition, ['FULL', 'ANY', 'AMOUNT', 'NONE'] as const),
      threshold: money(d.threshold),
      applyFee: d.applyFee !== false,
    };
  });
  if (BigInt(money(v.high)) && BigInt(money(v.high)) < BigInt(money(v.low))) throw new BadRequestException();
  return {
    annual: integer(v.annual, 0, 0, 100000),
    interest: v.interest == null || v.interest === '' ? '' : money(v.interest),
    paymentDue: v.paymentDue ? dateOnly(field(v, 'paymentDue')) : '',
    reminders: offsets(v.reminders ?? [7, 3, 1]),
    graceDays: offsets(v.graceDays ?? [14, 7, 3, 1]),
    alerts: strings(v.alerts ?? allAlerts, allAlerts),
    draws,
    period: choice(v.period, ['MONTH', 'YEAR', 'CYCLE', 'DAYS', 'MANUAL', 'ONCE'] as const),
    days: integer(v.days, 30, 1, 3660),
    cap: money(v.cap),
    feeRate: integer(v.feeRate, 0),
    low: money(v.low),
    high: money(v.high),
    basis: choice(v.basis, ['EXCESS', 'ALL'] as const),
    applies: strings(v.applies ?? ['WITHDRAW'], ['WITHDRAW', 'TRANSFER']),
    ...(v.reset ? { reset: dateOnly(field(v, 'reset')), used: money(v.used) } : {}),
    authorId,
    source,
    planning,
    mode,
    manual,
    start,
    targets,
    cycle: integer(v.cycle, 30, 1, 366),
    grace: integer(v.grace, 50, 1, 730),
    eligible: strings(v.eligible ?? ['PURCHASE'], ['PURCHASE', 'WITHDRAW', 'TRANSFER', 'FEE']),
    strategy: choice(v.strategy, ['GRACE', 'MIN', 'FULL', 'FIXED', 'PERCENT'] as const),
    rate: integer(v.rate, 500),
    percent: integer(v.percent, 10000),
    minimum: money(v.minimum),
    fixed: money(v.fixed),
  };
}
const include = { payments: true };
type Row = Prisma.OperationGetPayload<{ include: typeof include }>;
function eventsFor(account: Account, t: Policy, rows: Row[]) {
  const snapshot = lastStatement(account);
  const events: CreditEvent[] = [];
  for (const o of rows) {
    const kind =
      signed(o.kind, kopeks(1n)) > ZERO
        ? 'REPAY'
        : o.kind === 'TRANSFER_OUT'
          ? o.creditTransfer
            ? 'TRANSFER'
            : 'WITHDRAW'
          : o.kind === 'FEE'
            ? 'FEE'
            : 'PURCHASE';
    const target = t.targets[o.group ?? ''];
    for (const p of o.payments)
      if (
        p.accountId === account.id &&
        p.date >= t.start &&
        (!snapshot || p.date > snapshot.date || p.createdAt.toISOString() > snapshot.at)
      )
        events.push({
          date: toDateOnly(p.date),
          amount: kopeks(p.amount),
          kind,
          planned: false,
          ...(target ? { target } : {}),
        });
    const { outstanding } = progressOf(o);
    if (
      !o.creditKey &&
      outstanding &&
      o.accountId === account.id &&
      o.due >= t.start &&
      (!snapshot || o.due >= snapshot.date)
    )
      events.push({
        date: toDateOnly(o.due),
        amount: outstanding,
        kind,
        planned: true,
        ...(target ? { target } : {}),
      });
  }
  return events;
}
function schedulePaymentWrites(
  writes: DeferredWrites,
  portfolioId: string,
  account: Account,
  t: Policy,
  rows: Row[],
  due: DateOnly,
  value: Kopeks,
  paymentDate: DateOnly,
) {
  const creditKey = account.id + '/' + due;
  const linked = rows.find((o) => o.creditKey === creditKey && o.kind === 'TRANSFER_IN' && !o.closed);
  if (linked) {
    if (linked.cancelled || linked.purgeAt) return;
    const total = value + progressOf(linked).paid;
    const group = linked.group!;
    if (value && linked.planned !== paymentDate && linked.due === linked.planned)
      writes.add(async (tx) => {
        await tx.operation.updateMany({ where: { group }, data: { planned: paymentDate, due: paymentDate } });
      });
    if (!value) {
      if (!linked.suspended)
        writes.add(async (tx) => {
          await tx.operation.updateMany({
            where: { group },
            data: linked.payments.length ? { closed: true } : { suspended: true },
          });
        });
    } else {
      if (linked.amount !== total || linked.suspended)
        writes.add(async (tx) => {
          await tx.operation.updateMany({ where: { group }, data: { amount: total, suspended: false } });
        });
      if (rows.some((o) => o.group === group && o.kind === 'TRANSFER_OUT' && o.accountId !== t.source))
        writes.add(async (tx) => {
          await tx.operation.updateMany({ where: { group, kind: 'TRANSFER_OUT' }, data: { accountId: t.source } });
        });
    }
    return;
  }
  if (!value || !t.source || rows.some((o) => o.creditKey === creditKey)) return;
  const source = t.source;
  const data = {
    creditKey,
    portfolioId,
    authorId: t.authorId,
    transfer: 'REPAY',
    planned: paymentDate,
    due: paymentDate,
    amount: value,
    group: randomUUID(),
    name: '',
    comment: '',
  };
  writes.add(async (tx) => {
    const { position } = await tx.operation.create({
      data: { ...data, accountId: source, kind: 'TRANSFER_OUT' },
      select: { position: true },
    });
    await tx.operation.create({ data: { ...data, position, accountId: account.id, kind: 'TRANSFER_IN' } });
  });
}
function lastStatement(account: Account) {
  return (account.statements as { date: string; at: string }[]).at(-1);
}
async function creditContext(tx: Tx, portfolioId: string, account: Account, now = today()) {
  const t = policy(account.credit as Input, (account.credit as Policy).authorId);
  const rows = await tx.operation.findMany({
    where: {
      portfolioId,
      OR: [
        { accountId: account.id, purgeAt: null, suspended: false },
        { payments: { some: { accountId: account.id } }, purgeAt: null },
        { creditKey: { startsWith: account.id + '/' } },
      ],
    },
    include,
    orderBy: { position: 'asc' },
  });
  const events = eventsFor(
    account,
    t,
    rows.filter((o) => !o.purgeAt && !o.suspended),
  );
  const opening = kopeks(
    rows.reduce(
      (sum, o) =>
        sum +
        o.payments
          .filter((p) => !o.purgeAt && p.accountId === account.id && p.date < t.start)
          .reduce((a, p) => a + signed(o.kind, kopeks(p.amount)), 0n),
      account.balance,
    ),
  );
  const bills = obligations(t, lastStatement(account) ? ZERO : neg(opening), events, !!lastStatement(account));
  const balance = await balanceAt(tx, account, now);
  const active = bills.find((b) => b.amount > b.paid);
  const minimum = active && active.minimum > active.paid ? sub(active.minimum, active.paid) : ZERO;
  const alerts = creditAlerts(
    bills,
    toDateOnly(now),
    minimum ? t.paymentDue || active!.due : '',
    t.reminders,
    t.graceDays,
  );
  const costs = rows
    .filter((o) => !o.purgeAt && (o.kind === 'FEE' || o.kind === 'INTEREST'))
    .flatMap((o) =>
      o.payments
        .filter((p) => p.accountId === account.id)
        .map((p) => ({
          date: p.date,
          fee: o.kind === 'FEE' ? String(p.amount) : '0',
          interest: o.kind === 'INTEREST' ? String(p.amount) : '0',
        })),
    );
  let changed = false;
  const source = t.source
    ? await tx.account.findFirst({ where: { id: t.source, archivedOn: null, type: { portfolioId } } })
    : null;
  const dues = new Set([
    ...bills.map((b) => b.due),
    ...rows.flatMap((o) => {
      const due = o.creditKey?.startsWith(account.id + '/') ? o.creditKey.split('/')[1] : undefined;
      return due ? [toDateOnly(due)] : [];
    }),
  ]);
  const writes = deferredWrites();
  for (const due of dues) {
    const bill = bills.find((b) => b.due === due);
    const previous = rows.find(
      (o) =>
        o.creditKey === account.id + '/' + due &&
        o.kind === 'TRANSFER_IN' &&
        !o.suspended &&
        !o.closed &&
        !o.cancelled,
    );
    if (previous && bill && progressOf(previous).outstanding !== bill.remaining) changed = true;
    const paymentDate = t.strategy === 'MIN' && active?.due === due && t.paymentDue ? t.paymentDue : due;
    schedulePaymentWrites(
      writes,
      portfolioId,
      account,
      t,
      rows,
      due,
      t.planning === 'AUTO' && source && source.opening <= paymentDate && bill ? bill.remaining : ZERO,
      paymentDate,
    );
  }
  const context: CreditContext = { t, rows, bills, now, balance, minimum, alerts, costs, changed, writes };
  return context;
}
type Bill = ReturnType<typeof obligations>[number];
type CreditContext = {
  t: Policy;
  rows: Row[];
  bills: Bill[];
  now: string;
  balance: bigint;
  minimum: bigint;
  alerts: string[];
  costs: { date: string; fee: string; interest: string }[];
  changed: boolean;
  writes: DeferredWrites;
};
function creditResponse(ctx: CreditContext, draws: DrawsReport, account: Account) {
  const { t, rows, bills, now, balance, minimum, alerts, costs, changed } = ctx;
  return {
    ...draws,
    debt: String(balance < 0n ? -balance : 0n),
    available: String(account.limit + balance),
    minimum: String(minimum),
    interest: t.interest || String(estimatedInterest(bills, toDateOnly(now), t.annual)),
    costs,
    alerts: [...alerts, ...(changed ? ['CHANGE'] : [])].filter((a) => t.alerts.includes(a)),
    id: account.id,
    bills: bills.map((b) => ({
      ...b,
      amount: String(b.amount),
      paid: String(b.paid),
      minimum: String(b.minimum),
      target: String(b.target),
      covered: String(b.covered),
      remaining: String(b.remaining),
    })),
    payments: rows
      .filter(
        (o) => o.accountId === account.id && o.transfer === 'REPAY' && o.group && !o.creditKey && !o.cancelled,
      )
      .map((o) => ({ group: o.group, date: o.due, amount: String(o.amount) })),
  };
}
export async function calculate(tx: Tx, portfolioId: string, account: Account, now = today()) {
  const ctx = await creditContext(tx, portfolioId, account, now);
  await ctx.writes.apply(tx);
  const plan = await planDraws(tx, portfolioId, account, ctx.t);
  await plan.writes.apply(tx);
  return creditResponse(ctx, plan.report, account);
}
export async function creditReport(tx: Tx, portfolioId: string, account: Account, now = today()) {
  const ctx = await creditContext(tx, portfolioId, account, now);
  const plan = await planDraws(tx, portfolioId, account, ctx.t);
  return creditResponse(ctx, plan.report, account);
}
export async function actualizeCredits(tx: Tx, portfolioId: string) {
  const cards = await tx.account.findMany({
    where: { archivedOn: null, type: { base: 'CREDIT', portfolioId } },
    orderBy: { id: 'asc' },
  });
  for (const account of cards) if (account.credit != null) await calculate(tx, portfolioId, account);
}
export async function creditReports(tx: Tx, userId: string, now = today()) {
  const cards = await tx.account.findMany({
    where: { archivedOn: null, type: { base: 'CREDIT', portfolio: { ...accessible(userId), archived: false } } },
    include: { type: { select: { portfolioId: true } } },
    orderBy: { id: 'asc' },
  });
  const reports = [];
  for (const card of cards) {
    if (card.credit == null) continue;
    const { type, ...account } = card;
    reports.push(await creditReport(tx, type.portfolioId, account, now));
  }
  return reports;
}
@Controller('api/portfolios/:portfolioId/credit')
@UseGuards(AuthGuard)
export class CreditController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post(':id/statement')
  async reconcile(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Input,
  ) {
    const { userId } = await this.access.require(cookie);
    return writePortfolios(this.db, async (tx) => {
      await writable(tx, portfolioId, userId);
      const account = await tx.account.findFirst({
        where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
      });
      if (!account || !account.credit) throw new NotFoundException();
      if (account.creditRevision !== body.revision) throw new ConflictException();
      const report = await calculate(tx, portfolioId, account);
      const t = policy(account.credit as Input, userId);
      const date = dateOnly(today());
      const bill = report.bills.find((b) => BigInt(b.paid) < BigInt(b.amount));
      const previous = {
        debt: report.debt,
        available: report.available,
        minimum: report.minimum,
        interest: report.interest,
        free: report.usage.free,
        due: bill?.due ?? date,
        grace: bill ? String(BigInt(bill.amount) - BigInt(bill.paid)) : '0',
      };
      const current = {
        debt: money(body.debt),
        available: money(body.available),
        minimum: money(body.minimum),
        interest: money(body.interest),
        free: money(body.free),
        due: dateOnly(field(body, 'due')),
        grace: money(body.grace),
      };
      if (
        Object.keys(current).some((key) => body[key] === undefined) ||
        date < account.opening ||
        BigInt(current.free) > BigInt(t.cap) ||
        BigInt(current.grace) > BigInt(current.debt) ||
        BigInt(current.minimum) > BigInt(current.debt) ||
        current.due < account.opening
      )
        throw new BadRequestException();
      const charged = body.charged === true;
      if (body.confirm !== true) return { previous, current, charged };
      if (!isDeepStrictEqual(previous, body.expected)) throw new ConflictException();
      const balance = await balanceAt(tx, account, date);
      const interest = charged ? BigInt(current.interest) : 0n;
      const delta = -BigInt(current.debt) - balance + interest;
      const record = async (kind: 'ADJUST_UP' | 'ADJUST_DOWN' | 'INTEREST', value: bigint) => {
        if (!value) return;
        await tx.operation.create({
          data: {
            portfolioId,
            authorId: userId,
            kind,
            accountId: id,
            amount: value,
            planned: date,
            due: date,
            closed: true,
            name: kind === 'INTEREST' ? 'Проценты по кредиту' : '',
            comment: 'Сверка с банком',
            payments: { create: { authorId: userId, accountId: id, amount: value, date } },
          },
        });
      };
      await record('INTEREST', interest);
      await record(delta > 0n ? 'ADJUST_UP' : 'ADJUST_DOWN', delta > 0n ? delta : -delta);
      const statements = [
        ...(account.statements as Prisma.JsonArray),
        { previous, current, date, charged, at: new Date().toISOString(), userId },
      ];
      const credit: Policy = {
        ...t,
        authorId: userId,
        minimum: current.minimum,
        interest: current.interest,
        reset: date,
        used: String(BigInt(t.cap) - BigInt(current.free)),
        manual: [
          ...(BigInt(current.grace) ? [{ due: current.due, amount: current.grace }] : []),
          ...t.manual.filter((b) => b.due !== previous.due && b.due !== current.due && b.due > date),
        ],
      };
      const updated = await tx.account.update({
        where: { id },
        data: {
          credit,
          statements,
          limit: BigInt(current.debt) + BigInt(current.available),
          creditRevision: { increment: 1 },
        },
      });
      return calculate(tx, portfolioId, updated);
    });
  }
  @Post(':id')
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Input,
  ) {
    const { userId } = await this.access.require(cookie);
    return writePortfolios(this.db, async (tx) => {
      await writable(tx, portfolioId, userId);
      const account = await tx.account.findFirst({
        where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
      });
      if (!account) throw new NotFoundException();
      if (account.creditRevision !== body.revision) throw new ConflictException();
      const credit = policy(body, userId);
      if (credit.start < account.opening || (credit.paymentDue && credit.paymentDue < credit.start))
        throw new BadRequestException();
      if (
        credit.source &&
        !(await tx.account.findFirst({
          where: {
            id: credit.source,
            archivedOn: null,
            opening: { lte: credit.start },
            type: { portfolioId, base: { notIn: ['CREDIT', 'BROKERAGE', 'LOAN'] } },
          },
        }))
      )
        throw new BadRequestException();
      await validateDraws(tx, portfolioId, id, credit);
      const updated = await tx.account.update({
        where: { id },
        data: { credit, creditRevision: { increment: 1 } },
      });
      return calculate(tx, portfolioId, updated);
    });
  }
}
