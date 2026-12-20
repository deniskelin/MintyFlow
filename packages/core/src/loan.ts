import { workingDate, type Schedule } from './recurrence.js';
import { daysBetween, kopeks, parseDateOnly, type DateOnly, type Kopeks } from './domain.js';
/** Rates are annual basis points. Principal and payments use integer kopeks. */
export type LoanContract = {
  rounding?: 'HALF_UP' | 'DOWN';
  principal: Kopeks;
  start: DateOnly;
  annual: number;
  rates?: readonly { from: DateOnly; annual: number }[];
  basis?: 360 | 365 | 'ACTUAL';
  weekend?: Schedule['weekend'];
} & (
  | { method: 'ANNUITY' | 'DIFFERENTIAL'; firstDue: DateOnly; months: number }
  | { method: 'BULLET'; maturity: DateOnly }
  | { method: 'CUSTOM'; rows: readonly { scheduled: DateOnly; principal: Kopeks }[] }
);

function monthly(first: DateOnly, i: number) {
  const d = new Date(parseDateOnly(first));
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + i + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return parseDateOnly(d.toISOString().slice(0, 10));
}

function round(value: bigint, divisor: bigint) {
  return kopeks((value + divisor / 2n) / divisor);
}
// Accrue over [from, until). The common denominator avoids rounding at rate/year boundaries.
function factor(c: LoanContract, from: DateOnly, until: DateOnly) {
  const base = c.basis === 'ACTUAL' ? 365 * 366 : (c.basis ?? 365);
  let annual = c.annual,
    rate = 0n;
  function accrue(end: DateOnly) {
    while (from < end) {
      const next = String(Number(from.slice(0, 4)) + 1).padStart(4, '0') + '-01-01';
      const stop = next.length === 10 && next < end ? parseDateOnly(next) : end;
      const leap = new Date(from.slice(0, 4) + '-02-29').getUTCMonth() === 1;
      const days = c.basis === 'ACTUAL' ? (leap ? 366 : 365) : base;
      rate += BigInt(daysBetween(from, stop)) * BigInt(annual) * BigInt(base / days);
      from = stop;
    }
  }
  for (const change of c.rates ?? []) {
    if (change.from >= until) break;
    accrue(change.from);
    annual = change.annual;
  }
  accrue(until);
  return { rate, divisor: BigInt(base) * 10000n };
}
export function loanSchedule(c: LoanContract, recast?: { dates: readonly DateOnly[]; installment?: Kopeks }) {
  const validRate = (r: number) => Number.isSafeInteger(r) && r >= 0;
  if (c.principal <= 0n || !validRate(c.annual)) throw new RangeError('principal or rate');
  if ('months' in c && (!Number.isInteger(c.months) || c.months < 1 || c.months > 1200))
    throw new RangeError('months');
  let previous = parseDateOnly(c.start);
  for (const change of c.rates ?? []) {
    if (parseDateOnly(change.from) <= previous || !validRate(change.annual)) throw new RangeError('rate change');
    previous = change.from;
  }
  let from = c.start;
  const dates =
    recast?.dates ??
    (c.method === 'CUSTOM'
      ? c.rows.map((r) => r.scheduled)
      : c.method === 'BULLET'
        ? [c.maturity]
        : Array.from({ length: c.months }, (_, i) => monthly(c.firstDue, i)));
  if (!dates.length) throw new RangeError('empty schedule');
  const periods = dates.map((scheduled) => {
    if (parseDateOnly(scheduled) <= from) throw new RangeError('schedule order');
    const due = workingDate(scheduled, { calendar: 'WEEK', weekend: c.weekend ?? 'KEEP' }).date;
    const { rate, divisor } = factor(c, from, scheduled);
    from = scheduled;
    return { due, scheduled, rate, divisor };
  });
  // B[i] = B[i-1] * (1 + rate[i]) - payment. Solve B[n] = 0 before rounding.
  let debt: bigint = c.principal,
    weight = 0n,
    scale = 1n;
  if (c.method === 'ANNUITY' && !recast?.installment) {
    for (const { rate, divisor } of periods) {
      scale *= divisor;
      debt *= divisor + rate;
      weight = weight * (divisor + rate) + scale;
    }
  }
  const amount =
    recast?.installment ??
    (c.method === 'ANNUITY' ? round(debt, weight) : round(c.principal, BigInt(periods.length)));
  let balance = c.principal;
  return periods
    .map(({ scheduled, due, rate, divisor }, i) => {
      const interest = c.rounding === 'DOWN' ? kopeks((balance * rate) / divisor) : round(balance * rate, divisor);
      let principal =
        c.method === 'CUSTOM'
          ? c.rows[i]!.principal
          : i === periods.length - 1
            ? balance
            : kopeks(c.method === 'ANNUITY' ? amount - interest : amount);
      if (recast && balance > 0n) {
        if (principal <= 0n) throw new RangeError('insufficient installment');
        const available = recast.installment ? balance : kopeks(balance - BigInt(periods.length - i - 1));
        if (principal > available) principal = available;
      }
      if (recast?.installment && !balance) principal = balance;
      if (principal < 0n || principal > balance || (i === periods.length - 1 && principal !== balance))
        throw new RangeError('principal allocation');
      balance = kopeks(balance - principal);
      return { due, scheduled, interest, payment: kopeks(principal + interest), principal, balance };
    })
    .filter((r) => !recast?.installment || r.principal > 0n);
}
