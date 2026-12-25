import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  loanAmendmentSchema,
  refinancingSchema,
  loanProposalSchema,
  loanApplySchema,
  loanRowSchema,
  type LoanProposal,
  type LoanRow,
  type LoanImpact,
  type LoanPlanView,
} from '@mintyflow/contracts';
import { ledger, project, type Operation } from '@mintyflow/core';
import { Prisma } from './generated/prisma/client.js';
import { AuthGuard } from './access.js';
import { operationQuery, typeQuery } from './accounts.js';
import { coreOperation, coreAccount, progressOf } from './core-adapters.js';
import { coreEnvelopes } from './envelopes.js';
import { Database } from './database.js';
import {
  Portfolio,
  PortfolioPreview,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import { PortfolioRollback } from './portfolio-write.js';
import { amendLoan } from './loan-amendments.js';
import { paymentLegs, storedRows } from './loan-projection.js';
import { today, horizon } from './schedule.js';

const key = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)))
    .digest('hex');
const cost = (r: LoanRow) => BigInt(r.interest) + BigInt(r.fee);
const payment = (r: LoanRow | undefined) => (r ? BigInt(r.principal) + cost(r) : 0n);
const same = (a: LoanRow, b: LoanRow) =>
  a.due === b.due &&
  a.principal === b.principal &&
  a.fee === b.fee &&
  a.penalty === b.penalty &&
  a.interest === b.interest;

async function revision(ctx: WritePortfolioRequest, id: string, input: LoanProposal, token?: string) {
  const { tx, portfolioId, userId } = ctx;
  const now = today(),
    through = horizon(now);
  const portfolio = await tx.portfolio.findUniqueOrThrow({
    where: { id: portfolioId },
    select: {
      minimum: true,
      types: typeQuery,
      operations: { ...operationQuery, orderBy: { id: 'asc' } },
      envelopes: { orderBy: { id: 'asc' }, select: { id: true, categoryId: true, month: true, amount: true } },
    },
  });
  const accounts = portfolio.types.flatMap((type) =>
    type.accounts.map((a) => coreAccount(a, type.base, type.rules)),
  );
  const loan = accounts.find((a) => a.id === id && !a.archivedOn && a.base === 'LOAN');
  const source = accounts.find(
    (a) =>
      a.id === input.sourceId && !a.archivedOn && !['LOAN', 'RECEIVABLE', 'BROKERAGE', 'CREDIT'].includes(a.base),
  );
  if (!loan || !source) throw new NotFoundException();
  const plan = await tx.loanPlan.findUnique({ where: { accountId: id } });
  const stamp = key({ id, userId, input, portfolio, now, plan });
  if ((plan?.revision ?? 0) !== input.revision || (token && token !== stamp)) throw new ConflictException();
  const entries = portfolio.operations,
    prior = plan ? storedRows.parse(plan.rows) : [];
  const groups = new Map<string, typeof entries>();
  for (const e of entries)
    if (e.group) {
      const legs = groups.get(e.group) ?? [];
      legs.push(e);
      groups.set(e.group, legs);
    }
  // Сохраняем операции с полным или частичным подтверждением.
  const fixed = new Set<string>();
  const replace = new Map<string, typeof entries>();
  let partial = 0n;
  for (const [group, legs] of groups) {
    const target = legs.find(
      (l) => l.accountId === id && l.kind === 'TRANSFER_IN' && l.transfer === 'LOAN_PAYMENT',
    );
    if (!target) continue;
    if (legs.some((l) => l.closed || l.cancelled || l.payments.length)) {
      fixed.add(group);
      partial += progressOf(target).outstanding;
      continue;
    }
    if (!legs.some((l) => l.kind === 'TRANSFER_OUT')) throw new ConflictException();
    replace.set(group, legs);
  }
  const locked = prior.filter((row) => fixed.has(row.group));
  const old = prior.filter((row) => !fixed.has(row.group));
  const amendment = input.amendment;
  if (amendment) {
    if (!plan || plan.sourceId !== input.sourceId || input.unlock?.length || amendment.effective < loan.opening)
      throw new BadRequestException();
    if (
      locked.some((r) => r.due >= amendment.effective) ||
      old.some((r) => r.due <= plan.through && !replace.has(r.group)) ||
      [...replace.keys()].some((g) => !old.some((r) => r.group === g))
    )
      throw new ConflictException();
    const result = amendLoan(prior, loanProposalSchema.shape.terms.parse(plan.terms) ?? {}, amendment);
    input = { ...input, ...result };
  }
  const lockedDates = new Set(locked.map((r) => r.due));
  const proposed = input.rows.filter((row) => {
    if (!lockedDates.has(row.due)) return true;
    if (!locked.some((oldRow) => same(row, oldRow))) throw new ConflictException();
    return false;
  });
  for (const row of old) {
    if (row.pinned && !input.unlock?.includes(row.due)) {
      const next = proposed.find((r) => r.due === row.due);
      if (!next || !same(row, next) || !next.pinned || input.sourceId !== plan?.sourceId)
        throw new ConflictException();
    }
  }
  if (proposed.some((r) => r.penalty && BigInt(r.penalty) > BigInt(r.fee))) throw new BadRequestException();
  const before = entries.map(coreOperation);
  const balance = ledger(accounts, before, now).accounts.find((a) => a.id === loan.id)!.balance;
  const total = proposed.reduce((sum, r) => sum + BigInt(r.principal), partial);
  if (
    total + balance !== 0n ||
    proposed.some(
      (r, i) => r.due < loan.opening || r.due < source.opening || (i > 0 && r.due <= proposed[i - 1]!.due),
    )
  )
    throw new BadRequestException();
  const candidates = proposed.map((row) => {
    const prev = old.find((r) => r.due === row.due);
    const group = prev?.group ?? randomUUID();
    return {
      ...row,
      group,
      ...(prev?.prepaymentSource && row.pinned ? { prepaymentSource: prev.prepaymentSource } : {}),
    };
  });
  const next = [...locked, ...candidates].sort((a, b) => a.due.localeCompare(b.due));
  const insert: ReturnType<typeof paymentLegs> = [];
  const changes = new Set<string>();
  let created = 0,
    updated = 0;
  for (const row of candidates) {
    if (row.due > through) continue;
    const legs = paymentLegs(portfolioId, id, input.sourceId, row, userId);
    const current = replace.get(row.group);
    if (current) {
      if (
        legs.length === current.length &&
        legs.every((l) =>
          current.some(
            (o) =>
              o.kind === l.kind &&
              o.accountId === l.accountId &&
              o.amount === l.amount &&
              o.due === l.due &&
              (o.loanPenalty ?? null) === (l.loanPenalty ?? null),
          ),
        )
      ) {
        replace.delete(row.group);
        continue;
      }
      updated++;
      changes.add(row.group);
    } else created++;
    insert.push(...legs);
  }
  const remove = [...replace.keys()];
  const removed = replace.size - changes.size;
  const start = entries.reduce((last, e) => (e.position > last ? e.position : last), 0n);
  const after: Operation[] = [
    ...entries.filter((e) => !e.group || !replace.has(e.group)).map(coreOperation),
    ...insert.map((l, i) => coreOperation({ ...l, position: start + BigInt(i + 1), payments: [], closed: false })),
  ];
  const envelopes = coreEnvelopes(portfolio.envelopes);
  const forecast = (ops: Operation[]) => {
    const days = project(accounts, ops, now, 37, now, 'free', envelopes).filter((d) => d.date <= through);
    const dates = new Set(days.filter((d) => d.freeLow < 0n).map((d) => d.date));
    for (const r of ledger(accounts, ops, now).rows)
      if (r.included && r.at >= now && r.at <= through && r.shortfalls.length) dates.add(r.at);
    const minimum = days.reduce((low, d) => (d.freeLow < low ? d.freeLow : low), days[0]!.freeLow);
    return { dates, minimum: String(minimum) };
  };
  const previous = forecast(before);
  const projected = forecast(after);
  const newGaps = [...projected.dates].filter((d) => !previous.dates.has(d)).sort();
  const manual = [...groups]
    .filter(
      ([g, legs]) =>
        !prior.some((r) => r.group === g) &&
        !fixed.has(g) &&
        legs.some((l) => l.accountId === id && l.transfer === 'LOAN_PAYMENT' && l.kind === 'TRANSFER_IN'),
    )
    .map(([, legs]) => ({
      due: legs[0]!.due,
      principal: String(legs.find((l) => l.kind === 'TRANSFER_IN')!.amount),
      interest: String(legs.find((l) => l.kind === 'INTEREST')?.amount ?? 0),
      fee: String(legs.find((l) => l.kind === 'FEE')?.amount ?? 0),
    }));
  const oldRows = [...old, ...manual].sort((a, b) => a.due.localeCompare(b.due));
  const impact: LoanImpact = {
    ...(amendment
      ? {
          forecast: { before: previous.minimum, after: projected.minimum },
          schedule: loanRowSchema.array().parse(next),
        }
      : {}),
    token: stamp,
    through,
    created,
    updated,
    removed,
    newGaps,
    payment: String(payment(candidates[0])),
    oldPayment: String(payment(oldRows[0])),
    overpayment: String(candidates.reduce((s, r) => s + cost(r), 0n)),
    oldOverpayment: String(oldRows.reduce((s, r) => s + cost(r), 0n)),
  };
  if (!token) throw new PortfolioRollback(impact);
  if (remove.length)
    await tx.operation.deleteMany({
      where: {
        portfolioId,
        group: { in: remove },
        closed: false,
        cancelled: false,
        payments: { none: {} },
        purgeAt: null,
        suspended: false,
      },
    });
  if (insert.length) await tx.operation.createMany({ data: insert });
  const data = { sourceId: input.sourceId, revision: input.revision + 1, rows: next, terms: input.terms ?? {} };
  await tx.loanPlan.upsert({
    where: { accountId: id },
    create: { accountId: id, ...data, through },
    update: { ...data, through },
  });
  // A refinancing closes one contract and opens its successor on the same ledger account.
  // Never create a second opening balance or a cash disbursement.
  let refinancing;
  if (amendment?.kind === 'REFINANCE') {
    const latest = await tx.loanRevision.findFirst({
      where: { accountId: id, refinancing: { not: Prisma.DbNull } },
      orderBy: { revision: 'desc' },
    });
    if (latest && loanAmendmentSchema.parse(latest.amendment).effective >= amendment.effective)
      throw new ConflictException();
    refinancing = refinancingSchema.parse({
      closed: latest ? refinancingSchema.parse(latest.refinancing).opened : id,
      opened: randomUUID(),
      principal: String(
        old.filter((r) => r.due >= amendment.effective).reduce((sum, r) => sum + BigInt(r.principal), 0n),
      ),
    });
  }
  await tx.loanRevision.create({
    data: {
      ...data,
      accountId: id,
      reason: input.reason,
      ...(amendment ? { amendment } : {}),
      ...(refinancing ? { refinancing } : {}),
    },
  });
}

@Controller('api/portfolios/:portfolioId/loans')
@UseGuards(AuthGuard)
export class LoanPlanController {
  constructor(private readonly db: Database) {}
  @Get(':id')
  @PortfolioRead()
  async get(@Portfolio() ctx: ReadPortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<LoanPlanView> {
    const account = await this.db.account.findFirst({
      where: { id, type: { portfolioId: ctx.portfolioId, base: 'LOAN' } },
      select: { loanPlan: { include: { history: { orderBy: { revision: 'desc' } } } } },
    });
    if (!account) throw new NotFoundException();
    const plan = account.loanPlan;
    if (!plan) return { revision: 0, sourceId: null, terms: {}, rows: [], history: [] };
    const rows = storedRows.parse(plan.rows);
    const paid = await this.db.operation.findMany({
      where: {
        portfolioId: ctx.portfolioId,
        accountId: id,
        group: { in: rows.map((r) => r.group) },
        OR: [{ payments: { some: {} } }, { closed: true }, { cancelled: true }],
      },
      select: { group: true },
    });
    const locked = new Set(paid.map((p) => p.group));
    return {
      revision: plan.revision,
      sourceId: plan.sourceId,
      terms: loanProposalSchema.shape.terms.parse(plan.terms) ?? {},
      rows: rows.map((row) => ({ ...loanRowSchema.parse(row), locked: locked.has(row.group) })),
      history: plan.history.map((r) => ({
        revision: r.revision,
        createdAt: r.createdAt.toISOString(),
        sourceId: r.sourceId,
        reason: r.reason,
        ...(r.amendment ? { amendment: loanAmendmentSchema.parse(r.amendment) } : {}),
        ...(r.refinancing ? { refinancing: refinancingSchema.parse(r.refinancing) } : {}),
        rows: loanRowSchema.array().parse(r.rows),
      })),
    };
  }
  @Post(':id/preview')
  @HttpCode(200)
  @PortfolioPreview()
  async preview(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    await revision(ctx, id, loanProposalSchema.parse(body));
  }
  @Post(':id/apply')
  @HttpCode(204)
  @PortfolioWrite()
  async apply(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { token, ...proposal } = loanApplySchema.parse(body);
    await revision(ctx, id, proposal, token);
    ctx.declareAudit({ category: 'portfolio', action: 'loan.plan', entityId: id });
  }
}
