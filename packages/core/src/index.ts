export * from './recurrence.js';
export * from './calendar.js';
export * from './credit.js';
export const defaults = {
  CASH: [true, false, true],
  DEBIT: [true, false, true],
  CREDIT: [false, false, true],
  SAVINGS: [false, true, true],
  BROKERAGE: [false, true, true],
  DEPOSIT: [false, true, true],
  OTHER: [true, false, true],
  LOAN: [false, false, true],
} as const;
export type Base = keyof typeof defaults;
export type Flags = { free: boolean; savings: boolean; net: boolean };
export type Rule = {
  since: string;
  free: boolean | null;
  savings: boolean | null;
  net: boolean | null;
  creditMode?: 'OWN' | 'LIMIT' | 'BALANCE';
};
export type Account = {
  archivedOn?: string | null;
  base: Base;
  opening: string;
  balance: bigint;
  limit: bigint;
  typeRules: Rule[];
  rules: Rule[];
};
export function effective<T extends { since: string }>(rules: T[], date: string) {
  return rules.reduce<T | undefined>(
    (last, next) => (next.since <= date && (!last || last.since < next.since) ? next : last),
    undefined,
  );
}
export function flagsAt(base: Base, typeRules: Rule[], rules: Rule[], date: string): Flags {
  const [free, savings, net] = defaults[base];
  const type = effective(typeRules, date);
  const account = effective(rules, date);
  return {
    free: account?.free ?? type?.free ?? free,
    savings: account?.savings ?? type?.savings ?? savings,
    net: account?.net ?? type?.net ?? net,
  };
}
export function totals(accounts: Account[], date: string) {
  const sum = { free: 0n, savings: 0n, net: 0n, borrowed: 0n };
  for (const account of accounts) {
    if (account.opening > date || (account.archivedOn && account.archivedOn <= date)) continue;
    const { base, typeRules, rules, balance } = account;
    const flags = flagsAt(base, typeRules, rules, date);
    if (flags.free) {
      const mode = effective(rules, date)?.creditMode;
      if (base !== 'CREDIT' || mode === 'BALANCE') sum.free += balance;
      else {
        const own = balance > 0n ? balance : 0n;
        sum.free += own;
        const remaining = account.limit + balance - own;
        if (mode === 'LIMIT' && remaining > 0n) sum.borrowed += remaining;
      }
    }
    if (flags.savings) sum.savings += balance;
    if (flags.net) sum.net += balance;
  }
  return sum;
}

type LedgerAccount = Account & { id: string; overdueIncome: boolean; overdueExpense: boolean };
type Payment = { accountId: string; date: string; amount: bigint; batch?: string | null };
type Operation = {
  id: string;
  position: bigint;
  kind:
    | 'INCOME'
    | 'EXPENSE'
    | 'TRANSFER_IN'
    | 'TRANSFER_OUT'
    | 'FEE'
    | 'INTEREST'
    | 'REFUND'
    | 'ADJUST_UP'
    | 'ADJUST_DOWN';
  group?: string | null;
  cancelled?: boolean;
  due: string;
  amount: bigint;
  accountId: string | null;
  closed: boolean;
  payments: Payment[];
};

export function progress(op: Pick<Operation, 'amount' | 'closed' | 'cancelled' | 'payments'>) {
  const paid = op.payments.reduce((sum, p) => sum + p.amount, 0n);
  const outstanding = op.closed || op.cancelled || paid >= op.amount ? 0n : op.amount - paid;
  return { paid, outstanding };
}

export function ledger<T extends LedgerAccount>(
  accounts: T[],
  operations: Operation[],
  asOf: string,
  today = asOf,
) {
  const actual = new Map(accounts.map((a) => [a.id, { ...a }]));
  const forecast = new Map(accounts.map((a) => [a.id, { ...a }]));
  const events = operations.flatMap((op) => {
    const { paid, outstanding } = progress(op);
    const payments = op.payments.map((payment) => ({
      ...payment,
      accountId: payment.accountId as string | null,
      actual: true,
    }));
    if (outstanding) payments.push({ accountId: op.accountId, date: op.due, amount: outstanding, actual: false });
    return payments.map((p) => ({
      id: op.id,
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
  events.sort((a, b) => a.at.localeCompare(b.at) || Number(a.position - b.position));
  let unassigned = 0n;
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
    const event =
      parts.find((part) => part.kind === 'TRANSFER_OUT') ??
      parts.find((part) => part.kind === 'TRANSFER_IN') ??
      parts[0];
    const { date, at, delta, accountId } = event;
    const account = accountId ? forecast.get(accountId) : undefined;
    const included =
      at === date ||
      (delta > 0n && !event.group ? (account?.overdueIncome ?? false) : (account?.overdueExpense ?? true));
    for (const part of parts) {
      if (included) {
        if (part.accountId) forecast.get(part.accountId)!.balance += part.delta;
        else unassigned += part.delta;
      }
      if (part.actual && part.accountId && part.date <= asOf) actual.get(part.accountId)!.balance += part.delta;
    }
    const expense = parts.reduce(
      (sum, p) => (['EXPENSE', 'INTEREST', 'FEE', 'REFUND'].includes(p.kind) ? sum - p.delta : sum),
      0n,
    );
    const income = event.kind === 'INCOME' ? event.delta : 0n;
    const shortfalls: { accountId: string; amount: bigint }[] = [];
    if (included) {
      const debits = new Set(parts.flatMap((p) => (p.delta < 0n && p.accountId ? [p.accountId] : [])));
      for (const id of debits) {
        const a = forecast.get(id)!;
        const available = a.balance + (a.base === 'CREDIT' ? a.limit : 0n);
        if (a.base !== 'LOAN' && available < 0n) shortfalls.push({ accountId: id, amount: -available });
      }
    }
    return {
      ...event,
      shortfalls,
      parts,
      included,
      income,
      expense,
      free: totals([...forecast.values()], at).free + unassigned,
    };
  });
  return { accounts: [...actual.values()], rows };
}
export function signed(kind: Operation['kind'], amount: bigint) {
  return kind === 'INCOME' || kind === 'TRANSFER_IN' || kind === 'REFUND' || kind === 'ADJUST_UP'
    ? amount
    : -amount;
}
export function feeAmount(principal: bigint, fixed: bigint, basisPoints: bigint) {
  return fixed + (principal * basisPoints + 5000n) / 10000n;
}

// Округляем накопленные доли. Разность соседних границ даёт точную сумму без потери копеек.
export function allocate(total: bigint, weights: bigint[]) {
  const sum = weights.reduce((a, b) => a + b, 0n);
  let cumulative = 0n,
    previous = 0n;
  return weights.map((weight) => {
    cumulative += weight;
    const boundary = (total * cumulative + (total < 0n ? -sum : sum) / 2n) / sum;
    const value = boundary - previous;
    previous = boundary;
    return value;
  });
}

export function project(
  accounts: LedgerAccount[],
  operations: Operation[],
  start: string,
  months: number,
  today: string,
  metric = 'free',
) {
  const end = new Date(start + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + months);
  const balances = new Map(accounts.map((a) => [a.id, { ...a }]));
  const rows = ledger(accounts, operations, start, today).rows.filter((row) => row.included);
  const days = [];
  let index = 0,
    unassigned = 0n;
  // В начале дня применяются открытие счетов и новые правила даже без платежей.
  function apply(row: (typeof rows)[number]) {
    for (const part of row.parts) {
      if (part.accountId) balances.get(part.accountId)!.balance += part.delta;
      else unassigned += part.delta;
    }
  }
  while (index < rows.length && rows[index].at < start) apply(rows[index++]);
  for (let time = Date.parse(start); time < end.getTime(); time += 86400000) {
    const date = new Date(time).toISOString().slice(0, 10);
    const active = [...balances.values()].filter(
      (a) => a.opening <= date && (!a.archivedOn || date < a.archivedOn),
    );
    function measure() {
      const totalsNow = totals(active, date);
      const free = totalsNow.free + unassigned;
      const value =
        metric === 'free'
          ? free
          : metric === 'available'
            ? free + totalsNow.borrowed
            : metric === 'net' || metric === 'savings'
              ? totalsNow[metric]
              : metric === 'debt'
                ? active.reduce(
                    (sum, a) => sum + (a.balance < 0n && ['LOAN', 'CREDIT'].includes(a.base) ? -a.balance : 0n),
                    0n,
                  )
                : (active.find((a) => a.id === metric)?.balance ?? 0n);
      return { value, free };
    }
    const first = measure(),
      open = first.value;
    let freeLow = first.free,
      inflow = 0n,
      outflow = 0n;
    const steps = [];
    let close = open,
      low = open,
      income = 0n,
      expense = 0n;
    while (index < rows.length && rows[index].at === date) {
      const row = rows[index++];
      apply(row);
      income += row.income;
      expense += row.expense;
      const { value, free } = measure();
      const change = value - close;
      if (change > 0n) inflow += change;
      else outflow -= change;
      if (free < freeLow) freeLow = free;
      close = value;
      steps.push({ id: row.id, batch: row.batch, actual: row.actual, balance: close, free, change });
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
      balances: Object.fromEntries(active.map((a) => [a.id, a.balance])),
    });
  }
  return days;
}

export function spendingRoom(
  inputs: LedgerAccount[],
  operations: Operation[],
  today: string,
  through: string,
  minimum: bigint,
  beforeIncome?: string,
) {
  // Остаток на текущий момент уже включает проведённые сегодня платежи.
  const { accounts, rows } = ledger(inputs, operations, today, today);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const future = rows.filter((r) => r.included && r.at <= through && (!r.actual || r.date > today));
  const start = totals(accounts, today);
  let low = start.free,
    lowDate = today,
    combined = start.free + start.borrowed;
  let credit = false,
    unassigned = 0n,
    index = 0;
  function observe(date: string) {
    const sum = totals(accounts, date);
    const free = sum.free + unassigned;
    if (free < low) {
      low = free;
      lowDate = date;
    }
    if (free + sum.borrowed < combined) combined = free + sum.borrowed;
  }
  horizon: for (let time = Date.parse(today); time <= Date.parse(through); time += 86400000) {
    const date = new Date(time).toISOString().slice(0, 10);
    credit ||= accounts.some(
      (a) =>
        a.base === 'CREDIT' &&
        a.opening <= date &&
        (!a.archivedOn || date < a.archivedOn) &&
        effective(a.rules, date)?.creditMode === 'LIMIT' &&
        flagsAt(a.base, a.typeRules, a.rules, date).free,
    );
    observe(date);
    while (index < future.length && future[index].at === date) {
      const row = future[index++];
      if (row.id === beforeIncome && !row.actual) break horizon;
      for (const part of row.parts) {
        if (part.accountId) byId.get(part.accountId)!.balance += part.delta;
        else unassigned += part.delta;
      }
      observe(date);
    }
  }
  const room = (value: bigint) => (value > minimum ? value - minimum : 0n);
  return { own: room(low), withCredit: credit ? room(combined) : null, low, lowDate };
}
export * from './analytics';
