import { envelopeSelect } from './envelopes.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  debtInputSchema,
  debtApplySchema,
  loanDraftSchema,
  type DebtInput,
  type DebtApply,
  type DebtReview,
} from '@mintyflow/contracts';
import { allocateDebt, debtOrders, permutationLimit, ledger } from '@mintyflow/core';
import { AuthGuard } from './access.js';
import { operationQuery, typeQuery } from './accounts.js';
import { coreOperation, coreAccount, progressOf } from './core-adapters.js';
import { goalSelect } from './goals.js';
import { PortfolioPreview, Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { PortfolioRollback } from './portfolio-write.js';
import { paymentLegs, storedRows, type StoredRow } from './loan-projection.js';
import { preparePrepayment, repaymentForecast } from './loan-prepayment.js';
import { today, horizon } from './schedule.js';

const cost = (rows: StoredRow[]) => rows.reduce((s, r) => s + BigInt(r.interest) + BigInt(r.fee), 0n);
const total = (r: StoredRow) => BigInt(r.principal) + BigInt(r.interest) + BigInt(r.fee);

async function compare(ctx: WritePortfolioRequest, input: DebtInput, apply?: DebtApply) {
  const { tx, userId, portfolioId } = ctx;
  const now = today(),
    through = horizon(now);
  const portfolio = await tx.portfolio.findUniqueOrThrow({
    where: { id: portfolioId },
    select: {
      minimum: true,
      goals: { select: goalSelect, orderBy: { id: 'asc' } },
      types: typeQuery,
      operations: { ...operationQuery, orderBy: { position: 'asc' } },
      envelopes: { orderBy: { id: 'asc' }, select: envelopeSelect },
    },
  });
  const plans = await tx.loanPlan.findMany({
    where: { account: { archivedOn: null, type: { portfolioId } } },
    orderBy: { accountId: 'asc' },
  });
  const token = createHash('sha256')
    .update(
      JSON.stringify({ userId, portfolioId, portfolio, plans, input, now }, (_, v: unknown) =>
        typeof v === 'bigint' ? String(v) : v,
      ),
    )
    .digest('hex');
  if (apply && apply.token !== token) throw new ConflictException();
  const accounts = portfolio.types.flatMap((t) => t.accounts.map((a) => coreAccount(a, t.base, t.rules)));
  const source = (id: string) =>
    accounts.some(
      (a) =>
        a.id === id &&
        !a.archivedOn &&
        a.opening <= input.date &&
        !['LOAN', 'RECEIVABLE', 'BROKERAGE', 'CREDIT'].includes(a.base),
    );
  if (!source(input.sourceId) || input.date < now || input.date > through) throw new BadRequestException();
  const existing = portfolio.operations.map(coreOperation);
  const balances = ledger(accounts, existing, now).accounts;
  const excluded: DebtReview['excluded'] = [];
  const eligible = accounts.flatMap((a) => {
    if (a.archivedOn || !['LOAN', 'CREDIT'].includes(a.base)) return [];
    const balance = balances.find((b) => b.id === a.id)?.balance ?? 0n;
    if (balance >= 0n) return [];
    function skip(reason: DebtReview['excluded'][number]['reason']): never[] {
      excluded.push({ name: a.name, reason });
      return [];
    }
    if (a.base === 'CREDIT') return skip('card');
    const plan = plans.find((p) => p.accountId === a.id);
    const terms = loanDraftSchema.safeParse(plan?.terms).data;
    if (!plan || !terms || terms.mode === 'import' || !source(plan.sourceId)) return skip('missing');
    const rows = storedRows.parse(plan.rows);
    const keep = rows.filter((r) => r.due < input.date),
      future = rows.slice(keep.length);
    const first = future[0];
    if (!first || first.due === input.date) return skip('date');
    if (future.some((r) => r.pinned || r.penalty || BigInt(r.fee))) return skip('protected');
    const groups = new Set(future.map((r) => r.group));
    const removed = portfolio.operations.filter((o) => o.group && groups.has(o.group));
    const principal = future.reduce((s, r) => s + BigInt(r.principal), 0n);
    const incoming = portfolio.operations.filter(
      (o) => o.accountId === a.id && o.kind === 'TRANSFER_IN' && o.transfer === 'LOAN_PAYMENT',
    );
    if (
      principal + balance !== 0n ||
      removed.some((o) => o.closed || o.cancelled || o.payments.length) ||
      incoming.some((o) => progressOf(o).outstanding && (!o.group || !groups.has(o.group))) ||
      future.some(
        (r) =>
          r.due <= plan.through &&
          !incoming.some((o) => o.group === r.group && o.due === r.due && o.amount === BigInt(r.principal)),
      )
    )
      return skip('reconcile');
    try {
      const { annual, calculate } = preparePrepayment(terms, rows, input.date);
      const interest = calculate(principal).extra.interest;
      return [
        {
          id: a.id,
          name: a.name,
          plan,
          terms,
          keep,
          future,
          groups,
          removed,
          principal,
          interest,
          annual,
          installment: total(first),
          calculate,
        },
      ];
    } catch (e) {
      if (e instanceof RangeError || e instanceof BadRequestException) return skip('terms');
      throw e;
    }
  });
  const rank = new Map(input.order.map((id, i) => [id, i]));
  const manual = eligible.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));
  const orders = debtOrders(manual);
  type Loan = (typeof manual)[number];
  function replacement(debt: Loan, amount: bigint, relief: boolean) {
    if (!amount) return debt.future;
    const options = debt.calculate(amount);
    const convert = (r: typeof options.extra): StoredRow => ({
      group: randomUUID(),
      due: r.due,
      principal: String(r.principal),
      interest: String(r.interest),
      fee: '0',
    });
    const regular = relief ? options.payment : options.term;
    return storedRows.parse([
      { ...convert(options.extra), pinned: true, prepaymentSource: input.sourceId },
      ...regular.map(convert),
    ]);
  }
  const cache = new Map<string, StoredRow[]>();
  function scenario(order: Loan[], relief = false, budget = BigInt(input.amount)) {
    const changes = allocateDebt(order, budget).map(({ debt, amount }) => {
      const key = [debt.id, amount, relief].join('/');
      let rows = cache.get(key);
      if (!rows) {
        try {
          rows = replacement(debt, amount, relief);
        } catch (e) {
          if (e instanceof RangeError) throw new BadRequestException();
          throw e;
        }
        cache.set(key, rows);
      }
      return { debt, amount, rows };
    });
    return { changes, overpayment: changes.reduce((s, c) => s + cost(c.rows), 0n) };
  }
  const forecast = repaymentForecast(accounts, portfolio, now, through, input.date);
  function evaluate({ changes, overpayment }: ReturnType<typeof scenario>) {
    const changed = changes.filter((c) => c.amount);
    const remove = new Set(changed.flatMap((c) => [...c.debt.groups]));
    const insert = changed.flatMap(({ debt, rows }) =>
      rows
        .filter((r) => r.due <= through)
        .flatMap((r) => paymentLegs(portfolioId, debt.id, debt.plan.sourceId, r, userId)),
    );
    const position = portfolio.operations.at(-1)?.position ?? 0n;
    const ops = existing.filter((o) => !o.group || !remove.has(o.group));
    const added = insert.map((l, i) =>
      coreOperation({ ...l, position: position + BigInt(i + 1), payments: [], closed: false }),
    );
    const impact = forecast([...ops, ...added]);
    const debts = changes.map(({ debt, amount, rows }) => {
      const next = rows[amount ? 1 : 0];
      return {
        id: debt.id,
        name: debt.name,
        annual: debt.annual,
        principal: String(debt.principal),
        end: rows.at(-1)!.due,
        interest: String(amount ? debt.interest : 0n),
        upfront: String(amount ? total(rows[0]!) : 0n),
        next: String(next ? total(next) : 0n),
      };
    });
    const spent = debts.reduce((s, d) => s + BigInt(d.upfront), 0n);
    const rows = changes.flatMap((c) => c.rows);
    const result = {
      ...impact,
      debts,
      spent: String(spent),
      end:
        debts
          .map((d) => d.end)
          .sort()
          .at(-1) ?? null,
      overpayment: String(overpayment),
      payments: rows.length,
      total: String(rows.reduce((s, r) => s + total(r), 0n)),
    };
    return { changed, insert, result };
  }
  const minimum = orders.search
    .map((order) => scenario(order))
    .reduce((best, item) => (item.overpayment < best.overpayment ? item : best));
  const variants = {
    rate: scenario(orders.rate),
    small: scenario(orders.small),
    relief: scenario(orders.relief, true),
    minimum,
    manual: scenario(manual),
  };
  const reachable = (result: DebtReview['before']) => BigInt(result.spent) > 0n && !result.gaps.length;
  if (apply) {
    const { changed, insert, result } = evaluate(variants[apply.strategy]);
    if (!reachable(result)) throw new BadRequestException();
    await tx.operation.deleteMany({
      where: { portfolioId, id: { in: changed.flatMap((c) => c.debt.removed.map((o) => o.id)) } },
    });
    await tx.operation.createMany({ data: insert });
    for (const { debt, rows } of changed) {
      const data = { revision: debt.plan.revision + 1, rows: [...debt.keep, ...rows] };
      await tx.loanPlan.update({ where: { accountId: debt.id }, data: { ...data, through } });
      await tx.loanRevision.create({
        data: {
          ...data,
          accountId: debt.id,
          terms: debt.terms,
          sourceId: debt.plan.sourceId,
          reason: 'Стратегия досрочного погашения',
        },
      });
    }
    return;
  }
  const options = (['rate', 'small', 'relief', 'minimum', 'manual'] as const).map((strategy) => {
    const { result } = evaluate(variants[strategy]);
    return { ...result, strategy, reachable: reachable(result) };
  });
  throw new PortfolioRollback<DebtReview>({
    token,
    through,
    minimum: String(portfolio.minimum),
    sourceName: accounts.find((a) => a.id === input.sourceId)!.name,
    excluded,
    searched: manual.length ? orders.search.length : 0,
    limit: permutationLimit,
    before: evaluate(scenario(manual, false, 0n)).result,
    options,
  });
}

@Controller('api/portfolios/:portfolioId/debt-strategies')
@UseGuards(AuthGuard)
export class DebtStrategiesController {
  @Post('preview')
  @HttpCode(200)
  @PortfolioPreview()
  async preview(@Portfolio() ctx: WritePortfolioRequest, @Body() body: unknown) {
    await compare(ctx, debtInputSchema.parse(body));
  }
  @Post('apply')
  @HttpCode(204)
  @PortfolioWrite()
  async apply(@Portfolio() ctx: WritePortfolioRequest, @Body() body: unknown) {
    const data = debtApplySchema.parse(body);
    const { date, sourceId, amount, order } = data;
    await compare(ctx, debtInputSchema.parse({ date, sourceId, amount, order }), data);
    ctx.declareAudit({ category: 'portfolio', action: 'loan.debtStrategy', entityId: ctx.portfolioId });
  }
}
