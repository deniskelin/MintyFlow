export * from './working-period.js';
import {
  add,
  kopeks,
  max,
  neg,
  sub,
  toDateOnly,
  ZERO,
  type AccountId,
  type DateOnly,
  type Kopeks,
  type OperationId,
} from './domain.js';

export * from './domain.js';
export * from './recurrence.js';
export * from './read-model.js';
export * from './calendar.js';
export * from './loan.js';
export * from './loan-pay.js';
export * from './credit.js';
export * from './scenario.js';
export * from './scenario-template.js';
export * from './envelopes.js';
export * from './purchase-check.js';
export * from './gap-repair.js';
export * from './goal-schedule.js';
import { envelopeState, type Envelope } from './envelopes.js';

export const defaults = {
  CASH: [true, false, true],
  DEBIT: [true, false, true],
  CREDIT: [false, false, true],
  SAVINGS: [false, true, true],
  BROKERAGE: [false, true, true],
  DEPOSIT: [false, true, true],
  OTHER: [true, false, true],
  LOAN: [false, false, true],
  RECEIVABLE: [false, false, true],
} as const;
export type Base = keyof typeof defaults;
export type Flags = { free: boolean; savings: boolean; net: boolean };
export type CreditMode = 'OWN' | 'LIMIT' | 'BALANCE';
export type Rule = {
  since: DateOnly;
  free: boolean | null;
  savings: boolean | null;
  net: boolean | null;
  creditMode?: CreditMode;
};
export type Account = {
  archivedOn?: DateOnly | null;
  base: Base;
  opening: DateOnly;
  balance: Kopeks;
  limit: Kopeks;
  typeRules: Rule[];
  rules: Rule[];
};
export const operationKinds = [
  'INCOME',
  'EXPENSE',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'FEE',
  'INTEREST',
  'REFUND',
  'ADJUST_UP',
  'ADJUST_DOWN',
] as const;
export type OperationKind = (typeof operationKinds)[number];

function kindRank(kind: string) {
  return operationKinds.indexOf(kind as OperationKind);
}
export type Operation = {
  id: OperationId;
  position: bigint;
  kind: OperationKind;
  group?: string | null;
  cancelled?: boolean;
  due: DateOnly;
  amount: Kopeks;
  accountId: AccountId | null;
  closed: boolean;
  payments: Payment[];
  categoryId?: string | null;
  sourceId?: string | null;
  splits?: { categoryId: string; amount: Kopeks }[];
};
export type Payment = {
  id?: string | null;
  accountId: AccountId | null;
  date: DateOnly;
  amount: Kopeks;
  batch?: string | null;
};

export function effective<T extends { since: DateOnly }>(rules: T[], date: DateOnly) {
  return rules.reduce<T | undefined>(
    (last, next) => (next.since <= date && (!last || last.since < next.since) ? next : last),
    undefined,
  );
}
export function flagsAt(base: Base, typeRules: Rule[], rules: Rule[], date: DateOnly): Flags {
  const [free, savings, net] = defaults[base];
  const type = effective(typeRules, date);
  const account = effective(rules, date);
  return {
    free: base === 'RECEIVABLE' ? false : (account?.free ?? type?.free ?? free),
    savings: account?.savings ?? type?.savings ?? savings,
    net: account?.net ?? type?.net ?? net,
  };
}
export function totals(accounts: Account[], date: DateOnly) {
  const result = { free: ZERO, savings: ZERO, net: ZERO, borrowed: ZERO };
  for (const account of accounts) {
    if (account.opening > date || (account.archivedOn && account.archivedOn <= date)) continue;
    const { base, typeRules, rules, balance } = account;
    const flags = flagsAt(base, typeRules, rules, date);
    if (flags.free) {
      const mode = effective(rules, date)?.creditMode;
      if (base !== 'CREDIT' || mode === 'BALANCE') result.free = add(result.free, balance);
      else {
        const own = max(balance, ZERO);
        result.free = add(result.free, own);
        const remaining = sub(add(account.limit, balance), own);
        if (mode === 'LIMIT' && remaining > ZERO) result.borrowed = add(result.borrowed, remaining);
      }
    }
    if (flags.savings) result.savings = add(result.savings, balance);
    if (flags.net) result.net = add(result.net, balance);
  }
  return result;
}

export type LedgerAccount = Account & { id: AccountId; overdueIncome: boolean; overdueExpense: boolean };

export function progress(op: {
  amount: Kopeks;
  closed: boolean;
  cancelled?: boolean;
  payments: readonly { amount: Kopeks }[];
}) {
  let paid = ZERO;
  for (const payment of op.payments) paid = add(paid, payment.amount);
  const outstanding = op.closed || op.cancelled || paid >= op.amount ? ZERO : sub(op.amount, paid);
  return { paid, outstanding };
}

export function ledger<T extends LedgerAccount>(
  accounts: T[],
  operations: Operation[],
  asOf: DateOnly,
  today = asOf,
  envelopes: readonly Envelope[] = [],
) {
  const actual = new Map(accounts.map((a) => [a.id, { ...a }]));
  const forecast = new Map(accounts.map((a) => [a.id, { ...a }]));
  const envelope = envelopeState(envelopes, operations);
  let reservedAsOf = envelope.reserveAt(asOf);
  const events = operations.flatMap((op) => {
    const { paid, outstanding } = progress(op);
    const payments = op.payments.map((payment) => ({
      ...payment,
      id: payment.id ?? null,
      actual: true,
    }));
    if (outstanding)
      payments.push({ id: null, accountId: op.accountId, date: op.due, amount: outstanding, actual: false });
    return payments.map((p) => ({
      id: op.id,
      paymentId: p.id ?? null,
      position: op.position,
      group: op.group,
      batch: p.batch ?? null,
      paid,
      outstanding,
      kind: op.kind,
      actual: p.actual,
      accountId: p.accountId,
      date: p.date,
      at: p.actual || p.date >= today ? p.date : today,
      delta: signed(op.kind, p.amount),
    }));
  });
  events.sort(
    (a, b) =>
      a.at.localeCompare(b.at) ||
      Number(a.position > b.position) - Number(a.position < b.position) ||
      kindRank(a.kind) - kindRank(b.kind) ||
      (a.group ?? '').localeCompare(b.group ?? '') ||
      (a.batch ?? '').localeCompare(b.batch ?? '') ||
      Number(a.actual) - Number(b.actual) ||
      (a.accountId ?? '').localeCompare(b.accountId ?? '') ||
      a.id.localeCompare(b.id) ||
      a.date.localeCompare(b.date) ||
      Number(a.delta > b.delta) - Number(a.delta < b.delta),
  );
  let unassigned = ZERO;
  const grouped = new Map<string, typeof events>();
  for (const [index, event] of events.entries()) {
    const key = event.group
      ? event.group + ':' + (event.batch ?? (event.actual ? 'paid' : 'planned'))
      : String(index);
    const batch = grouped.get(key);
    if (batch) batch.push(event);
    else grouped.set(key, [event]);
  }
  const rows = [...grouped.values()].map((parts) => {
    const event = (parts.find((part) => part.kind === 'TRANSFER_OUT') ??
      parts.find((part) => part.kind === 'TRANSFER_IN') ??
      parts[0])!;
    const { date, at, delta, accountId } = event;
    const account = accountId ? forecast.get(accountId) : undefined;
    const included =
      at === date ||
      (delta > ZERO && !event.group ? (account?.overdueIncome ?? false) : (account?.overdueExpense ?? true));
    for (const part of parts) {
      if (included) {
        if (part.accountId) {
          const target = forecast.get(part.accountId)!;
          target.balance = add(target.balance, part.delta);
        } else unassigned = add(unassigned, part.delta);
      }
      if (part.actual && part.accountId && part.date <= asOf) {
        const target = actual.get(part.accountId)!;
        target.balance = add(target.balance, part.delta);
      }
    }
    let expense = ZERO;
    for (const part of parts) {
      if (['EXPENSE', 'INTEREST', 'FEE', 'REFUND'].includes(part.kind)) expense = sub(expense, part.delta);
    }
    const income = event.kind === 'INCOME' ? event.delta : ZERO;
    const shortfalls: { accountId: AccountId; amount: Kopeks }[] = [];
    if (included) {
      const debits = new Set(parts.flatMap((p) => (p.delta < ZERO && p.accountId ? [p.accountId] : [])));
      for (const id of debits) {
        const a = forecast.get(id)!;
        const available = add(a.balance, a.base === 'CREDIT' ? a.limit : ZERO);
        if (a.base !== 'LOAN' && available < ZERO) shortfalls.push({ accountId: id, amount: neg(available) });
      }
      envelope.apply({ id: event.id, at, expense, included });
      if (at <= asOf) reservedAsOf = envelope.reserveAt(asOf);
    }
    return {
      ...event,
      shortfalls,
      parts,
      included,
      income,
      expense,
      free: sub(add(totals([...forecast.values()], at).free, unassigned), envelope.reserveAt(at)),
    };
  });
  return { accounts: [...actual.values()], rows, reserved: reservedAsOf };
}
export function signed(kind: OperationKind, amount: Kopeks): Kopeks {
  return kind === 'INCOME' || kind === 'TRANSFER_IN' || kind === 'REFUND' || kind === 'ADJUST_UP'
    ? amount
    : neg(amount);
}
export function feeAmount(principal: Kopeks, fixed: Kopeks, basisPoints: Kopeks): Kopeks {
  return kopeks(fixed + (principal * basisPoints + 5000n) / 10000n);
}

// Округляем накопленные доли. Разность соседних границ даёт точную сумму без потери копеек.
export function allocate(total: Kopeks, weights: Kopeks[]): Kopeks[] {
  let sum = 0n;
  for (const weight of weights) sum += weight;
  let cumulative = 0n,
    previous = 0n;
  return weights.map((weight) => {
    cumulative += weight;
    const boundary = (total * cumulative + (total < 0n ? -sum : sum) / 2n) / sum;
    const value = boundary - previous;
    previous = boundary;
    return kopeks(value);
  });
}

export function project(
  accounts: LedgerAccount[],
  operations: Operation[],
  start: DateOnly,
  months: number,
  today: DateOnly,
  metric = 'free',
  envelopes: readonly Envelope[] = [],
) {
  const end = new Date(start + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + months);
  const balances = new Map(accounts.map((a) => [a.id, { ...a }]));
  const rows = ledger(accounts, operations, start, today).rows.filter((row) => row.included);
  const envelope = envelopeState(envelopes, operations);
  const days = [];
  let index = 0,
    unassigned = ZERO;
  // В начале дня применяются открытие счетов и новые правила даже без платежей.
  function apply(row: (typeof rows)[number]) {
    for (const part of row.parts) {
      if (part.accountId) {
        const target = balances.get(part.accountId)!;
        target.balance = add(target.balance, part.delta);
      } else unassigned = add(unassigned, part.delta);
    }
    envelope.apply(row);
  }
  while (index < rows.length && rows[index]!.at < start) apply(rows[index++]!);
  for (let time = Date.parse(start); time < end.getTime(); time += 86400000) {
    const date = toDateOnly(new Date(time).toISOString().slice(0, 10));
    const active = [...balances.values()].filter(
      (a) => a.opening <= date && (!a.archivedOn || date < a.archivedOn),
    );
    function measure() {
      const totalsNow = totals(active, date);
      const free = sub(add(totalsNow.free, unassigned), envelope.reserveAt(date));
      const value =
        metric === 'free'
          ? free
          : metric === 'available'
            ? add(free, totalsNow.borrowed)
            : metric === 'net' || metric === 'savings'
              ? totalsNow[metric]
              : metric === 'debt'
                ? active.reduce(
                    (total, a) =>
                      a.balance < 0n && ['LOAN', 'CREDIT'].includes(a.base) ? sub(total, a.balance) : total,
                    ZERO,
                  )
                : (active.find((a) => a.id === metric)?.balance ?? ZERO);
      return { value, free };
    }
    const first = measure(),
      open = first.value;
    let freeLow = first.free,
      inflow = ZERO,
      outflow = ZERO;
    const steps = [];
    let close = open,
      low = open,
      income = ZERO,
      expense = ZERO;
    while (index < rows.length && rows[index]!.at === date) {
      const row = rows[index++]!;
      apply(row);
      income = add(income, row.income);
      expense = add(expense, row.expense);
      const { value, free } = measure();
      const change = sub(value, close);
      if (change > ZERO) inflow = add(inflow, change);
      else outflow = sub(outflow, change);
      if (free < freeLow) freeLow = free;
      close = value;
      steps.push({
        id: row.id,
        group: row.group,
        batch: row.batch,
        actual: row.actual,
        balance: close,
        free,
        change,
      });
      if (close < low) low = close;
    }
    days.push({
      date,
      open,
      low,
      close,
      income,
      expense,
      inflow,
      outflow,
      freeLow,
      freeOpen: first.free,
      steps,
      balances: Object.fromEntries(active.map((a) => [a.id, a.balance])) as Record<AccountId, Kopeks>,
    });
  }
  return days;
}

export function spendingRoom(
  inputs: LedgerAccount[],
  operations: Operation[],
  today: DateOnly,
  through: DateOnly,
  minimum: Kopeks,
  beforeIncome?: OperationId,
  envelopes: readonly Envelope[] = [],
) {
  // Остаток на текущий момент уже включает проведённые сегодня платежи.
  const { accounts, rows } = ledger(inputs, operations, today, today);
  const envelope = envelopeState(envelopes, operations);
  for (const row of rows) if (row.actual && row.date <= today) envelope.apply(row);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const future = rows.filter((r) => r.included && r.at <= through && (!r.actual || r.date > today));
  const start = totals(accounts, today);
  const reservedStart = envelope.reserveAt(today);
  let low = sub(start.free, reservedStart),
    lowDate = today,
    combined = sub(add(start.free, start.borrowed), reservedStart);
  let credit = false,
    unassigned = ZERO,
    index = 0;
  function observe(date: DateOnly) {
    const total = totals(accounts, date);
    const free = sub(add(total.free, unassigned), envelope.reserveAt(date));
    if (free < low) {
      low = free;
      lowDate = date;
    }
    const withBorrowed = add(free, total.borrowed);
    if (withBorrowed < combined) combined = withBorrowed;
  }
  horizon: for (let time = Date.parse(today); time <= Date.parse(through); time += 86400000) {
    const date = toDateOnly(new Date(time).toISOString().slice(0, 10));
    credit ||= accounts.some(
      (a) =>
        a.base === 'CREDIT' &&
        a.opening <= date &&
        (!a.archivedOn || date < a.archivedOn) &&
        effective(a.rules, date)?.creditMode === 'LIMIT' &&
        flagsAt(a.base, a.typeRules, a.rules, date).free,
    );
    observe(date);
    while (index < future.length && future[index]!.at === date) {
      const row = future[index++]!;
      if (row.id === beforeIncome && !row.actual) break horizon;
      for (const part of row.parts) {
        if (part.accountId) {
          const target = byId.get(part.accountId)!;
          target.balance = add(target.balance, part.delta);
        } else unassigned = add(unassigned, part.delta);
      }
      envelope.apply(row);
      observe(date);
    }
  }
  const room = (value: Kopeks) => (value > minimum ? sub(value, minimum) : ZERO);
  return { own: room(low), withCredit: credit ? room(combined) : null, low, lowDate };
}
export * from './analytics.js';
export * from './loan-prepayment.js';
export * from './debt-strategies.js';
export * from './subscriptions.js';
export * from './portfolio-scope.js';
export * from './manual-hint.js';
export * from './insights.js';
export * from './currency';
