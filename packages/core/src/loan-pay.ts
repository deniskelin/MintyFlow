type LoanLeg = {
  kind: string;
  amount: bigint;
  closed: boolean;
  cancelled?: boolean;
  payments: readonly { amount: bigint }[];
};
export function loanProgress(rows: readonly LoanLeg[]) {
  let paid = 0n,
    outstanding = 0n,
    amount = 0n;
  for (const leg of rows) {
    if (leg.kind === 'TRANSFER_IN') continue;
    const part = leg.payments.reduce((s, p) => s + p.amount, 0n);
    paid += part;
    amount += leg.amount;
    if (!leg.closed && !leg.cancelled && leg.amount > part) outstanding += leg.amount - part;
  }
  return { paid, outstanding, amount };
}
export type LoanParts = { principal: bigint; interest: bigint; fee: bigint };
export type LoanPriority = 'FEE' | 'INTEREST' | 'PRINCIPAL';
export function distributeLoan(debt: LoanParts, total: bigint, priority: LoanPriority = 'FEE', manual?: LoanParts) {
  const order: (keyof LoanParts)[] =
    priority === 'PRINCIPAL'
      ? ['principal', 'interest', 'fee']
      : priority === 'INTEREST'
        ? ['interest', 'fee', 'principal']
        : ['fee', 'interest', 'principal'];
  const parts: LoanParts = { principal: 0n, interest: 0n, fee: 0n };
  let rest = total;
  for (const key of order) {
    const n = manual ? manual[key] : rest < debt[key] ? rest : debt[key];
    if (n < 0n || n > debt[key]) throw new RangeError('allocation');
    parts[key] = n;
    rest -= n;
  }
  if (rest !== 0n || total <= 0n) throw new RangeError('payment');
  return parts;
}
export function lateCharge(days: number, flat?: bigint, daily?: bigint, confirmed?: bigint) {
  if (confirmed !== undefined) return confirmed;
  if (days <= 0 || (flat === undefined && daily === undefined)) return null;
  return (flat ?? 0n) + (daily ?? 0n) * BigInt(days);
}
