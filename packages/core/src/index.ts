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
    if (account.opening > date) continue;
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
type Payment = { accountId: string; date: string; amount: bigint };
type Operation = {
  id: string;
  position: bigint;
  kind: 'INCOME' | 'EXPENSE';
  due: string;
  amount: bigint;
  accountId: string | null;
  closed: boolean;
  payments: Payment[];
};

export function ledger<T extends LedgerAccount>(
  accounts: T[],
  operations: Operation[],
  asOf: string,
  today = asOf,
) {
  const actual = new Map(accounts.map((a) => [a.id, { ...a }]));
  const forecast = new Map(accounts.map((a) => [a.id, { ...a }]));
  const events = operations.flatMap((op) => {
    const payments = op.payments.map((payment) => ({
      ...payment,
      accountId: payment.accountId as string | null,
      actual: true,
    }));
    if (!op.closed) payments.push({ accountId: op.accountId, date: op.due, amount: op.amount, actual: false });
    return payments.map((p) => ({
      id: op.id,
      position: op.position,
      kind: op.kind,
      actual: p.actual,
      accountId: p.accountId,
      date: p.date,
      at: p.actual || p.date >= today ? p.date : today,
      delta: op.kind === 'INCOME' ? p.amount : -p.amount,
    }));
  });
  events.sort((a, b) => a.at.localeCompare(b.at) || Number(a.position - b.position));
  let unassigned = 0n;
  const rows = events.map((event) => {
    const { date, at, delta, accountId } = event;
    const account = accountId ? forecast.get(accountId) : undefined;
    const included =
      at === date || (delta > 0n ? (account?.overdueIncome ?? false) : (account?.overdueExpense ?? true));
    if (included) {
      if (account) account.balance += delta;
      else unassigned += delta;
    }
    if (event.actual && accountId && date <= asOf) actual.get(accountId)!.balance += delta;
    return { ...event, included, free: totals([...forecast.values()], at).free + unassigned };
  });
  return { accounts: [...actual.values()], rows };
}
