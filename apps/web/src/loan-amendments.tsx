import { useState, type FormEvent } from 'react';
import { loanAmendmentSchema, type LoanAmendment, type LoanPlanView } from '@mintyflow/contracts';
import { formValues } from './api';
import { DatePicker } from './date-picker';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { amendmentsRu as copy } from './loan-amendments-ru';
import { loanInputRu as fields } from './loan-input-ru';
import './loan-input.css';

export function description(change: LoanAmendment) {
  return (
    copy.kinds[change.kind] +
    ('name' in change ? ' · ' + change.name : '') +
    copy.from +
    change.effective.split('-').reverse().join('.') +
    ('amount' in change
      ? ' · ' + rubles(change.amount)
      : 'annual' in change
        ? ' · ' + change.annual / 100 + '%'
        : '')
  );
}

export function ContractHistory({ history }: { history: LoanPlanView['history'] }) {
  return history.map(({ amendment, refinancing, revision }) =>
    refinancing && amendment?.kind === 'REFINANCE' ? (
      <p key={revision}>
        {description(amendment)}
        <br />
        {copy.closed}
        {refinancing.closed.slice(0, 8)}
        {copy.opened}
        {refinancing.opened.slice(0, 8)}
        {copy.balance}
        {rubles(refinancing.principal)}
      </p>
    ) : null,
  );
}

export function LoanAmendments({
  date,
  busy,
  preview,
}: {
  date: string;
  busy: boolean;
  preview: (change: LoanAmendment) => void;
}) {
  const [kind, select] = useState('INSURANCE');
  const [error, fail] = useState('');
  const replacement = kind === 'REFINANCE' || kind === 'RESTRUCTURE';
  const charge = ['INSURANCE', 'COMMISSION', 'PENALTY'].includes(kind);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = formValues(new FormData(e.currentTarget));
    fail('');
    try {
      const result = loanAmendmentSchema.safeParse({
        ...values,
        kind,
        amount: charge ? kopecks(values.amount ?? '') : undefined,
        months: Number(values.months),
        annual: values.annual ? Number(kopecks(values.annual)) : undefined,
      });
      if (!result.success) return fail(copy.invalid);
      preview(result.data);
    } catch {
      fail(copy.invalid);
    }
  }
  function day(name: string, label: string) {
    return (
      <div>
        {label}
        <DatePicker name={name} defaultValue={date} ariaLabel={label} required />
      </div>
    );
  }
  return (
    <form className="loan-input" onSubmit={submit}>
      <p>{copy.saved}</p>
      <label>
        {copy.kind}
        <select
          value={kind}
          onChange={(e) => {
            select(e.target.value);
            fail('');
          }}
        >
          {Object.entries(copy.kinds).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {day('effective', copy.effective)}
      <p>
        {charge
          ? copy.charge
          : replacement
            ? copy.replacement
            : kind === 'HOLIDAY'
              ? copy.holiday
              : kind === 'RATE'
                ? copy.rate
                : copy.move}
      </p>
      {charge && (
        <label>
          {copy.amount}
          <MoneyInput required name="amount" />
        </label>
      )}
      {kind === 'MOVE' && day('due', copy.due)}
      {kind === 'REFINANCE' && (
        <>
          <p>{copy.refinance}</p>
          <label>
            {copy.name}
            <input name="name" required maxLength={100} />
          </label>
        </>
      )}
      {(kind === 'RATE' || replacement) && (
        <label>
          {fields.annual}
          <input name="annual" required inputMode="decimal" />
        </label>
      )}
      {replacement && (
        <>
          {day('firstDue', fields.next)}
          <label>
            {fields.method}
            <select name="method">
              <option value="ANNUITY">{fields.annuity}</option>
              <option value="DIFFERENTIAL">{fields.differential}</option>
            </select>
          </label>
        </>
      )}
      {(replacement || kind === 'HOLIDAY') && (
        <label>
          {replacement ? fields.months : copy.months}
          <input required name="months" type="number" min={1} max={1200} />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>{copy.compare}</button>
    </form>
  );
}
