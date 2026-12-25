import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { estimatedInterest, toDateOnly } from '@mintyflow/core';
import type { CreditSaveInput, CreditStatementInput } from '@mintyflow/contracts';
import type { Account, Prisma } from '../generated/prisma/client.js';
import { today } from '../schedule.js';
import { dateOnly } from '../accounts.js';
import { accessible } from '../portfolio-access.js';
import { balanceAt } from '../operations.js';
import { checkDraw, planDraws, validateDraws, type DrawsReport } from './draws.js';
import { creditContext, type CreditContext } from './context.js';
import type { Policy } from './policy.js';
import { CreditPolicyStore, StatementStore } from '../storage/credit.js';

type Tx = Prisma.TransactionClient;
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
async function calculate(tx: Tx, portfolioId: string, account: Account, now = today()) {
  let ctx: CreditContext | undefined;
  let plan: Awaited<ReturnType<typeof planDraws>> | undefined;
  for (let iteration = 0; iteration < 24; iteration++) {
    ctx = await creditContext(tx, portfolioId, account, now);
    const contextWrites = ctx.writes.size;
    await ctx.writes.apply(tx);
    plan = await planDraws(tx, portfolioId, account, ctx.t, now, ctx.bills);
    const planWrites = plan.writes.size;
    await plan.writes.apply(tx);
    if (!contextWrites && !planWrites) break;
  }
  return creditResponse(ctx!, plan!.report, account);
}
async function creditReport(tx: Tx, portfolioId: string, account: Account, now = today()) {
  const ctx = await creditContext(tx, portfolioId, account, now);
  const plan = await planDraws(tx, portfolioId, account, ctx.t, now, ctx.bills);
  return creditResponse(ctx, plan.report, account);
}
async function actualizeCredits(tx: Tx, portfolioId: string) {
  const cards = await tx.account.findMany({
    where: { archivedOn: null, type: { base: 'CREDIT', portfolioId } },
    orderBy: { id: 'asc' },
  });
  for (const account of cards) if (account.credit != null) await calculate(tx, portfolioId, account);
}
async function creditReports(tx: Tx, userId: string, portfolioId?: string, now = today()) {
  const cards = await tx.account.findMany({
    where: {
      archivedOn: null,
      type: {
        base: 'CREDIT',
        portfolio: portfolioId
          ? { id: portfolioId, ...accessible(userId), archived: false }
          : { ...accessible(userId), archived: false },
      },
    },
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

async function saveCredit(tx: Tx, portfolioId: string, id: string, body: CreditSaveInput, userId: string) {
  const account = await tx.account.findFirst({
    where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
  });
  if (!account) throw new NotFoundException();
  if (account.creditRevision !== body.revision) throw new ConflictException();
  const credit = CreditPolicyStore.fromInput(
    {
      ...body,
      ...(body.manual ? { manual: body.manual.map((item) => ({ ...item, asOf: item.asOf || today() })) } : {}),
    },
    userId,
  );
  if (credit.start < account.opening) throw new BadRequestException();
  if (
    credit.source &&
    !(await tx.account.findFirst({
      where: {
        id: credit.source,
        archivedOn: null,
        opening: { lte: credit.start },
        type: { portfolioId, base: { notIn: ['CREDIT', 'BROKERAGE', 'RECEIVABLE', 'LOAN'] } },
      },
    }))
  )
    throw new BadRequestException();
  await validateDraws(tx, portfolioId, id, credit);
  const updated = await tx.account.update({
    where: { id },
    data: {
      ...(body.accountLimit !== undefined ? { limit: BigInt(body.accountLimit) } : {}),
      credit: CreditPolicyStore.encode(credit),
      creditRevision: { increment: 1 },
    },
  });
  return calculate(tx, portfolioId, updated);
}

async function reconcileStatement(
  tx: Tx,
  portfolioId: string,
  id: string,
  body: CreditStatementInput,
  userId: string,
) {
  const account = await tx.account.findFirst({
    where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
  });
  if (!account || !account.credit) throw new NotFoundException();
  if (account.creditRevision !== body.revision) throw new ConflictException();
  const report = await calculate(tx, portfolioId, account);
  const t = CreditPolicyStore.decode(account.credit, userId);
  const date = dateOnly(today());
  const open = report.bills.filter((b) => BigInt(b.paid) < BigInt(b.amount));
  const previousBills = open.map((b) => ({
    due: b.due,
    grace: String(BigInt(b.amount) - BigInt(b.paid)),
    minimum: String(BigInt(b.minimum) > BigInt(b.paid) ? BigInt(b.minimum) - BigInt(b.paid) : 0n),
  }));
  const bill = open[0];
  const previous = {
    debt: report.debt,
    available: report.available,
    minimum: report.minimum,
    interest: report.interest,
    free: report.usage.free,
    due: bill?.due ?? date,
    grace: previousBills[0]?.grace ?? '0',
    bills: previousBills,
  };
  const submitted = body.bills?.length
    ? body.bills
    : body.due && body.grace !== undefined
      ? [{ due: body.due, grace: body.grace, minimum: body.minimum ?? '0' }]
      : [];
  const currentBills = submitted
    .map((b) => ({ due: toDateOnly(b.due), grace: b.grace, minimum: b.minimum }))
    .sort((a, b) => a.due.localeCompare(b.due));
  const current = {
    debt: body.debt,
    available: body.available,
    minimum: currentBills[0]?.minimum ?? body.minimum ?? '0',
    interest: body.interest,
    free: body.free,
    due: currentBills[0]?.due ?? date,
    grace: currentBills[0]?.grace ?? '0',
    bills: currentBills,
  };
  const dues = new Set<string>();
  let totalGrace = 0n;
  for (const b of currentBills) {
    const grace = BigInt(b.grace);
    if (
      b.due < account.opening ||
      grace > BigInt(current.debt) ||
      BigInt(b.minimum) > BigInt(current.debt) ||
      dues.has(b.due)
    )
      throw new BadRequestException();
    dues.add(b.due);
    totalGrace += grace;
  }
  if (
    date < account.opening ||
    BigInt(current.free) > BigInt(t.cap) ||
    totalGrace > BigInt(current.debt) ||
    BigInt(current.minimum) > BigInt(current.debt)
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
    ...StatementStore.decode(account.statements),
    { previous, current, date, charged, at: new Date().toISOString(), userId },
  ];
  const credit: Policy = {
    ...t,
    authorId: userId,
    interest: current.interest,
    // After reconciliation obligations only see events newer than the bank statement.
    // Carry forward the independent counter separately from the bank's fee allowance.
    ...(t.interestLimit &&
    t.interestLimit !== 'LINKED' &&
    report.withdrawalUsage.interest &&
    (!t.interestLimit.reset || t.interestLimit.reset <= date)
      ? { interestLimit: { ...t.interestLimit, reset: date, used: report.withdrawalUsage.interest.used } }
      : {}),
    reset: date,
    used: String(BigInt(t.cap) - BigInt(current.free)),
    manual: currentBills
      .filter((b) => BigInt(b.grace) > 0n)
      .map((b) => ({
        due: b.due,
        amount: b.grace,
        ...(BigInt(b.minimum) > 0n ? { minimum: b.minimum } : {}),
        asOf: date,
      })),
  };
  const updated = await tx.account.update({
    where: { id },
    data: {
      credit: CreditPolicyStore.encode(credit),
      statements: StatementStore.encode(statements),
      limit: BigInt(current.debt) + BigInt(current.available),
      creditRevision: { increment: 1 },
    },
  });
  return calculate(tx, portfolioId, updated);
}

// Публичный интерфейс модуля кредита: снаружи доступны только эти операции.
export const CreditReport = {
  report: creditReport,
  recalculate: calculate,
  actualize: actualizeCredits,
  reports: creditReports,
  save: saveCredit,
  async preview(tx: Tx, portfolioId: string, id: string, body: CreditSaveInput, userId: string) {
    // One leg per transfer, keyed by the rule rather than transient row IDs.
    async function transfers() {
      const rows = await tx.operation.findMany({
        where: {
          portfolioId,
          accountId: { not: id },
          kind: { in: ['TRANSFER_IN', 'TRANSFER_OUT'] },
          closed: false,
          suspended: false,
          cancelled: false,
          purgeAt: null,
          OR: [id + '/', id + ':draw/', id + ':recurring/'].map((startsWith) => ({ creditKey: { startsWith } })),
        },
        select: { creditKey: true, due: true, amount: true, account: { select: { name: true } } },
        orderBy: { due: 'asc' },
      });
      return new Map(
        rows.map((row) => [
          row.creditKey!,
          { due: row.due, amount: String(row.amount), account: row.account?.name ?? '' },
        ]),
      );
    }
    const before = await transfers();
    const report = await saveCredit(tx, portfolioId, id, body, userId);
    const after = await transfers();
    const changes = [...new Set([...before.keys(), ...after.keys()])]
      .filter((key) => !isDeepStrictEqual(before.get(key), after.get(key)))
      .map((key) => ({
        draw: !key.startsWith(id + '/'),
        before: before.get(key) ?? null,
        after: after.get(key) ?? null,
      }));
    return { report, changes };
  },
  reconcile: reconcileStatement,
  checkDraw,
};
