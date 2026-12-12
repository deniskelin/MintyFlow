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
