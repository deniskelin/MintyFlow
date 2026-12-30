import { fxSchema } from '@mintyflow/contracts';
import {
  currencyPosition,
  kopeks,
  ledger,
  project,
  rateAt,
  russianCalendar,
  scheduledDate,
  toDateOnly,
  workingDate,
} from '@mintyflow/core';
import { operationQuery, typeQuery } from './accounts.js';
import { coreAccount, coreOperation, progressOf } from './core-adapters.js';
import { CreditReport } from './credit/report.js';
import { coreEnvelopes, envelopeSelect } from './envelopes.js';
import type { Prisma } from './generated/prisma/client.js';
import type { CreditSource, PlanChange, PlanData, PlanItem, PlanSource } from './plan-signals.js';
import { StatementStore } from './storage/credit.js';
import { SeriesPlanStore } from './storage/series.js';
import { localDate } from './timezone.js';

type Tx = Prisma.TransactionClient;
export const planSignalSelect = {
  types: typeQuery,
  operations: operationQuery,
  envelopes: { select: envelopeSelect },
  calendarVersion: true,
  series: { select: { id: true, schedule: true, through: true, versions: true } },
} satisfies Prisma.PortfolioSelect;
type Plan = Prisma.PortfolioGetPayload<{ select: typeof planSignalSelect }>;
type Input = { portfolioId: string; userId: string; now: Date; timezone: string; version: number; cursor?: string };

// Читаем только изменившиеся поля. Числа из JSONB получаем как строки без потери точности.
async function planChanges(tx: Tx, { portfolioId, userId, cursor }: Input) {
  const latest = await tx.operationChange.findFirst({
    where: { operation: { portfolioId } },
    orderBy: { id: 'desc' },
    select: { id: true },
  });
  const next = String(latest?.id ?? 0n);
  const changes: PlanChange[] = [];
  if (cursor !== undefined && BigInt(cursor) < BigInt(next)) {
    const rows = await tx.$queryRaw<
      {
        id: string;
        operationId: string;
        own: boolean;
        amount: string | null;
        due: string | null;
        cancelled: boolean;
      }[]
    >`
 SELECT DISTINCT ON (c."operationId", f.field) c.id::text AS id, c."operationId",
 c."authorId" IS NOT DISTINCT FROM ${userId}::uuid AS own,
 CASE WHEN f.field='amount' THEN c.previous->>'amount' END AS amount,
 CASE WHEN f.field='due' THEN c.previous->>'due' END AS due,
 f.field='cancelled' AND c.current->>'cancelled'='true' AS cancelled
 FROM "OperationChange" c JOIN "Operation" o ON o.id=c."operationId"
 CROSS JOIN (VALUES ('amount'),('due'),('cancelled')) f(field)
 WHERE o."portfolioId"=${portfolioId}::uuid AND c.id>${BigInt(cursor)} AND c.id<=${BigInt(next)}
 AND c.current ? f.field
 ORDER BY c."operationId", f.field,c.id DESC`;
    for (const row of rows)
      changes.push({
        id: row.id,
        operationId: row.operationId,
        own: row.own,
        cancelled: row.cancelled,
        ...(row.amount !== null ? { previousAmount: BigInt(row.amount) } : {}),
        ...(row.due ? { previousDue: row.due } : {}),
      });
  }
  return { cursor: next, changes };
}

function seriesInfo(plan: Plan) {
  const counts = new Map<string, number>();
  const last = new Map<string, string>();
  for (const row of plan.operations) {
    if (!row.seriesId || !row.slot) continue;
    counts.set(row.seriesId, (counts.get(row.seriesId) ?? 0) + 1);
    if (!row.cancelled && row.slot > (last.get(row.seriesId) ?? '')) last.set(row.seriesId, row.slot);
  }
  const calendar = russianCalendar(plan.calendarVersion);
  const series = new Map(
    plan.series.map((row) => {
      const rule = SeriesPlanStore.decodeSchedule(row.schedule);
      const end = rule.unit === 'DATES' ? rule.dates.at(-1) : undefined;
      const finite = !!(
        (rule.count && (counts.get(row.id) ?? 0) >= rule.count) ||
        (rule.until && rule.until <= row.through) ||
        (end && end <= row.through) ||
        SeriesPlanStore.decodeVersions(row.versions).at(-1)?.stopped
      );
      return [row.id, { rule, finite }];
    }),
  );
  return (row: Plan['operations'][number]) => {
    const info = row.seriesId ? series.get(row.seriesId) : undefined;
    const result = {
      last: !!(row.seriesId && info?.finite && row.slot === last.get(row.seriesId)),
      shiftedFrom: null as string | null,
    };
    if (!info || row.manualDate || !row.slot || !row.scheduled) return result;
    const scheduled = toDateOnly(row.scheduled);
    if (
      workingDate(scheduled, info.rule, calendar).date !== scheduled &&
      scheduledDate(scheduled, row.slot, info.rule, calendar).date === row.due
    )
      result.shiftedFrom = scheduledDate(scheduled, row.slot, { ...info.rule, weekend: 'KEEP' }, calendar).date;
    return result;
  };
}

// Вызов внутри транзакции пересчёта после блокировки портфеля и проверки активного участника.
export async function preparePlanSignals(tx: Tx, input: Input, plan: Plan): Promise<PlanData> {
  const { portfolioId, version } = input;
  const day = localDate(input.now, input.timezone);
  const today = toDateOnly(day);
  const accounts = plan.types.flatMap((type) =>
    type.accounts.map((account) => coreAccount(account, type.base, type.rules)),
  );
  const byId = new Map(accounts.map((a) => [String(a.id), a]));
  const operations = plan.operations.map(coreOperation);
  const envelopes = coreEnvelopes(plan.envelopes);
  const forecast = project(accounts, operations, today, 2, today, 'free', envelopes).slice(0, 31);
  const free = forecast.map((d) => ({ date: d.date, amount: d.freeLow }));
  const balances: (PlanSource & { date: string })[] = [];
  const credits: CreditSource[] = [];
  const shortfalls = new Map<string, bigint>();
  const native = new Map<string, bigint>();
  const book = ledger(accounts, operations, today, today, envelopes);
  function collect(rows: typeof book.rows, currency: string) {
    for (const row of rows) {
      if (row.actual || !row.included) continue;
      for (const short of row.shortfalls) {
        if (byId.get(short.accountId)?.currency !== currency) continue;
        const debit = row.parts.find((p) => p.accountId === short.accountId && p.delta < 0n);
        if (debit) shortfalls.set(debit.id, short.amount);
      }
    }
  }
  collect(book.rows, 'RUB');
  for (const account of book.accounts) {
    const { id: accountId, currency } = account;
    if (account.archivedOn && account.archivedOn <= day) continue;
    if (account.base === 'CREDIT' && account.credit != null && !account.archivedOn) {
      const report = await CreditReport.report(tx, portfolioId, byId.get(accountId)!, today);
      const bill = report.bills.find((b) => BigInt(b.paid) < BigInt(b.amount));
      credits.push({
        accountId,
        limit: account.limit,
        minimum: BigInt(report.minimum),
        interest: BigInt(report.interest),
        debt: BigInt(report.debt),
        alerts: report.alerts,
        statement: StatementStore.latest(StatementStore.decode(account.statements))?.at ?? null,
        bill: bill ? { due: bill.due, remaining: BigInt(bill.amount) - BigInt(bill.paid) } : null,
      });
    }
    if (account.base === 'LOAN' || account.base === 'CREDIT') continue;
    let days = forecast;
    let actual = account.balance;
    if (currency !== 'RUB') {
      const fx = fxSchema.parse(account.fx);
      const rate = rateAt(fx.rates, currency, day);
      if (!rate) continue;
      actual = kopeks(
        currencyPosition(
          fx.entries.filter((entry) => entry.date <= day),
          rate,
        ).minor,
      );
      for (const plan of fx.plans ?? []) native.set(plan.id, BigInt(plan.minor));
      const plans = operations
        .filter((op) => op.accountId === accountId && native.has(op.id))
        .map((op) => ({ ...op, amount: kopeks(native.get(op.id)!) }));
      const original = [{ ...account, balance: actual }];
      days = project(original, plans, today, 2, today, accountId).slice(0, 31);
      collect(ledger(original, plans, today).rows, currency);
    }
    if (account.opening <= day) balances.push({ accountId, currency, date: day, amount: actual });
    for (const d of days) {
      const amount = d.balances[accountId];
      if (amount !== undefined) balances.push({ accountId, currency, date: d.date, amount });
    }
  }
  const series = seriesInfo(plan);
  const items: PlanItem[] = [];
  for (const row of plan.operations) {
    if (row.creditKey !== null || !['INCOME', 'EXPENSE', 'TRANSFER_OUT'].includes(row.kind)) continue;
    const { id, accountId, due, seriesId, cancelled } = row;
    const account = accountId ? byId.get(accountId) : undefined;
    if (accountId && (!account || (account.archivedOn && account.archivedOn <= day))) continue;
    const currency = account?.currency ?? 'RUB';
    if (currency !== 'RUB' && !native.has(id)) continue;
    const amount = native.get(id) ?? row.amount;
    const remaining = progressOf({ ...row, amount }).outstanding;
    const shortfall = shortfalls.get(id);
    items.push({
      id,
      accountId,
      currency,
      due,
      seriesId,
      cancelled,
      amount,
      remaining,
      income: row.kind === 'INCOME',
      ...series(row),
      categoryIds: [...(row.categoryId ? [row.categoryId] : []), ...row.splits.map((s) => s.categoryId)],
      ...(shortfall ? { shortfall } : {}),
    });
  }
  const history = await planChanges(tx, input);
  // Переоценка валютного плана меняет только рублёвую оценку.
  const foreign = new Set(native.keys());
  const changes = history.changes.filter((c) => c.previousAmount === undefined || !foreign.has(c.operationId));
  return { portfolioId, version, day, items, balances, free, credits, cursor: history.cursor, changes };
}

export async function loadPlanSignals(tx: Tx, input: Input) {
  const { portfolioId: id, userId } = input;
  const plan = await tx.portfolio.findFirst({
    where: {
      id,
      purgeAt: null,
      archived: false,
      OR: [
        { owner: { id: userId, status: 'ACTIVE' } },
        { members: { some: { userId, user: { status: 'ACTIVE' } } } },
      ],
    },
    select: planSignalSelect,
  });
  return plan ? preparePlanSignals(tx, input, plan) : null;
}
