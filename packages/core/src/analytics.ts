import { kopeks, type DateOnly, type Kopeks } from './domain.js';

type Line = { kind: string; transfer?: string | null; amount: Kopeks; date: DateOnly };
function ratio(value: bigint, base: bigint, scale = 10000n): bigint | null {
  if (!base) return null;
  if (base < 0n) return ratio(-value, -base, scale);
  return (value * scale + (value < 0n ? -base : base) / 2n) / base;
}
export function comparePlan(plan: Kopeks, fact: Kopeks, income: boolean) {
  return { diff: kopeks(income ? fact - plan : plan - fact), percent: ratio(fact, plan) };
}
export function financialStats(rows: Line[], from: DateOnly, to: DateOnly, savings: Kopeks) {
  const first = new Date(from),
    last = new Date(to);
  if (first.getUTCDate() !== 1) first.setUTCMonth(first.getUTCMonth() + 1, 1);
  last.setUTCDate(last.getUTCDate() + 1);
  last.setUTCDate(1);
  const months = (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth();
  const begin = first.toISOString().slice(0, 10),
    end = last.toISOString().slice(0, 10);
  let income = 0n,
    expense = 0n,
    cost = 0n,
    principal = 0n,
    adjustments = 0n,
    full = 0n;
  for (const { kind, amount, transfer, date } of rows) {
    if (date < from || date > to) continue;
    if (kind === 'INCOME') income += amount;
    if (kind === 'ADJUST_UP') adjustments += amount;
    if (kind === 'ADJUST_DOWN') adjustments -= amount;
    if (kind === 'TRANSFER_OUT' && (transfer === 'REPAY' || transfer === 'LOAN_PAYMENT')) principal += amount;
    const charge = kind === 'FEE' || kind === 'INTEREST';
    if (charge && transfer !== 'TRANSFER') cost += amount;
    const raw: bigint = amount;
    const spending = charge || kind === 'EXPENSE' ? raw : kind === 'REFUND' ? -raw : 0n;
    expense += spending;
    if (date >= begin && date < end) full += spending;
  }
  const service = principal + cost,
    flow = income - expense;
  const average = months > 0 ? ratio(full, BigInt(months), 1n) : null;
  const runway = months > 0 && full > 0n ? ratio(savings * BigInt(months), full, 100n) : null;
  return {
    income: kopeks(income),
    expense: kopeks(expense),
    cost: kopeks(cost),
    service: kopeks(service),
    flow: kopeks(flow),
    adjustments: kopeks(adjustments),
    rate: ratio(flow, income),
    load: ratio(service, income),
    average: average === null ? null : kopeks(average),
    runway: runway === null ? null : kopeks(runway),
  };
}
