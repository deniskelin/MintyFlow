import { useState } from 'react';
import type { Portfolio } from '@mintyflow/contracts';
import { kopecks } from '../finance';
import { MoneyInput, normalizeMoneyInput } from '../money-input';
import { initialDraft, reviewDraft, type Review } from '../loan-draft';
import { Summary } from '../loan-input';
import { loanInputRu as copy } from '../loan-input-ru';
import { loanPlanRu as plan } from '../loan-plan-ru';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { today } from '../timezone';

const t = settingsRu.intro;
export default function IntroLoan({
  accounts,
  preferred,
}: {
  accounts: Portfolio['accounts'];
  preferred: string | undefined;
}) {
  const sources = accounts.filter((a) => !['CREDIT', 'LOAN', 'RECEIVABLE', 'BROKERAGE'].includes(a.base));
  const [scheduled, schedule] = useState(sources.length > 0);
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  function check(form: HTMLFormElement) {
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const value = (key: string) => {
      const field = data.get(key);
      return typeof field === 'string' ? field.trim() : '';
    };
    try {
      const debt = kopecks(value('amount'));
      const start = today();
      const draft = {
        ...initialDraft(debt, start),
        annual: value('annual'),
        payment: normalizeMoneyInput(value('payment')),
        firstDue: value('firstDue'),
        months: value('months'),
      };
      setReview(reviewDraft(draft, debt, start));
    } catch {
      setError(ru.invalidMoney);
    }
  }
  return (
    <div
      className="loan-input"
      onChange={() => {
        setReview(undefined);
        setError('');
      }}
    >
      <label>
        {t.name}
        <input required maxLength={80} name="name" defaultValue={t.loan} />
      </label>
      <label>
        {t.debt}
        <MoneyInput name="amount" required />
      </label>
      {sources.length > 0 && (
        <label className="toggle">
          <input type="checkbox" checked={scheduled} onChange={(event) => schedule(event.target.checked)} />
          {t.quickLoan}
        </label>
      )}
      {scheduled ? (
        <>
          <label>
            {plan.source}
            <select name="sourceId" defaultValue={preferred}>
              {sources.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {copy.next}
            <input type="date" name="firstDue" min={today()} required />
          </label>
          <label>
            {copy.months}
            <input name="months" inputMode="numeric" pattern="[0-9]+" required />
          </label>
          <small>{t.optionalLoan}</small>
          <label>
            {copy.annual}
            <input name="annual" inputMode="decimal" />
          </label>
          <label>
            {copy.payment}
            <MoneyInput name="payment" />
          </label>
          {error && <span role="alert">{error}</span>}
          {review && <Summary review={review} />}
          {review && !review.errors.length ? (
            <button key="reviewed" name="reviewed" value={review.terms.start}>
              {ru.save}
            </button>
          ) : (
            <button type="button" onClick={(e) => check(e.currentTarget.form!)}>
              {copy.check}
            </button>
          )}
        </>
      ) : (
        <>
          <small>{t.laterLoan}</small>
          <button>{ru.save}</button>
        </>
      )}
    </div>
  );
}
