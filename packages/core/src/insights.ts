import { kopeks, toDateOnly, plusDays, daysBetween } from './domain.js';
import { envelopeState, type Envelope } from './envelopes.js';

type Budget = Pick<Envelope, 'id' | 'categoryId' | 'deadline' | 'rollover'> & {
  amount: string;
  month: string;
  cap?: string | null | undefined;
};
type Fact = {
  id?: string;
  sourceId?: string | null;
  kind: string;
  actual: boolean;
  date: string;
  expense: string;
  categoryId: string | null;
  allocations: { categoryId: string | null; amount: string }[];
};
const shift = (date: string, n: number) => plusDays(toDateOnly(date), n);
const length = (from: string, to: string) => 1 + daysBetween(toDateOnly(from), toDateOnly(to));
const rounded = (value: bigint, count: bigint) => (value + count / 2n) / count;

export function spendingGuide(own: bigint, date: string, end: string, income?: string) {
  const through = income && income > date && income <= end ? shift(income, -1) : end;
  const days = length(date, through);
  const available = own > 0n ? own : 0n;
  return {
    through,
    days,
    daily: available / BigInt(days),
    weekly: (available * BigInt(Math.min(days, 7))) / BigInt(days),
  };
}

export function expenseInsights(
  rows: readonly Fact[],
  budgets: readonly Budget[],
  period: { from: string; to: string },
  date: string,
) {
  const { from } = period;
  const to = date < period.to ? date : period.to;
  const previousFrom = shift(from, -Math.max(0, length(from, to)));
  const previousTo = shift(from, -1);
  const first = new Date(from);
  first.setUTCMonth(first.getUTCMonth() - 3, 1);
  const historyFrom = first.toISOString().slice(0, 10);
  const historyTo = shift(from.slice(0, 7) + '-01', -1);
  const start = date.slice(0, 7) + '-01';
  const last = new Date(start);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const end = last.toISOString().slice(0, 10);
  const state = envelopeState(
    budgets.map((b) => {
      const month = toDateOnly(b.month + '-01');
      const stop = new Date(month);
      stop.setUTCMonth(stop.getUTCMonth() + 1, 0);
      return {
        ...b,
        from: month,
        to: toDateOnly(stop.toISOString().slice(0, 10)),
        cap: b.cap ? kopeks(BigInt(b.cap)) : undefined,
        amount: kopeks(BigInt(b.amount)),
      };
    }),
    [],
  );
  const totals = new Map<string | null, { current: bigint; previous: bigint; history: bigint }>();
  const monthly = new Map<string, { date: string; amount: bigint }[]>();
  const sources = new Map(rows.map((r) => [r.id, r.categoryId]));
  for (const r of rows) {
    if (!r.actual || r.date > date || !['EXPENSE', 'INTEREST', 'FEE', 'REFUND'].includes(r.kind)) continue;
    const categoryId = r.sourceId ? (sources.get(r.sourceId) ?? r.categoryId) : r.categoryId;
    const parts = r.allocations.length ? r.allocations : [{ categoryId, amount: r.expense }];
    for (const part of parts) {
      const id = part.categoryId;
      const amount = BigInt(part.amount);
      if (!amount) continue;
      if (id && budgets.length) {
        if (r.date < start) state.applyShares(r.date, [{ categoryId: id, amount: kopeks(amount) }]);
        else {
          const list = monthly.get(id) ?? [];
          list.push({ date: r.date, amount });
          monthly.set(id, list);
        }
      }
      if (r.kind === 'REFUND' || r.date > to) continue;
      const sums = totals.get(id) ?? { current: 0n, previous: 0n, history: 0n };
      if (r.date >= from) sums.current += amount;
      else if (r.date >= previousFrom) sums.previous += amount;
      if (r.date >= historyFrom && r.date <= historyTo) sums.history += amount;
      totals.set(id, sums);
    }
  }
  const changes = Array.from(totals, ([categoryId, s]) => ({
    categoryId,
    current: s.current,
    previous: s.previous,
    average: rounded(s.history, 3n),
    difference: s.current - s.previous,
  }))
    .filter((c) => c.current || c.previous)
    .sort((a, b) => Number(b.difference - a.difference));
  const available = new Map<string, bigint>();
  state.reserveAt(toDateOnly(start), available);
  const elapsed = BigInt(length(start, date));
  const pace = [];
  for (const [categoryId, budget] of available) {
    const events = monthly.get(categoryId);
    if (!budget || !events || date < from || date > to) continue;
    let spent = 0n;
    let exhaustion: string | null = null;
    for (const event of events.sort((a, b) => a.date.localeCompare(b.date))) {
      spent += event.amount;
      if (spent < budget) exhaustion = null;
      else exhaustion ??= event.date;
    }
    if (spent <= 0n) continue;
    const projected = spent * BigInt(length(start, end));
    const forecast = rounded(projected, elapsed);
    if (!exhaustion && projected >= budget * elapsed)
      exhaustion = shift(start, Number((budget * elapsed - 1n) / spent));
    pace.push({ categoryId, budget, spent, forecast, exhaustion });
  }
  return { from, to, previousFrom, previousTo, historyFrom, historyTo, changes, start, end, pace };
}
