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
  const ctx = await creditContext(tx, portfolioId, account, now);
  await ctx.writes.apply(tx);
  const plan = await planDraws(tx, portfolioId, account, ctx.t, now);
  await plan.writes.apply(tx);
  return creditResponse(ctx, plan.report, account);
}
async function creditReport(tx: Tx, portfolioId: string, account: Account, now = today()) {
  const ctx = await creditContext(tx, portfolioId, account, now);
  const plan = await planDraws(tx, portfolioId, account, ctx.t, now);
  return creditResponse(ctx, plan.report, account);
}
async function actualizeCredits(tx: Tx, portfolioId: string) {
  const cards = await tx.account.findMany({
    where: { archivedOn: null, type: { base: 'CREDIT', portfolioId } },
    orderBy: { id: 'asc' },
  });
  for (const account of cards) if (account.credit != null) await calculate(tx, portfolioId, account);
}
async function creditReports(tx: Tx, userId: string, now = today()) {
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

async function saveCredit(tx: Tx, portfolioId: string, id: string, body: CreditSaveInput, userId: string) {
  const account = await tx.account.findFirst({
    where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
  });
  if (!account) throw new NotFoundException();
  if (account.creditRevision !== body.revision) throw new ConflictException();
  const credit = CreditPolicyStore.fromInput(body, userId);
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
    data: { credit: CreditPolicyStore.encode(credit), creditRevision: { increment: 1 } },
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
    debt: body.debt,
    available: body.available,
    minimum: body.minimum,
    interest: body.interest,
    free: body.free,
    due: toDateOnly(body.due),
    grace: body.grace,
  };
  if (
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
    ...StatementStore.decode(account.statements),
    { previous, current, date, charged, at: new Date().toISOString(), userId },
  ];
  const credit: Policy = {
    ...t,
    authorId: userId,
    minimum: current.minimum,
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
    manual: [
      ...(BigInt(current.grace) ? [{ due: current.due, amount: current.grace }] : []),
      ...t.manual.filter((b) => b.due !== previous.due && b.due !== current.due && b.due > date),
    ],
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
  reconcile: reconcileStatement,
  checkDraw,
};
