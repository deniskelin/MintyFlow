import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  loanDraftSchema,
  prepaymentSchema,
  prepaymentApplySchema,
  type Prepayment,
  type PrepaymentApply,
  type PrepaymentReview,
  type LoanDraft,
} from '@mintyflow/contracts';
import {
  accountId,
  ledger,
  project,
  loanPrepayment,
  loanSchedule,
  kopeks,
  parseDateOnly,
  parseKopeks,
  type LoanContract,
  type Operation,
  type DateOnly,
  type LedgerAccount,
} from '@mintyflow/core';
import { AuthGuard } from './access.js';
import { operationQuery, typeQuery } from './accounts.js';
import { coreOperation, coreAccount, progressOf } from './core-adapters.js';
import { coreEnvelopes } from './envelopes.js';
import { contributionSum, goalSelect, present } from './goals.js';
import { PortfolioPreview, Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { PortfolioRollback } from './portfolio-write.js';
import { paymentLegs, storedRows, type StoredRow } from './loan-projection.js';
import { today, horizon } from './schedule.js';

function day(raw: string) {
  return parseDateOnly(raw.trim().replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1'));
}
function rate(text: string) {
  const match = /^(\d{1,6})(?:[,.](\d{1,2}))?$/.exec(text.trim());
  if (!match) throw new BadRequestException();
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export function preparePrepayment(terms: LoanDraft, rows: StoredRow[], date: string) {
  const principal = kopeks(rows.reduce((sum, r) => sum + BigInt(r.principal), 0n));
  const firstDue = day(terms.firstDue);
  const contract: LoanContract = {
    principal,
    start: day(terms.start),
    annual: rate(terms.annual),
    basis: terms.basis === 'ACTUAL' ? 'ACTUAL' : terms.basis === '365' ? 365 : 360,
    rates: terms.rates
      .split(/\r?\n/)
      .filter((s) => s.trim())
      .map((line) => {
        const [date, value] = line.split(/[;\t]/);
        return { from: day(date!), annual: rate(value ?? '') };
      }),
    weekend: terms.weekend,
    rounding: terms.rounding,
    ...(terms.method === 'BULLET'
      ? { method: 'BULLET', maturity: firstDue }
      : { method: terms.method, firstDue, months: Number(terms.months) }),
  };
  const dates = new Map(loanSchedule(contract).map((r) => [String(r.due), r.scheduled]));
  let remaining = principal;
  const schedule = rows.map((row) => {
    const due = day(row.due);
    const scheduled = dates.get(due) ?? (row.prepaymentSource ? due : undefined);
    if (!scheduled) throw new BadRequestException();
    const principal = parseKopeks(row.principal),
      interest = parseKopeks(row.interest);
    remaining = kopeks(remaining - principal);
    return { scheduled, due, principal, interest, balance: remaining, payment: kopeks(principal + interest) };
  });
  return {
    annual: contract.rates?.filter((r) => r.from <= date).at(-1)?.annual ?? contract.annual,
    calculate: (amount: bigint) => loanPrepayment(contract, day(date), kopeks(amount), schedule),
  };
}
function calculate(terms: LoanDraft, rows: StoredRow[], input: Prepayment) {
  return preparePrepayment(terms, rows, input.date).calculate(parseKopeks(input.amount));
}

export function repaymentForecast(
  accounts: LedgerAccount[],
  portfolio: {
    minimum: bigint;
    goals: Parameters<typeof present>[0][];
    envelopes: Parameters<typeof coreEnvelopes>[0];
  },
  now: DateOnly,
  through: DateOnly,
  date: string,
) {
  const envelopes = coreEnvelopes(portfolio.envelopes);
  return (ops: Operation[]) => {
    const days = project(accounts, ops, now, 37, now, 'savings', envelopes).filter((d) => d.date <= through);
    const onDate = days.find((d) => d.date === date)!;
    const low = days.reduce((min, d) => (d.freeLow < min ? d.freeLow : min), onDate.freeLow);
    const gaps = new Set(days.filter((d) => d.freeLow < portfolio.minimum).map((d) => d.date));
    for (const row of ledger(accounts, ops, now).rows)
      if (row.included && row.at >= now && row.at <= through && row.shortfalls.length) gaps.add(row.at);
    const goals = portfolio.goals.map(present).map((goal) => {
      const balances = days.find((d) => d.date === goal.targetDate)?.balances;
      const projected = balances
        ? goal.accountIds.reduce(
            (s, id) => s + (balances[accountId(id)] ?? 0n),
            contributionSum(goal.contributions, now, goal.targetDate),
          )
        : null;
      return {
        name: goal.name,
        target: goal.targetAmount,
        date: goal.targetDate,
        projected: projected === null ? null : String(projected),
      };
    });
    return {
      free: String(onDate.steps.at(-1)?.free ?? onDate.freeOpen),
      low: String(low),
      savings: String(onDate.close),
      gaps: [...gaps].sort(),
      goals,
    };
  };
}

async function compare(ctx: WritePortfolioRequest, id: string, input: Prepayment, apply?: PrepaymentApply) {
  const { tx, userId, portfolioId } = ctx;
  const now = today(),
    through = horizon(now);
  const portfolio = await tx.portfolio.findUniqueOrThrow({
    where: { id: portfolioId },
    select: {
      minimum: true,
      types: typeQuery,
      operations: { ...operationQuery, orderBy: { position: 'asc' } },
      goals: { select: goalSelect, orderBy: { id: 'asc' } },
      envelopes: { orderBy: { id: 'asc' }, select: { id: true, categoryId: true, month: true, amount: true } },
    },
  });
  const accounts = portfolio.types.flatMap((type) =>
    type.accounts.map((a) => coreAccount(a, type.base, type.rules)),
  );
  const loan = accounts.find((a) => a.id === id && !a.archivedOn && a.base === 'LOAN');
  const source = (value: string) =>
    accounts.find(
      (a) => a.id === value && !a.archivedOn && !['LOAN', 'RECEIVABLE', 'BROKERAGE', 'CREDIT'].includes(a.base),
    );
  if (!loan || !source(input.sourceId)) throw new NotFoundException();
  const plan = await tx.loanPlan.findUnique({ where: { accountId: id } });
  const token = createHash('sha256')
    .update(
      JSON.stringify({ userId, id, portfolio, plan, input, now }, (_, v: unknown) =>
        typeof v === 'bigint' ? String(v) : v,
      ),
    )
    .digest('hex');
  if (apply && apply.token !== token) throw new ConflictException();
  const terms = loanDraftSchema.safeParse(plan?.terms).data;
  if (
    !plan ||
    !terms ||
    terms.mode === 'import' ||
    !source(plan.sourceId) ||
    input.date < now ||
    input.date > through ||
    input.date < loan.opening ||
    input.date < source(input.sourceId)!.opening
  )
    throw new BadRequestException();
  const rows = storedRows.parse(plan.rows);
  const keep = rows.filter((r) => r.due < input.date),
    future = rows.slice(keep.length);
  if (!future.length || future.some((r) => r.pinned || BigInt(r.fee))) throw new BadRequestException();
  const groups = new Set(future.map((r) => r.group));
  const removed = portfolio.operations.filter((o) => o.group && groups.has(o.group));
  if (removed.some((o) => o.closed || o.cancelled || o.payments.length)) throw new BadRequestException();
  const incoming = new Map(
    portfolio.operations.filter((o) => o.accountId === id && o.kind === 'TRANSFER_IN').map((o) => [o.group, o]),
  );
  const existing = portfolio.operations.map(coreOperation);
  const balance = ledger(accounts, existing, now).accounts.find((a) => a.id === id)!.balance;
  let outstanding = 0n;
  for (const row of rows) {
    const leg = incoming.get(row.group);
    if (row.due <= plan.through && (!leg || leg.amount !== BigInt(row.principal) || leg.due !== row.due))
      throw new BadRequestException();
    outstanding += leg ? progressOf(leg).outstanding : BigInt(row.principal);
  }
  if (
    outstanding + balance !== 0n ||
    [...incoming.values()].some(
      (o) => o.transfer === 'LOAN_PAYMENT' && progressOf(o).outstanding && !rows.some((r) => r.group === o.group),
    )
  )
    throw new BadRequestException();
  let options: ReturnType<typeof calculate>;
  try {
    options = calculate(terms, rows, input);
  } catch (e) {
    if (e instanceof RangeError) throw new BadRequestException();
    throw e;
  }
  const { extra } = options;
  const convert = (r: typeof extra): StoredRow => ({
    due: r.due,
    principal: String(r.principal),
    interest: String(r.interest),
    fee: '0',
    group: randomUUID(),
  });
  const regularSource = plan.sourceId;
  const upfront = { ...convert(extra), pinned: true, prepaymentSource: input.sourceId };
  function variant(strategy: 'payment' | 'term') {
    const regular = options[strategy].map(convert);
    const next = storedRows.parse([upfront, ...regular]);
    const insert = next
      .filter((r) => r.due <= through)
      .flatMap((r) => paymentLegs(portfolioId, id, regularSource, r, userId));
    return { regular, next, insert };
  }
  if (apply) {
    const { next, insert } = variant(apply.strategy);
    await tx.operation.deleteMany({ where: { portfolioId, id: { in: removed.map((o) => o.id) } } });
    await tx.operation.createMany({ data: insert });
    const data = { revision: plan.revision + 1, rows: [...keep, ...next] };
    await tx.loanPlan.update({ where: { accountId: id }, data: { ...data, through } });
    await tx.loanRevision.create({
      data: {
        ...data,
        accountId: id,
        sourceId: plan.sourceId,
        terms,
        reason: !extra.balance
          ? 'Полное досрочное погашение'
          : apply.strategy === 'term'
            ? 'Досрочное погашение · сокращение срока'
            : 'Досрочное погашение · уменьшение платежа',
      },
    });
    return;
  }
  const forecast = repaymentForecast(accounts, portfolio, now, through, input.date);
  const cost = (rows: StoredRow[]) => rows.reduce((sum, r) => sum + BigInt(r.interest) + BigInt(r.fee), 0n);
  const previous = cost(future);
  function outcome(ops: Operation[], regular: StoredRow[], overpayment: bigint) {
    const first = regular[0];
    return {
      payment: first ? String(BigInt(first.principal) + BigInt(first.interest) + BigInt(first.fee)) : '0',
      count: regular.length,
      end: regular.at(-1)?.due ?? input.date,
      overpayment: String(overpayment),
      saving: String(previous - overpayment),
      ...forecast(ops),
    };
  }
  const position = portfolio.operations.at(-1)?.position ?? 0n;
  const unchanged = existing.filter((o) => !o.group || !groups.has(o.group));
  function simulate(strategy: 'payment' | 'term') {
    const { insert, regular, next } = variant(strategy);
    const ops = insert.map((l, i) =>
      coreOperation({ ...l, position: position + BigInt(i + 1), payments: [], closed: false }),
    );
    return outcome([...unchanged, ...ops], regular, cost(next));
  }
  throw new PortfolioRollback<PrepaymentReview>({
    token,
    through,
    minimum: String(portfolio.minimum),
    interest: String(extra.interest),
    total: String(extra.payment),
    before: outcome(existing, future, previous),
    term: simulate('term'),
    payment: simulate('payment'),
  });
}

@Controller('api/portfolios/:portfolioId/loans/:id/prepayment')
@UseGuards(AuthGuard)
export class LoanPrepaymentController {
  @Post('preview')
  @HttpCode(200)
  @PortfolioPreview()
  async preview(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    await compare(ctx, id, prepaymentSchema.parse(body));
  }
  @Post('apply')
  @HttpCode(204)
  @PortfolioWrite()
  async apply(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const data = prepaymentApplySchema.parse(body);
    const { amount, date, sourceId } = data;
    await compare(ctx, id, { date, sourceId, amount }, data);
    ctx.declareAudit({ category: 'portfolio', action: 'loan.prepayment', entityId: id });
  }
}
