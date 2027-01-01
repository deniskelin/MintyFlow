import {
  ZERO,
  accountId,
  allocate,
  comparePlan,
  effective,
  financialStats,
  flagsAt,
  kopeks,
  ledger,
  loanProgress,
  operationId,
  operationKinds,
  project,
  progress,
  spendingRoom,
  toDateOnly,
  totals,
  type Base,
  type Envelope,
  type Operation as CoreOperation,
  type Rule,
} from './index.js';
import {
  purchaseCheck,
  type PurchaseBlocker,
  type PurchaseCheckResult,
  type PurchaseEvaluation,
  type PurchaseLimiting,
} from './purchase-check.js';

export type MoneyText = string | bigint;
export type ReadRule = {
  since: string;
  free: boolean | null;
  savings: boolean | null;
  net: boolean | null;
  creditMode?: 'OWN' | 'LIMIT' | 'BALANCE';
};
export type ReadBank = {
  id: string;
  name: string;
};
export type ReadAccount = {
  id: string;
  typeId: string;
  name: string;
  bank?: ReadBank | null;
  currency?: string;
  opening: string;
  balance: MoneyText;
  limit: MoneyText;
  overdueIncome?: boolean;
  overdueExpense?: boolean;
  forbidNegative?: boolean;
  archivedOn?: string | null;
  rules?: readonly ReadRule[];
  credit?: unknown;
  statements?: unknown;
  creditRevision?: number;
  createdAt?: unknown;
};
export type ReadType = {
  id: string;
  name: string | null;
  base: Base;
  color: string | null;
  icon: string | null;
  rules: readonly ReadRule[];
  accounts: readonly ReadAccount[];
};
export type ReadPayment = {
  id?: string;
  operationId?: string;
  accountId: string | null;
  authorId?: string | null;
  date: string;
  amount: MoneyText;
  batch?: string | null;
  createdAt?: unknown;
};
export type ReadSplit = {
  operationId?: string;
  categoryId: string;
  amount: MoneyText;
};
export type ReadEnvelope = {
  deadline?: string | null | undefined;
  rollover?: Envelope['rollover'];
  cap?: MoneyText | null | undefined;
  id: string;
  categoryId: string;
  from: string;
  to: string;
  amount: MoneyText;
};
export type ReadOperation = {
  id: string;
  portfolioId: string;
  goalId?: string | null;
  kind:
    | 'ADJUST_UP'
    | 'ADJUST_DOWN'
    | 'REFUND'
    | 'INCOME'
    | 'EXPENSE'
    | 'TRANSFER_IN'
    | 'TRANSFER_OUT'
    | 'INTEREST'
    | 'FEE';
  name: string;
  comment: string;
  categoryId: string | null;
  accountId: string | null;
  planned: string;
  due: string;
  amount: MoneyText;
  position: MoneyText;
  revision?: number;
  closed?: boolean;
  cancelled?: boolean;
  group?: string | null;
  transfer?: string | null;
  detached?: boolean;
  sourceId?: string | null;
  seriesId?: string | null;
  slot?: string | null;
  scheduled?: string | null;
  manualDate?: boolean;
  provisional?: boolean;
  exception?: boolean;
  suspended?: boolean;
  purgeAt?: unknown;
  creditKey?: string | null;
  creditTransfer?: boolean;
  loanPenalty?: string | null;
  authorId?: string | null;
  payerId?: string | null;
  tags?: readonly string[];
  initialPlan?: unknown;
  payments?: readonly ReadPayment[];
  splits?: readonly ReadSplit[];
};
export type ReadFlags = Record<'free' | 'savings' | 'net', boolean>;
export type ReadAccountView = {
  id: string;
  typeId: string;
  name: string;
  bank?: ReadBank | null;
  currency?: string;
  opening: string;
  balance: string;
  limit: string;
  archivedOn?: string | null;
  overdueIncome?: boolean;
  overdueExpense?: boolean;
  forbidNegative?: boolean;
  flags: ReadFlags;
  rule: Rule | undefined;
  credit?: unknown;
  statements?: unknown;
  creditRevision?: number;
  createdAt?: unknown;
};
export type ReadRow = {
  loanPenalty?: string;
  id: string;
  paymentId: string | null;
  position: string;
  revision: number;
  group: string | null;
  batch: string | null;
  paid: string;
  outstanding: string;
  kind: ReadOperation['kind'];
  actual: boolean;
  accountId: string | null;
  date: string;
  at: string;
  delta: string;
  included: boolean;
  free: string;
  income: string;
  expense: string;
  shortfalls: { accountId: string; amount: string }[];
  follows: string | null;
  seriesId: string | null;
  slot: string | null;
  scheduled: string | null;
  provisional: boolean;
  exception: boolean;
  tags: string[];
  allocations: { categoryId: string; amount: string }[];
  splits: { categoryId: string; amount: string }[];
  sourceId: string | null;
  cancelled: boolean;
  transfer: string | null;
  detached: boolean;
  parts: { kind: string; accountId: string | null; portfolioId: string; delta: string }[];
  portfolioId: string;
  planned: string;
  name: string;
  categoryId: string | null;
  comment: string;
  amount: string;
  payerId: string | null;
};
export type ReadTotals = Record<'free' | 'net' | 'savings' | 'borrowed', string>;
export type BalanceView = {
  cancelledTransfers: number;
  rows: ReadRow[];
  types: {
    id: string;
    name: string | null;
    base: Base;
    color: string | null;
    icon: string | null;
    flags: ReadFlags;
  }[];
  accounts: ReadAccountView[];
  totals: ReadTotals;
};

function big(value: MoneyText): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}

function kindRank(kind: string) {
  return operationKinds.indexOf(kind as (typeof operationKinds)[number]);
}

function normalizeRule(rule: ReadRule): Rule {
  return {
    since: toDateOnly(rule.since),
    free: rule.free ?? null,
    savings: rule.savings ?? null,
    net: rule.net ?? null,
    ...(rule.creditMode ? { creditMode: rule.creditMode } : {}),
  };
}

function normalizeEnvelopes(envelopes: readonly ReadEnvelope[] = []): Envelope[] {
  return envelopes.map((envelope) => ({
    id: envelope.id,
    deadline: envelope.deadline,
    rollover: envelope.rollover,
    cap: envelope.cap ? kopeks(big(envelope.cap)) : undefined,
    categoryId: envelope.categoryId,
    from: toDateOnly(envelope.from),
    to: toDateOnly(envelope.to),
    amount: kopeks(big(envelope.amount)),
  }));
}

function normalizeAccounts(types: readonly ReadType[]) {
  return types.flatMap((type) =>
    type.accounts.map((account) => ({
      ...account,
      id: accountId(account.id),
      base: type.base,
      archivedOn: account.archivedOn ? toDateOnly(account.archivedOn) : null,
      opening: toDateOnly(account.opening),
      balance: kopeks(big(account.balance)),
      limit: kopeks(big(account.limit)),
      typeRules: type.rules.map(normalizeRule),
      rules: (account.rules ?? []).map(normalizeRule),
      overdueIncome: account.overdueIncome ?? false,
      overdueExpense: account.overdueExpense ?? true,
    })),
  );
}

function normalizeOperations(operations: readonly ReadOperation[]): (ReadOperation & CoreOperation)[] {
  return operations.map((operation) => ({
    ...operation,
    id: operationId(operation.id),
    position: big(operation.position),
    due: toDateOnly(operation.due),
    amount: kopeks(big(operation.amount)),
    accountId: operation.accountId ? accountId(operation.accountId) : null,
    sourceId: operation.sourceId ? operationId(operation.sourceId) : null,
    closed: !!operation.closed,
    cancelled: !!operation.cancelled,
    tags: operation.tags ?? [],
    payments: (operation.payments ?? []).map((payment) => ({
      ...payment,
      accountId: payment.accountId ? accountId(payment.accountId) : null,
      date: toDateOnly(payment.date),
      amount: kopeks(big(payment.amount)),
      batch: payment.batch ?? null,
    })),
    splits: (operation.splits ?? []).map((split) => ({
      ...split,
      categoryId: split.categoryId,
      amount: kopeks(big(split.amount)),
    })),
  }));
}

export function balanceView(
  types: readonly ReadType[],
  date: string,
  operations: readonly ReadOperation[],
  today: string,
  envelopes: readonly ReadEnvelope[] = [],
): BalanceView {
  const dateOnly = toDateOnly(date);
  const todayOnly = toDateOnly(today);
  const inputs = normalizeAccounts(types);
  const normalized = normalizeOperations(operations);
  const { accounts, rows, reserved } = ledger(
    inputs,
    normalized,
    dateOnly,
    todayOnly,
    normalizeEnvelopes(envelopes),
  );
  const sum = totals(accounts, dateOnly);
  const byId = new Map(normalized.map((operation) => [operation.id, operation]));
  const loans = new Map<string, typeof normalized>();
  for (const op of normalized)
    if (op.group && op.transfer === 'LOAN_PAYMENT') {
      const list = loans.get(op.group) ?? [];
      list.push(op);
      loans.set(op.group, list);
    }
  return {
    cancelledTransfers: new Set(operations.filter((o) => o.group && o.cancelled).map((o) => o.group)).size,
    rows: rows.map((row) => {
      const group = row.group ? loans.get(row.group) : undefined;
      const outgoing = group?.find((l) => l.kind === 'TRANSFER_OUT');
      const loan = group && outgoing ? loanProgress(group) : undefined;
      const op = outgoing ?? byId.get(row.id)!;
      // Interest-only batches can omit both principal legs. Keep the transfer addressable.
      const parts = [...row.parts];
      for (const leg of group ?? [])
        if (
          (leg.kind === 'TRANSFER_IN' || leg.kind === 'TRANSFER_OUT') &&
          !parts.some((p) => p.kind === leg.kind)
        ) {
          parts.push({ ...row, id: leg.id, kind: leg.kind, accountId: leg.accountId, delta: ZERO });
        }
      parts.sort(
        (a, b) =>
          kindRank(a.kind) - kindRank(b.kind) ||
          (a.accountId ?? '').localeCompare(b.accountId ?? '') ||
          a.id.localeCompare(b.id) ||
          a.date.localeCompare(b.date) ||
          Number(a.delta > b.delta) - Number(a.delta < b.delta),
      );
      const { amount, portfolioId, planned, name, categoryId, comment, transfer, detached } = op;
      const direction = transfer === 'WITHDRAW' || transfer === 'LOAN_RECEIPT' ? 'TRANSFER_IN' : 'TRANSFER_OUT';
      const display = parts.find((part) => part.kind === direction) ?? row;
      const original = op.sourceId ? byId.get(operationId(op.sourceId))! : op;
      const amounts = allocate(
        kopeks(row.expense + row.income),
        (original.splits ?? []).map((split) => kopeks(big(split.amount))),
      );
      return {
        id: op.id,
        paymentId: row.paymentId ?? null,
        ...(outgoing?.loanPenalty != null ? { loanPenalty: outgoing.loanPenalty } : {}),
        position: String(row.position),
        revision: op.revision ?? 0,
        group: row.group ?? null,
        batch: row.batch ?? null,
        paid: String(loan?.paid ?? row.paid),
        outstanding: String(loan?.outstanding ?? row.outstanding),
        kind: op.kind,
        actual: row.actual,
        accountId: outgoing?.accountId ?? row.accountId,
        date: row.date,
        at: row.at,
        delta: String(loan ? display.delta - row.expense : display.delta),
        included: row.included,
        free: String(row.free),
        income: String(row.income),
        expense: String(row.expense),
        shortfalls: row.shortfalls.map((s) => ({ accountId: s.accountId, amount: String(s.amount) })),
        follows: op.creditKey?.split(':draw/')[1] ?? null,
        seriesId: op.seriesId ?? null,
        slot: op.slot ?? null,
        scheduled: op.scheduled ?? null,
        provisional: !row.actual && !!op.provisional,
        exception: !!op.exception,
        tags: [...(op.tags ?? [])],
        allocations: (original.splits ?? []).map((split, i) => ({
          categoryId: split.categoryId,
          amount: String(amounts[i]),
        })),
        splits: (original.splits ?? []).map((split) => ({
          categoryId: split.categoryId,
          amount: String(split.amount),
        })),
        sourceId: op.sourceId ?? null,
        cancelled: !!op.cancelled,
        transfer: transfer ?? null,
        detached: !!detached,
        parts: parts.map((part) => ({
          kind: part.kind,
          accountId: part.accountId,
          portfolioId: byId.get(part.id)!.portfolioId,
          delta: String(part.delta),
        })),
        portfolioId,
        planned,
        name,
        categoryId: categoryId ?? null,
        comment,
        amount: String(loan?.amount ?? amount),
        payerId: op.payerId ?? null,
      };
    }),
    types: types.map((type) => ({
      id: type.id,
      name: type.name,
      base: type.base,
      color: type.color,
      icon: type.icon,
      flags: flagsAt(type.base, type.rules.map(normalizeRule), [], dateOnly),
    })),
    accounts: accounts.map(({ rules, typeRules, balance, limit, ...account }) => ({
      ...account,
      balance: String(balance),
      limit: String(limit),
      flags: flagsAt(account.base, typeRules, rules, dateOnly),
      rule: effective(rules, dateOnly) ?? effective(rules, account.opening),
    })),
    totals: {
      free: String(sum.free - reserved),
      net: String(sum.net),
      savings: String(sum.savings),
      borrowed: String(sum.borrowed),
    },
  };
}

export function forecastReport(
  types: readonly ReadType[],
  operations: readonly ReadOperation[],
  start: string,
  months: number,
  today: string,
  metric = '',
  envelopes: readonly ReadEnvelope[] = [],
) {
  return project(
    normalizeAccounts(types),
    normalizeOperations(operations),
    toDateOnly(start),
    months,
    toDateOnly(today),
    metric || 'free',
    normalizeEnvelopes(envelopes),
  ).map(({ date, open, low, close, income, expense, steps, balances, freeLow, freeOpen, inflow, outflow }) => ({
    ...(metric
      ? {
          steps: steps.map((s) => ({
            ...s,
            balance: String(s.balance),
            free: String(s.free),
            change: String(s.change),
          })),
          balances: Object.fromEntries(Object.entries(balances).map(([key, value]) => [key, String(value)])),
          freeLow: String(freeLow),
          freeOpen: String(freeOpen),
          inflow: String(inflow),
          outflow: String(outflow),
        }
      : {}),
    date,
    open: String(open),
    low: String(low),
    close: String(close),
    income: String(income),
    expense: String(expense),
  }));
}

export function spendingRoomView(
  types: readonly ReadType[],
  operations: readonly ReadOperation[],
  today: string,
  through: string,
  minimum: MoneyText,
  before?: string,
  envelopes: readonly ReadEnvelope[] = [],
) {
  const result = spendingRoom(
    normalizeAccounts(types),
    normalizeOperations(operations),
    toDateOnly(today),
    toDateOnly(through),
    kopeks(big(minimum)),
    before ? operationId(before) : undefined,
    normalizeEnvelopes(envelopes),
  );
  return {
    own: String(result.own),
    withCredit: result.withCredit === null ? null : String(result.withCredit),
    low: String(result.low),
    lowDate: result.lowDate,
    minimum: String(minimum),
  };
}

function presentLimiting(limiting: PurchaseLimiting | null) {
  return limiting ? { ...limiting, amount: String(limiting.amount) } : null;
}

function presentBlocker(blocker: PurchaseBlocker) {
  return { ...blocker, amount: String(blocker.amount) };
}

function presentEvaluation(evaluation: PurchaseEvaluation | null) {
  if (!evaluation) return null;
  return {
    ...evaluation,
    balanceAfter: String(evaluation.balanceAfter),
    low: String(evaluation.low),
    accountLow: String(evaluation.accountLow),
    blockers: evaluation.blockers.map(presentBlocker),
    limiting: presentLimiting(evaluation.limiting),
  };
}

function presentPurchaseCheck(result: PurchaseCheckResult) {
  return {
    ...result,
    price: String(result.price),
    minimum: String(result.minimum),
    nearest: presentEvaluation(result.nearest),
    requested: presentEvaluation(result.requested),
    earlier: presentEvaluation(result.earlier),
    blockers: result.blockers.map(presentBlocker),
    limiting: presentLimiting(result.limiting),
  };
}

export function purchaseCheckView(
  types: readonly ReadType[],
  operations: readonly ReadOperation[],
  today: string,
  through: string,
  minimum: MoneyText,
  price: MoneyText,
  account: string,
  categoryId: string | null = null,
  date?: string,
  envelopes: readonly ReadEnvelope[] = [],
  before?: string,
) {
  const result = purchaseCheck({
    accounts: normalizeAccounts(types),
    operations: normalizeOperations(operations),
    envelopes: normalizeEnvelopes(envelopes),
    today: toDateOnly(today),
    through: toDateOnly(through),
    minimum: kopeks(big(minimum)),
    price: kopeks(big(price)),
    accountId: accountId(account),
    categoryId,
    ...(date === undefined ? {} : { date: toDateOnly(date) }),
    ...(before === undefined ? {} : { before: operationId(before) }),
  });
  return presentPurchaseCheck(result);
}

function planned(op: ReadOperation) {
  const value = op.initialPlan;
  if (!value || typeof value !== 'object') return null;
  const plan = value as { amount?: unknown; date?: unknown };
  if (typeof plan.amount !== 'string' || typeof plan.date !== 'string') return null;
  return { amount: plan.amount, date: plan.date };
}

function serialized<T>(value: T): T {
  const text = JSON.stringify(value, (_, item: unknown) => (typeof item === 'bigint' ? String(item) : item));
  const parsed = JSON.parse(text) as T;
  return parsed;
}

export function analyticsReport(
  portfolios: readonly {
    types: readonly ReadType[];
    operations: readonly ReadOperation[];
  }[],
  from: string,
  to: string,
  today: string,
  envelopes: readonly ReadEnvelope[] = [],
): unknown {
  const fromDate = toDateOnly(from);
  const toDate = toDateOnly(to);
  const todayDate = toDateOnly(today);
  const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  const months = monthIndex(toDate) - monthIndex(fromDate) + 1;
  const accounts = normalizeAccounts(portfolios.flatMap((portfolio) => portfolio.types));
  const operations = normalizeOperations(portfolios.flatMap((portfolio) => portfolio.operations));
  const normalizedEnvelopes = normalizeEnvelopes(envelopes);
  const byId = new Map(operations.map((operation) => [operation.id, operation]));
  const inPeriod = (date: string) => date >= fromDate && date <= toDate;
  const facts = operations.flatMap((operation) =>
    operation.payments
      .filter((payment) => inPeriod(payment.date))
      .map((payment) => ({
        amount: kopeks(big(payment.amount)),
        date: toDateOnly(payment.date),
        kind: operation.kind,
        transfer: operation.transfer ?? null,
      })),
  );
  const actual = operations.map((operation) => ({ ...operation, closed: true }));
  const final = ledger(accounts, actual, toDate, todayDate).accounts.filter(
    (account) => account.opening <= toDate && (!account.archivedOn || account.archivedOn > toDate),
  );
  const stats = financialStats(facts, fromDate, toDate, totals(final, toDate).savings);
  const assets = final.map(({ id, name, base, balance, limit }) => ({ id, name, base, balance, limit }));
  const start = toDateOnly(fromDate.slice(0, 7) + '-01');
  const trend = (metric: string) =>
    project(
      accounts,
      metric === 'free' ? operations : actual,
      start,
      months,
      todayDate,
      metric,
      normalizedEnvelopes,
    )
      .filter((day) => inPeriod(day.date))
      .map((day) => ({ date: day.date, close: day.close }));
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
  const outgoing = new Set(operations.filter((operation) => operation.kind === 'TRANSFER_OUT').map((o) => o.group));
  const lines = [];
  for (const operation of operations) {
    if (operation.group && operation.kind === 'TRANSFER_IN' && outgoing.has(operation.group)) continue;
    const initial = planned(operation);
    const source = operation.sourceId ? (byId.get(operationId(operation.sourceId)) ?? operation) : operation;
    const remaining = progress(operation).outstanding;
    const payments = operation.payments
      .filter((payment) => inPeriod(payment.date))
      .map(({ date, accountId, amount }) => ({ date, accountId, amount }));
    if (!payments.length && !(initial && inPeriod(initial.date)) && !(remaining && inPeriod(operation.due)))
      continue;
    const fact = kopeks(payments.reduce((sum, payment) => sum + big(payment.amount), 0n));
    const plan = initial && inPeriod(initial.date) ? kopeks(BigInt(initial.amount)) : ZERO;
    const current = inPeriod(operation.due) ? remaining : ZERO;
    const split = allocate(
      fact,
      (source.splits ?? []).map((item) => kopeks(big(item.amount))),
    );
    const categories = (source.splits ?? []).length
      ? (source.splits ?? []).map((item, i) => ({ categoryId: item.categoryId, amount: split[i] }))
      : [{ categoryId: source.categoryId, amount: fact }];
    const comparison = comparePlan(
      plan,
      fact,
      operation.kind === 'INCOME' || operation.kind === 'REFUND' || operation.kind === 'ADJUST_UP',
    );
    lines.push({
      id: operation.id,
      name: operation.name,
      kind: operation.kind,
      transfer: operation.transfer ?? null,
      accountId: operation.accountId,
      initial,
      due: operation.due,
      remaining: current,
      plan,
      fact,
      payments,
      ...comparison,
      categories,
      tags: source.tags ?? [],
      cancelled: !!operation.cancelled,
      overdue: remaining > ZERO && operation.due < todayDate,
    });
  }
  return serialized({ stats, assets, timeline, lines });
}
