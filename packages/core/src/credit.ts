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
export function obligations(t: Terms, opening: bigint, events: CreditEvent[]) {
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
  if (manual) for (const m of t.manual) charge(m.due, BigInt(m.amount));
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
    const minimum = min(b.amount, max(BigInt(t.minimum), portion(b.amount, t.rate)));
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
