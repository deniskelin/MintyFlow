import { loanSchedule, type LoanContract } from './loan.js';
import { kopeks, type DateOnly, type Kopeks } from './domain.js';

export function loanPrepayment(
  contract: LoanContract,
  date: DateOnly,
  amount: Kopeks,
  schedule = loanSchedule(contract),
) {
  const future = schedule.filter((r) => r.due > date);
  const first = future[0];
  if (!first || amount <= 0n || contract.method === 'CUSTOM') throw new RangeError('prepayment');
  // В дату платежа вводится общая сумма основного долга, включая очередной взнос.
  const current = schedule.find((r) => r.due === date);
  if (current && amount <= current.principal) throw new RangeError('scheduled principal');
  const previous = schedule.filter((r) => r.due < date).at(-1);
  const start = previous?.scheduled ?? contract.start;
  const principal = previous?.balance ?? contract.principal;
  if (date < start || amount > principal) throw new RangeError('balance');
  function from(start: DateOnly, principal: Kopeks): LoanContract {
    const rates = contract.rates ?? [];
    const annual = rates.filter((r) => r.from <= start).at(-1)?.annual ?? contract.annual;
    return { ...contract, start, principal, annual, rates: rates.filter((r) => r.from > start) };
  }
  const interest =
    current?.interest ??
    (start === date
      ? kopeks(0n)
      : loanSchedule({ ...from(start, principal), method: 'BULLET', maturity: date })[0]!.interest);
  const balance = kopeks(principal - amount);
  const extra = {
    due: date,
    scheduled: date,
    principal: amount,
    interest,
    payment: kopeks(amount + interest),
    balance,
  };
  if (!balance) return { extra, term: [], payment: [] };
  const dates = future.map((r) => r.scheduled);
  const rest = from(current?.scheduled ?? date, balance);
  const installment = contract.method === 'ANNUITY' ? first.payment : first.principal;
  // На каждую остающуюся дату должно приходиться хотя бы по копейке долга.
  const paymentDates = balance < BigInt(dates.length) ? dates.slice(-Number(balance)) : dates;
  return {
    extra,
    term: loanSchedule(rest, { dates, installment }),
    payment: loanSchedule(rest, { dates: paymentDates }),
  };
}
