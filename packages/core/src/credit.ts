import {
  add,
  daysBetween,
  kopeks,
  max,
  min,
  percent,
  plusDays,
  sub,
  toDateOnly,
  ZERO,
  type DateOnly,
  type Kopeks,
} from './domain.js';

export type PaymentMode = 'MANUAL' | 'CYCLE' | 'CALENDAR' | 'FIRST' | 'EACH';
export type Strategy = 'GRACE' | 'MIN' | 'FULL' | 'FIXED' | 'PERCENT';
export type Terms = {
  mode: PaymentMode;
  manual: { due: DateOnly; amount: string; minimum?: string; asOf?: DateOnly }[];
  start: DateOnly;
  cycle: number;
  grace: number;
  closingDay: number;
  paymentDay: number;
  eligible: string[];
  strategy: Strategy;
  minimum: string;
  rate: number;
  minimumCap: number;
  minimumStep: string;
  percent: number;
  fixed: string;
  leadDays: number;
};

function calendarDate(year: number, month: number, day: number): DateOnly {
  const value = new Date(0);
  value.setUTCHours(0, 0, 0, 0);
  value.setUTCFullYear(year, month - 1, day);
  return toDateOnly(value.toISOString().slice(0, 10));
}
function shiftCalendarMonth(year: number, month: number, offset: number) {
  const value = year * 12 + (month - 1) + offset;
  return [Math.floor(value / 12), (((value % 12) + 12) % 12) + 1] as const;
}
function calendarDay(year: number, month: number, day: number) {
  const last = calendarDate(year, month + 1, 0);
  return Math.min(day, Number(last.slice(8, 10)));
}
function calendarClosing(date: DateOnly, closingDay: number): DateOnly {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const candidate = calendarDate(year, month, calendarDay(year, month, closingDay));
  if (date < candidate) return candidate;
  const [nextYear, nextMonth] = shiftCalendarMonth(year, month, 1);
  return calendarDate(nextYear, nextMonth, calendarDay(nextYear, nextMonth, closingDay));
}
function calendarPayment(after: DateOnly, paymentDay: number): DateOnly {
  const [year, month] = after.split('-').map(Number) as [number, number];
  const candidate = calendarDate(year, month, calendarDay(year, month, paymentDay));
  if (candidate > after) return candidate;
  const [nextYear, nextMonth] = shiftCalendarMonth(year, month, 1);
  return calendarDate(nextYear, nextMonth, calendarDay(nextYear, nextMonth, paymentDay));
}
export function calendarDue(date: DateOnly, closingDay: number, paymentDay: number): DateOnly {
  return calendarPayment(calendarClosing(date, closingDay), paymentDay);
}
export function addCalendarMonths(date: DateOnly, months: number): DateOnly {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [nextYear, nextMonth] = shiftCalendarMonth(year, month, months);
  return calendarDate(nextYear, nextMonth, calendarDay(nextYear, nextMonth, day));
}
export function monthDayDate(date: DateOnly, day: number): DateOnly {
  const [year, month] = date.split('-').map(Number) as [number, number];
  return calendarDate(year, month, calendarDay(year, month, day));
}
export function previousPaymentDate(date: DateOnly, paymentDay: number): DateOnly {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const candidate = calendarDate(year, month, calendarDay(year, month, paymentDay));
  if (candidate < date) return candidate;
  const [prevYear, prevMonth] = shiftCalendarMonth(year, month, -1);
  return calendarDate(prevYear, prevMonth, calendarDay(prevYear, prevMonth, paymentDay));
}
export type CreditEvent = { date: DateOnly; amount: Kopeks; kind: string; planned: boolean; target?: string };
export const portion = (amount: Kopeks, rate: number): Kopeks => percent(amount, rate);

function minimumFor(debt: Kopeks, t: Terms) {
  let value = portion(debt, t.rate ?? 0);
  const cap = t.minimumCap ?? 0;
  if (cap > 0) value = min(value, portion(debt, cap));
  value = max(kopeks(BigInt(t.minimum)), value);
  const step = BigInt(t.minimumStep ?? '0');
  if (step > 0n) value = kopeks(((value + step - 1n) / step) * step);
  return value;
}

export function obligations(
  t: Terms | (Terms & Limits),
  opening: Kopeks,
  events: CreditEvent[],
  reconciled = false,
) {
  const bills: { due: DateOnly; amount: Kopeks; paid: Kopeks; covered: Kopeks; late: boolean }[] = [];
  const charge = (due: DateOnly, value: Kopeks) => {
    const found = bills.find((b) => b.due === due);
    if (found) found.amount = add(found.amount, value);
    else {
      bills.push({ due, amount: value, paid: ZERO, covered: ZERO, late: false });
      bills.sort((a, b) => a.due.localeCompare(b.due));
    }
  };
  const manual = t.mode === 'MANUAL';
  for (const m of t.manual) charge(m.due, kopeks(BigInt(m.amount)));
  let first: DateOnly | '' = '',
    credit = ZERO;
  const stream = [...events].sort((a, b) => a.date.localeCompare(b.date));
  if (!manual && opening > ZERO) stream.unshift({ date: t.start, kind: 'OPEN', amount: opening, planned: false });
  const limit = 'interestLimit' in t ? (t.interestLimit === 'LINKED' ? t : t.interestLimit) : undefined;
  let resetApplied = false;
  let end: DateOnly | '' | undefined,
    free = ZERO;
  for (const e of stream) {
    if (e.kind === 'REPAY') {
      let left = e.amount;
      const order = e.target
        ? [...bills].sort((a, b) => Number(b.due === e.target) - Number(a.due === e.target))
        : bills;
      for (const bill of order) {
        if (e.planned && e.date > bill.due) continue;
        const take = min(left, sub(sub(bill.amount, bill.paid), e.planned ? bill.covered : ZERO));
        if (e.planned) bill.covered = add(bill.covered, take);
        else {
          bill.paid = add(bill.paid, take);
          if (e.date > bill.due) bill.late = true;
          bill.covered = min(bill.covered, sub(bill.amount, bill.paid));
        }
        left = sub(left, take);
      }
      if (!e.planned) credit = add(credit, left);
      if (!bills.some((b) => b.amount > b.paid)) first = '';
    } else if (!manual) {
      let value = max(ZERO, sub(e.amount, credit));
      credit = max(ZERO, sub(credit, e.amount));
      if (limit && e.date >= limit.start && limit.applies.includes(e.kind)) {
        if (
          end === undefined ||
          (end && e.date >= end) ||
          (!resetApplied && limit.reset && e.date >= limit.reset)
        ) {
          resetApplied = !!limit.reset && e.date >= limit.reset;
          const state = allowance(limit, e.date, []);
          end = state.next;
          free = state.free;
        }

        if (value > free) charge(e.date, sub(value, free));
        value = min(value, free);
        free = max(ZERO, sub(free, e.amount));
      }
      if (!value) continue;
      let due = e.date;
      if (e.kind === 'OPEN' || t.eligible.includes(e.kind)) {
        if (t.mode === 'CYCLE') {
          const n = Math.floor(daysBetween(t.start, e.date) / t.cycle);
          due = plusDays(t.start, (n + 1) * t.cycle - 1 + t.grace);
        } else if (t.mode === 'CALENDAR') {
          due = calendarDue(e.date, t.closingDay, t.paymentDay);
        } else if (t.mode === 'EACH') due = plusDays(e.date, t.grace - 1);
        else {
          first ||= e.date;
          due = plusDays(first, t.grace - 1);
        }
      }
      const covered = t.manual.find((m) => m.due === due && (m.asOf === undefined ? !reconciled : e.date < m.asOf));
      if (covered) continue;
      charge(due, value);
    }
  }
  let debt = bills.reduce((total, b) => add(total, sub(b.amount, b.paid)), ZERO);
  const totalDebt = debt;
  return bills.map((b) => {
    const override = t.manual.find((m) => m.due === b.due);
    const minimum =
      override?.minimum !== undefined
        ? min(b.amount, kopeks(BigInt(override.minimum)))
        : min(
            b.amount,
            reconciled && b.due === t.manual[0]?.due ? kopeks(BigInt(t.minimum)) : minimumFor(totalDebt, t),
          );
    const targets: Record<Strategy, Kopeks> = {
      GRACE: b.amount,
      MIN: minimum,
      FULL: add(debt, b.paid),
      FIXED: kopeks(BigInt(t.fixed)),
      PERCENT: portion(b.amount, t.percent),
    };
    const target = min(add(debt, b.paid), targets[t.strategy]);
    const remaining = max(ZERO, sub(sub(target, b.paid), b.covered));
    debt = max(ZERO, sub(sub(debt, b.covered), remaining));
    return { ...b, minimum, target, remaining };
  });
}
export type WithdrawalLimit = Pick<
  Limits,
  'start' | 'cycle' | 'period' | 'days' | 'monthDay' | 'cap' | 'reset' | 'used' | 'applies'
>;
export type Limits = {
  interestLimit?: WithdrawalLimit | 'LINKED';
  start: DateOnly;
  cycle: number;
  period: 'MONTH' | 'YEAR' | 'CYCLE' | 'MONTH_DAY' | 'DAYS' | 'MANUAL' | 'ONCE';
  days: number;
  monthDay: number;
  cap: string;
  paidCap: string;
  feeRate: number;
  low: string;
  high: string;
  basis: 'EXCESS' | 'ALL';
  reset?: DateOnly;
  used?: string;
  applies: string[];
};
export type Draw = {
  group: string;
  destination: string;
  offset: number;
  date?: DateOnly;
  kind: 'FIXED' | 'BOTH' | 'INTEREST_FREE' | 'FREE' | 'AVAILABLE' | 'PERCENT' | 'PAYMENT';
  value: string;
  condition: 'FULL' | 'ANY' | 'AMOUNT' | 'NONE';
  threshold: string;
  applyFee: boolean;
};
function windowFor(t: WithdrawalLimit, date: DateOnly) {
  let start = t.start,
    next: DateOnly | '' = '';
  if (t.period === 'MONTH_DAY') {
    const day = t.monthDay ?? 1;
    const [year, month] = date.split('-').map(Number) as [number, number];
    const current = calendarDate(year, month, calendarDay(year, month, day));
    if (date >= current) {
      const [nextYear, nextMonth] = shiftCalendarMonth(year, month, 1);
      start = current;
      next = calendarDate(nextYear, nextMonth, calendarDay(nextYear, nextMonth, day));
    } else {
      const [prevYear, prevMonth] = shiftCalendarMonth(year, month, -1);
      start = calendarDate(prevYear, prevMonth, calendarDay(prevYear, prevMonth, day));
      next = current;
    }
  } else if (t.period === 'MONTH' || t.period === 'YEAR') {
    const month = t.period === 'MONTH';
    start = toDateOnly(month ? date.slice(0, 7) + '-01' : date.slice(0, 4) + '-01-01');
    const d = new Date(start);
    d.setUTCMonth(d.getUTCMonth() + (month ? 1 : 12));
    next = toDateOnly(d.toISOString().slice(0, 10));
  } else if (t.period === 'CYCLE' || t.period === 'DAYS') {
    const period = t.period === 'CYCLE' ? t.cycle : t.days;
    start = plusDays(start, Math.floor(daysBetween(start, date) / period) * period);
    next = plusDays(start, period);
  }
  return { start, next };
}
export function allowance(t: WithdrawalLimit, date: DateOnly, events: { date: DateOnly; amount: Kopeks }[]) {
  const { start, next } = windowFor(t, date);
  const reset = t.reset && t.reset >= start && t.reset <= date;
  let used = reset ? kopeks(BigInt(t.used ?? '0')) : ZERO;
  for (const event of events) {
    if (event.date >= start && event.date <= date && (!reset || event.date > t.reset!))
      used = add(used, event.amount);
  }
  return { used, free: max(ZERO, sub(kopeks(BigInt(t.cap)), used)), next };
}
export function withdrawalUsage(policy: Limits, date: DateOnly, events: CreditEvent[]) {
  function usage(t: WithdrawalLimit) {
    const matching = events.filter((e) => e.date >= t.start && t.applies.includes(e.kind));
    const actual = allowance(
      t,
      date,
      matching.filter((e) => !e.planned),
    );
    const { start, next } = windowFor(t, date);
    const planned = matching
      .filter((e) => e.planned && e.date >= start && (!next || e.date < next))
      .reduce((sum, e) => add(sum, e.amount), ZERO);
    return { ...actual, planned, after: max(ZERO, sub(actual.free, planned)) };
  }
  const fee = usage(policy);
  return {
    fee,
    interest: policy.interestLimit === 'LINKED' ? fee : policy.interestLimit ? usage(policy.interestLimit) : null,
  };
}
type DrawConditions = {
  mode: PaymentMode;
  applies: readonly string[];
  eligible: readonly string[];
  interestLimit?: 'LINKED' | { applies: readonly string[] } | undefined;
};
export type DrawKind = 'WITHDRAW' | 'TRANSFER';
export function hasInterestAllowance(t: DrawConditions, kind: DrawKind = 'WITHDRAW') {
  const limit = t.interestLimit === 'LINKED' ? t : t.interestLimit;
  return t.mode !== 'MANUAL' && t.eligible.includes(kind) && !!limit?.applies.includes(kind);
}
export function defaultDrawKind(t: DrawConditions) {
  return hasInterestAllowance(t) && t.applies.includes('WITHDRAW') ? 'BOTH' : 'FIXED';
}
export function drawAllowances(
  t: Terms & Limits,
  date: DateOnly,
  events: CreditEvent[],
  kind: DrawKind = 'WITHDRAW',
) {
  const usage = withdrawalUsage(
    t,
    date,
    events.filter((e) => e.date <= date),
  );
  const free = usage.fee.after;
  const limit = t.interestLimit === 'LINKED' ? t : t.interestLimit;
  return hasInterestAllowance(t, kind) && limit && usage.interest && date >= limit.start
    ? { free, interestFree: usage.interest.after }
    : { free };
}
export function withdrawalFee(value: Kopeks, free: Kopeks, t: Pick<Limits, 'low' | 'high' | 'basis' | 'feeRate'>) {
  if (value <= free) return ZERO;
  const fee = max(kopeks(BigInt(t.low)), portion(t.basis === 'ALL' ? value : sub(value, free), t.feeRate));
  return BigInt(t.high) ? min(kopeks(BigInt(t.high)), fee) : fee;
}
export function drawPlan(
  t: Limits,
  d: Draw,
  p: {
    due: DateOnly;
    amount: Kopeks;
    paid: Kopeks;
    planned: Kopeks;
    available: Kopeks;
    free: Kopeks;
    interestFree?: Kopeks;
  },
) {
  const date = d.date || plusDays(p.due, d.offset);
  const paid = add(p.paid, date >= p.due ? p.planned : ZERO);
  const threshold =
    d.condition === 'FULL'
      ? p.amount
      : d.condition === 'ANY'
        ? kopeks(1n)
        : d.condition === 'AMOUNT'
          ? kopeks(BigInt(d.threshold))
          : ZERO;
  const available = max(ZERO, p.available);
  function commission(value: Kopeks) {
    return d.applyFee ? withdrawalFee(value, p.free, t) : ZERO;
  }
  function requested() {
    switch (d.kind) {
      case 'FREE':
        return min(available, p.free);
      case 'BOTH':
        if (!t.applies.includes('WITHDRAW')) return ZERO;
        return min(min(available, p.free), p.interestFree ?? ZERO);
      case 'INTEREST_FREE': {
        // Максимальная сумма с комиссией, включая округление, минимум и потолок комиссии.
        let upper = min(available, p.interestFree ?? ZERO),
          lower = ZERO;
        while (lower < upper) {
          const candidate = kopeks((lower + upper + 1n) / 2n);
          if (add(candidate, commission(candidate)) <= available) lower = candidate;
          else upper = kopeks(candidate - 1n);
        }
        return lower;
      }
      case 'AVAILABLE':
        return available;
      case 'PERCENT':
        return portion(available, Number(d.value));
      case 'PAYMENT':
        return p.amount;
      case 'FIXED':
        return kopeks(BigInt(d.value));
    }
  }
  const value = requested(),
    fee = commission(value);
  return { date, value, blocked: paid < threshold || !value || add(value, fee) > available, fee };
}
type Outstanding = { due: DateOnly; amount: Kopeks; paid: Kopeks };
export function estimatedInterest(bills: Outstanding[], date: DateOnly, annual: number) {
  const units = bills.reduce(
    (total, b) => total + (b.amount - b.paid) * BigInt(Math.max(0, daysBetween(b.due, date))),
    0n,
  );
  return kopeks((units * BigInt(annual) + 1825000n) / 3650000n);
}
export function creditAlerts(
  bills: Outstanding[],
  date: DateOnly,
  payment: DateOnly | '',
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
