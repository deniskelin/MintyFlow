export type Terms = {
  mode: 'MANUAL' | 'CYCLE' | 'FIRST';
  manual: { due: string; amount: string }[];
  start: string;
  cycle: number;
  grace: number;
  eligible: string[];
  strategy: 'GRACE' | 'MIN' | 'FULL' | 'FIXED' | 'PERCENT';
  minimum: string;
  rate: number;
  percent: number;
  fixed: string;
};
export type CreditEvent = { date: string; amount: bigint; kind: string; planned: boolean; target?: string };
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);
export const plusDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
export const portion = (amount: bigint, rate: number) => (amount * BigInt(rate) + 5000n) / 10000n;
export function obligations(t: Terms, opening: bigint, events: CreditEvent[], reconciled = false) {
  const bills: { due: string; amount: bigint; paid: bigint; covered: bigint }[] = [];
  const charge = (due: string, value: bigint) => {
    const found = bills.find((b) => b.due === due);
    if (found) found.amount += value;
    else {
      bills.push({ due, amount: value, paid: 0n, covered: 0n });
      bills.sort((a, b) => a.due.localeCompare(b.due));
    }
  };
  const manual = t.mode === 'MANUAL';
  if (manual || reconciled) for (const m of t.manual) charge(m.due, BigInt(m.amount));
  let first = '',
    credit = 0n;
  const stream = [...events].sort((a, b) => a.date.localeCompare(b.date));
  if (!manual && opening > 0n) stream.unshift({ date: t.start, kind: 'OPEN', amount: opening, planned: false });
  for (const e of stream) {
    if (e.kind === 'REPAY') {
      let left = e.amount;
      const order = e.target
        ? [...bills].sort((a, b) => Number(b.due === e.target) - Number(a.due === e.target))
        : bills;
      for (const bill of order) {
        if (e.planned && e.date > bill.due) continue;
        const take = min(left, bill.amount - bill.paid - (e.planned ? bill.covered : 0n));
        if (e.planned) bill.covered += take;
        else {
          bill.paid += take;
          bill.covered = min(bill.covered, bill.amount - bill.paid);
        }
        left -= take;
      }
      if (!e.planned) credit += left;
      if (!bills.some((b) => b.amount > b.paid)) first = '';
    } else if (!manual) {
      const amount = max(0n, e.amount - credit);
      credit = max(0n, credit - e.amount);
      if (!amount) continue;
      let due = e.date;
      if (e.kind === 'OPEN' || t.eligible.includes(e.kind)) {
        if (t.mode === 'CYCLE') {
          const n = Math.floor(daysBetween(t.start, e.date) / t.cycle);
          due = plusDays(t.start, (n + 1) * t.cycle - 1 + t.grace);
        } else {
          first ||= e.date;
          due = plusDays(first, t.grace - 1);
        }
      }
      charge(due, amount);
    }
  }
  let debt = bills.reduce((sum, b) => sum + b.amount - b.paid, 0n);
  return bills.map((b) => {
    const minimum = min(
      b.amount,
      reconciled && b.due === t.manual[0]?.due
        ? BigInt(t.minimum)
        : max(BigInt(t.minimum), portion(b.amount, t.rate)),
    );
    const targets = {
      GRACE: b.amount,
      MIN: minimum,
      FULL: debt + b.paid,
      FIXED: BigInt(t.fixed),
      PERCENT: portion(b.amount, t.percent),
    };
    const target = min(debt + b.paid, targets[t.strategy]);
    const remaining = max(0n, target - b.paid - b.covered);
    debt = max(0n, debt - b.covered - remaining);
    return { ...b, minimum, target, remaining };
  });
}
export type Limits = {
  start: string;
  cycle: number;
  period: 'MONTH' | 'CYCLE' | 'DAYS' | 'YEAR' | 'MANUAL' | 'ONCE';
  days: number;
  cap: string;
  feeRate: number;
  low: string;
  high: string;
  basis: 'EXCESS' | 'ALL';
  reset?: string;
  used?: string;
  applies: string[];
};
export type Draw = {
  group: string;
  destination: string;
  offset: number;
  date?: string;
  kind: 'FIXED' | 'FREE' | 'AVAILABLE' | 'PERCENT' | 'PAYMENT';
  value: string;
  condition: 'FULL' | 'ANY' | 'AMOUNT' | 'NONE';
  threshold: string;
  applyFee: boolean;
};
export function allowance(t: Limits, date: string, events: { date: string; amount: bigint }[]) {
  let start = t.start,
    next = '';
  if (t.period === 'MONTH' || t.period === 'YEAR') {
    const month = t.period === 'MONTH';
    start = month ? date.slice(0, 7) + '-01' : date.slice(0, 4) + '-01-01';
    const d = new Date(start);
    d.setUTCMonth(d.getUTCMonth() + (month ? 1 : 12));
    next = d.toISOString().slice(0, 10);
  } else if (t.period === 'CYCLE' || t.period === 'DAYS') {
    const period = t.period === 'CYCLE' ? t.cycle : t.days;
    start = plusDays(start, Math.floor(daysBetween(start, date) / period) * period);
    next = plusDays(start, period);
  }
  const reset = t.reset && t.reset >= start && t.reset <= date;
  const used = events
    .filter((e) => e.date >= start && e.date <= date && (!reset || e.date > t.reset!))
    .reduce((s, e) => s + e.amount, reset ? BigInt(t.used ?? '0') : 0n);
  return { used, free: max(0n, BigInt(t.cap) - used), next };
}
export function drawPlan(
  t: Limits,
  d: Draw,
  p: { due: string; amount: bigint; paid: bigint; planned: bigint; available: bigint; free: bigint },
) {
  const date = d.date || plusDays(p.due, d.offset);
  const paid = p.paid + (date >= p.due ? p.planned : 0n);
  const threshold =
    d.condition === 'FULL'
      ? p.amount
      : d.condition === 'ANY'
        ? 1n
        : d.condition === 'AMOUNT'
          ? BigInt(d.threshold)
          : 0n;
  const available = max(0n, p.available);
  const value =
    d.kind === 'FREE'
      ? min(available, p.free)
      : d.kind === 'AVAILABLE'
        ? available
        : d.kind === 'PERCENT'
          ? portion(available, Number(d.value))
          : d.kind === 'PAYMENT'
            ? p.amount
            : BigInt(d.value);
  let fee = 0n;
  if (d.applyFee && value > p.free) {
    fee = max(BigInt(t.low), portion(t.basis === 'ALL' ? value : value - p.free, t.feeRate));
    if (BigInt(t.high)) fee = min(BigInt(t.high), fee);
  }
  return { date, value, blocked: paid < threshold || !value || value + fee > available, fee };
}
type Outstanding = { due: string; amount: bigint; paid: bigint };
export function estimatedInterest(bills: Outstanding[], date: string, annual: number) {
  const units = bills.reduce(
    (sum, b) => sum + (b.amount - b.paid) * BigInt(Math.max(0, daysBetween(b.due, date))),
    0n,
  );
  return (units * BigInt(annual) + 1825000n) / 3650000n;
}
export function creditAlerts(
  bills: Outstanding[],
  date: string,
  payment: string,
  reminders: number[],
  grace: number[],
) {
  const alerts = new Set<string>();
  if (payment && reminders.includes(daysBetween(date, payment))) alerts.add('PAYMENT');
  for (const b of bills) {
    if (b.amount <= b.paid) continue;
    const left = daysBetween(date, b.due);
    if (left < 0) alerts.add('OVERDUE');
    if (grace.includes(left)) alerts.add('GRACE');
  }
  return [...alerts];
}
