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
import { randomUUID } from 'node:crypto';
import { syncDraws, validateDraws } from './draws.js';
import {
  type Draw,
  type Limits,
  obligations,
  progress,
  signed,
  type CreditEvent,
  type Terms,
} from '@mintyflow/core';
import { Access, AuthGuard, field } from './access.js';
import { Database } from './database.js';
import { accessible, writable, lock } from './portfolio-access.js';
import { dateOnly } from './accounts.js';
import { amount, reference } from './operations.js';
import type { Account, Prisma } from './generated/prisma/client.js';
type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;
export type Policy = Terms &
  Limits & {
    draws: Draw[];
    source: string | null;
    planning: 'AUTO' | 'OFFER' | 'ONLY';
    authorId: string;
    targets: Record<string, string>;
  };
function choice<T extends string>(v: unknown, choices: readonly T[]) {
  if (v === undefined) return choices[0];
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
  if (!Array.isArray(v) || v.length > allowed.length || v.some((x) => !allowed.includes(x)))
    throw new BadRequestException();
  return v as string[];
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
  const events: CreditEvent[] = [];
  for (const o of rows) {
    const kind =
      signed(o.kind, 1n) > 0n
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
      if (p.accountId === account.id && p.date >= t.start)
        events.push({ date: p.date, amount: p.amount, kind, planned: false, target });
    const { outstanding } = progress(o);
    if (!o.creditKey && outstanding && o.accountId === account.id && o.due >= t.start)
      events.push({ date: o.due, amount: outstanding, kind, planned: true, target });
  }
  return events;
}
async function syncPayment(
  tx: Tx,
  portfolioId: string,
  account: Account,
  t: Policy,
  rows: Row[],
  due: string,
  value: bigint,
) {
  const creditKey = account.id + '/' + due;
  const linked = rows.find((o) => o.creditKey === creditKey && o.kind === 'TRANSFER_IN' && !o.closed);
  if (linked) {
    if (linked.cancelled || linked.purgeAt) return;
    const total = value + progress(linked).paid;
    const group = linked.group!;
    if (!value) {
      if (!linked.suspended)
        await tx.operation.updateMany({
          where: { group },
          data: linked.payments.length ? { closed: true } : { suspended: true },
        });
    } else {
      if (linked.amount !== total || linked.suspended)
        await tx.operation.updateMany({ where: { group }, data: { amount: total, suspended: false } });
      if (rows.some((o) => o.group === group && o.kind === 'TRANSFER_OUT' && o.accountId !== t.source))
        await tx.operation.updateMany({ where: { group, kind: 'TRANSFER_OUT' }, data: { accountId: t.source } });
    }
    return;
  }
  if (!value || !t.source || rows.some((o) => o.creditKey === creditKey)) return;
  const data = {
    creditKey,
    portfolioId,
    authorId: t.authorId,
    transfer: 'REPAY',
    planned: due,
    due,
    amount: value,
    group: randomUUID(),
    name: '',
    comment: '',
  };
  const { position } = await tx.operation.create({
    data: { ...data, accountId: t.source, kind: 'TRANSFER_OUT' },
    select: { position: true },
  });
  await tx.operation.create({ data: { ...data, position, accountId: account.id, kind: 'TRANSFER_IN' } });
}
async function calculate(tx: Tx, portfolioId: string, account: Account) {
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
  const opening = rows.reduce(
    (sum, o) =>
      sum +
      o.payments
        .filter((p) => !o.purgeAt && p.accountId === account.id && p.date < t.start)
        .reduce((a, p) => a + signed(o.kind, p.amount), 0n),
    account.balance,
  );
  const bills = obligations(t, -opening, events);
  const source = t.source
    ? await tx.account.findFirst({ where: { id: t.source, archivedOn: null, type: { portfolioId } } })
    : null;
  const dues = new Set([
    ...bills.map((b) => b.due),
    ...rows.filter((o) => o.creditKey?.startsWith(account.id + '/')).map((o) => o.creditKey!.split('/')[1]),
  ]);
  for (const due of dues) {
    const bill = bills.find((b) => b.due === due);
    await syncPayment(
      tx,
      portfolioId,
      account,
      t,
      rows,
      due,
      t.planning === 'AUTO' && source && source.opening <= due && bill ? bill.remaining : 0n,
    );
  }
  return {
    ...(await syncDraws(tx, portfolioId, account, t)),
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
export async function ensureCredits(db: Database, userId: string) {
  const where = {
    archivedOn: null,
    creditRevision: { gt: 0 },
    type: { base: 'CREDIT' as const, portfolio: { ...accessible(userId), archived: false } },
  };
  const cards = await db.account.findMany({ where, select: { id: true, type: { select: { portfolioId: true } } } });
  const reports = [];
  for (const card of cards) {
    const portfolioId = card.type.portfolioId;
    const result = await db.$transaction(
      async (tx) => {
        await lock(tx, portfolioId);
        const account = await tx.account.findFirst({ where: { ...where, id: card.id } });
        if (account) return calculate(tx, portfolioId, account);
      },
      { timeout: 20000 },
    );
    if (result) reports.push(result);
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
  @Post(':id')
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Input,
  ) {
    const { userId } = await this.access.require(cookie);
    return this.db.$transaction(
      async (tx) => {
        await writable(tx, portfolioId, userId);
        const account = await tx.account.findFirst({
          where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
        });
        if (!account) throw new NotFoundException();
        if (account.creditRevision !== body.revision) throw new ConflictException();
        const credit = policy(body, userId);
        if (credit.start < account.opening) throw new BadRequestException();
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
      },
      { timeout: 20000 },
    );
  }
}
