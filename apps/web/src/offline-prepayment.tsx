import { AccountForm } from './account-form';
import { useState, type FormEvent } from 'react';
import { loanPrepayment, loanSchedule, kopeks, parseDateOnly, parseKopeks } from '@mintyflow/core';
import { loanDraftSchema, type LoanPlanView } from '@mintyflow/contracts';
import { draftContract, totals } from './loan-draft';
import { DatePicker } from './date-picker';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { prepaymentRu as copy } from './loan-prepayment-ru';
import { loanPlanRu } from './loan-plan-ru';
import { offlineToday } from './offline';

function simulate(plan: LoanPlanView, date: string, amount: string) {
  const { rows } = plan;
  if (date < offlineToday() || rows.some((r) => r.due >= date && (r.locked || r.pinned || BigInt(r.fee))))
    throw new RangeError();
  const terms = loanDraftSchema.parse(plan.terms);
  let balance = kopeks(totals(rows).principal);
  const { contract } = draftContract(terms, balance);
  const dates = new Map(loanSchedule(contract).map((r) => [String(r.due), r.scheduled]));
  const schedule = rows.map((row) => {
    const due = parseDateOnly(row.due);
    const scheduled = dates.get(due) ?? (row.pinned ? due : undefined);
    if (!scheduled) throw new RangeError();
    const principal = parseKopeks(row.principal),
      interest = parseKopeks(row.interest);
    balance = kopeks(balance - principal);
    return { due, scheduled, principal, interest, balance, payment: kopeks(principal + interest) };
  });
  return loanPrepayment(contract, parseDateOnly(date), parseKopeks(kopecks(amount)), schedule);
}

export default function Simulation({
  plan,
  date: initial,
  close,
}: {
  plan: LoanPlanView;
  date: string;
  close: () => void;
}) {
  const [date, setDate] = useState(initial);
  const [amount, enter] = useState('');
  const [result, show] = useState<ReturnType<typeof simulate>>();
  const [error, fail] = useState(false);
  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      show(simulate(plan, date, amount));
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <AccountForm close={close}>
      <form className="loan-prepayment" onSubmit={submit}>
        <h2>{copy.title}</h2>
        <p>{loanPlanRu.local}</p>
        {result ? (
          <>
            <p>
              {copy.total}
              {rubles(String(result.extra.payment))}
              {copy.interest}
              {rubles(String(result.extra.interest))}
            </p>
            {(result.term.length ? (['term', 'payment'] as const) : (['term'] as const)).map((strategy) => {
              const rows = result[strategy];
              return (
                <section key={strategy}>
                  <h3>{rows.length ? copy[strategy] : copy.full}</h3>
                  <p>
                    {copy.count} · {rows.length} · {copy.end} ·{' '}
                    {(rows.at(-1)?.due ?? date).split('-').reverse().join('.')}
                  </p>
                  <p>
                    {copy.regular} · {rubles(String(rows[0]?.payment ?? 0))}
                  </p>
                  <p>
                    {copy.cost} ·{' '}
                    {rubles(String(rows.reduce((sum, r) => sum + r.interest, BigInt(result.extra.interest))))}
                  </p>
                </section>
              );
            })}
            <button type="button" className="secondary" onClick={() => show(undefined)}>
              {copy.back}
            </button>
          </>
        ) : (
          <>
            <p>{copy.hint}</p>
            <label>
              {copy.amount}
              <MoneyInput required value={amount} onValueChange={enter} />
            </label>
            <label>
              {copy.date}
              <DatePicker ariaLabel={copy.date} required value={date} onChange={setDate} />
            </label>
            {error && <p role="alert">{copy.invalid}</p>}
            <button>{copy.compare}</button>
          </>
        )}
        <button type="button" className="plain" onClick={close}>
          {copy.cancel}
        </button>
      </form>
    </AccountForm>
  );
}
