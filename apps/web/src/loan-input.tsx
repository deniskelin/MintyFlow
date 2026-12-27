import { AccountForm } from './account-form';
import { loanPaymentRu as pay } from './loan-payment-ru';
import { loanInputRu as copy } from './loan-input-ru';
import { useState, type FormEvent } from 'react';
import { loanDraftSchema, type LoanDraft } from '@mintyflow/contracts';
import type { Portfolio } from './workspace';
import { rubles } from './finance';
import { MoneyInput } from './money-input';
import { DatePicker } from './date-picker';
import { FormSection } from './form-section';
import { useHomeContext } from './home-context';
import { asTemplate, initialDraft, reviewDraft, totals, type PaymentRow, type Review } from './loan-draft';
import { ru } from './ru';
import './loan-input.css';

type Props = {
  item: Portfolio;
  loan: Portfolio['accounts'][number];
  date: string;
  local?: boolean;
  onSchedule: (rows: PaymentRow[], terms?: unknown) => void;
  close: () => void;
  terms?: unknown;
};

function Templates({ draft, apply }: { draft: LoanDraft; apply: (next: LoanDraft) => void }) {
  const { preferences, patchPreferences } = useHomeContext();
  const templates = preferences.loanTemplates ?? [];
  const [name, setName] = useState('');
  const [status, tell] = useState('');
  function save() {
    try {
      const next = asTemplate(draft, name);
      if (templates.some((t) => t.name === next.name)) return tell(copy.duplicate);
      if (templates.length >= 64) return tell(copy.limit);
      patchPreferences({ loanTemplates: [...templates, next] });
      setName('');
      tell(copy.saved);
    } catch {
      tell(copy.invalid);
    }
  }
  return (
    <FormSection title={copy.templates}>
      <p>{copy.aboutTemplate}</p>
      {templates.map((t) => (
        <div className="line" key={t.name}>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              const { name, ...conditions } = t;
              apply({ ...draft, ...conditions });
              tell(copy.applied + name + '».');
            }}
          >
            {t.name}
          </button>
          <button
            type="button"
            className="plain"
            aria-label={copy.deleteLabel + t.name}
            onClick={() => {
              patchPreferences({ loanTemplates: templates.filter((row) => row.name !== t.name) });
              tell(copy.deleted);
            }}
          >
            {copy.remove}
          </button>
        </div>
      ))}
      <label>
        {copy.templateName}
        <input value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="button" className="secondary" disabled={!name.trim()} onClick={save}>
        {copy.save}
      </button>
      <span role="status">{status}</span>
    </FormSection>
  );
}

export function Summary({ review }: { review: Pick<Review, 'rows' | 'warnings' | 'errors'> }) {
  const sum = totals(review.rows);
  return (
    <section aria-label={copy.review}>
      {review.errors.length > 0 && (
        <div className="error" role="alert">
          {review.errors.map((e, i) => (
            <p key={i}>{e}</p>
          ))}
        </div>
      )}
      {review.warnings.length > 0 && (
        <div role="status">
          <strong>{copy.estimate}</strong>
          {review.warnings.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {review.rows.length > 0 && (
        <>
          <p>
            {copy.count}
            {review.rows.length}
            {copy.total}
            <strong>{rubles(String(sum.total))}</strong>
          </p>
          <div className="loan-scroll" tabIndex={0} role="region" aria-label={copy.scheduleRows}>
            <table>
              <thead>
                <tr>
                  <th>{copy.date}</th>
                  <th>{copy.principal}</th>
                  <th>{copy.interest}</th>
                  <th>{copy.fee}</th>
                </tr>
              </thead>
              <tbody>
                {review.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.due.split('-').reverse().join('.')}</td>
                    <td>{rubles(r.principal)}</td>
                    <td>{rubles(r.interest)}</td>
                    <td>{rubles(r.fee)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>{copy.sum}</th>
                  {[sum.principal, sum.interest, sum.fee].map((v, i) => (
                    <td key={i}>{rubles(String(v))}</td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

export function LoanInput({ loan, date, terms, close, onSchedule, item, local }: Props) {
  const debt = String(-BigInt(loan.balance));
  const [draft, setDraft] = useState(() => {
    const draft = (local && loanDraftSchema.safeParse(terms).data) || initialDraft(debt, date, terms);
    return local && draft.mode === 'import' ? { ...draft, mode: 'quick' as const } : draft;
  });
  const [source, setSource] = useState('');
  const [review, setReview] = useState<Review>();
  const [reading, wait] = useState(false);
  const [fileError, fail] = useState('');
  const canEdit = local || (item.role !== 'VIEWER' && !item.archived && !loan.archivedOn && BigInt(debt) > 0n);
  function update(next: Partial<LoanDraft>) {
    setReview(undefined);
    setDraft({ ...draft, ...next });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canEdit || reading) return;
    setReview(reviewDraft(draft, local ? undefined : debt, loan.opening, source));
  }
  const moneyField = (key: 'payment' | 'amount' | 'original', label: string) => (
    <label>
      {label}
      <MoneyInput value={draft[key] ?? ''} onValueChange={(value) => update({ [key]: value })} />
    </label>
  );
  const field = (key: 'annual' | 'months', label: string) => (
    <label>
      {label}
      <input
        inputMode={key === 'months' ? 'numeric' : 'decimal'}
        value={draft[key]}
        onChange={(e) => update({ [key]: e.target.value })}
      />
    </label>
  );
  const day = (key: 'issued' | 'firstDue' | 'start', label: string) => (
    <div>
      {label}
      <DatePicker ariaLabel={label} value={draft[key]} onChange={(value) => update({ [key]: value })} />
    </div>
  );
  const list = (
    key: 'mode' | 'method' | 'basis' | 'weekend' | 'rounding',
    label: string,
    options: Record<string, string>,
  ) => (
    <label>
      {label}
      <select value={draft[key]} onChange={(e) => update({ [key]: e.target.value })}>
        {Object.entries(options).map(([v, s]) => (
          <option key={v} value={v}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
  async function load(file: File) {
    setReview(undefined);
    setSource('');
    fail('');
    wait(true);
    try {
      if (file.size > 256000) return fail(copy.largeFile);
      setSource(await file.text());
    } catch {
      fail(copy.fileError);
    } finally {
      wait(false);
    }
  }
  return (
    <AccountForm close={close}>
      <h2>
        {copy.heading}
        {loan.name}
      </h2>
      {!canEdit ? (
        <p>{copy.noDebt}</p>
      ) : (
        <form className="loan-input" onSubmit={submit}>
          {list('mode', copy.mode, {
            quick: copy.quick,
            detail: copy.detail,
            ...(!local ? { import: copy.bank } : {}),
          })}
          {moneyField('amount', copy.balance)}
          {draft.mode === 'import' ? (
            <>
              <p>{copy.csvHint}</p>
              <label>
                {copy.file}
                <input
                  type="file"
                  accept=".csv,.txt,.tsv"
                  disabled={reading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void load(file);
                    e.target.value = '';
                  }}
                />
              </label>
              {fileError && <span role="alert">{fileError}</span>}
              <label>
                {copy.lines}
                <textarea
                  disabled={reading}
                  value={source}
                  placeholder="15.01.2027;2500;100;0"
                  rows={5}
                  onChange={(e) => {
                    setSource(e.target.value);
                    fail('');
                    setReview(undefined);
                  }}
                />
              </label>
            </>
          ) : (
            <>
              {draft.mode === 'detail' && (
                <>
                  {day('issued', copy.issued)}
                  {moneyField('original', copy.original)}
                  <label>
                    {copy.history}
                    <textarea
                      value={draft.history}
                      maxLength={80000}
                      rows={3}
                      onChange={(e) => update({ history: e.target.value })}
                      placeholder="15.11.2026;1000;120;0"
                    />
                  </label>
                  <small>{copy.historyHint}</small>
                </>
              )}
              {field('annual', copy.annual)}
              {moneyField('payment', copy.payment)}
              {day('firstDue', draft.method === 'BULLET' ? copy.maturity : copy.next)}
              {draft.method !== 'BULLET' && field('months', copy.months)}
              {list('method', copy.method, {
                ANNUITY: copy.annuity,
                DIFFERENTIAL: copy.differential,
                BULLET: copy.bullet,
              })}
              <FormSection title={copy.precision}>
                {day('start', copy.accrual)}
                {list('basis', copy.basis, { '365': '365', '360': '360', ACTUAL: copy.actual })}
                {list('rounding', copy.rounding, {
                  HALF_UP: copy.halfUp,
                  DOWN: copy.roundDown,
                })}
                {list('weekend', copy.weekend, {
                  KEEP: copy.keep,
                  NEXT: copy.forward,
                  PREVIOUS: copy.backward,
                  NEAREST: copy.nearest,
                })}
                <label>
                  {copy.changes}
                  <textarea
                    value={draft.rates}
                    maxLength={20000}
                    rows={2}
                    placeholder="01.03.2027;12,5"
                    onChange={(e) => update({ rates: e.target.value })}
                  />
                </label>
                <small>{copy.changeHint}</small>
              </FormSection>
              {!local && <Templates draft={draft} apply={update} />}
            </>
          )}
          <FormSection title={pay.conditions}>
            <label>
              {pay.priority}
              <select
                value={draft.priority ?? 'FEE'}
                onChange={(e) => update({ priority: e.target.value as 'FEE' | 'PRINCIPAL' | 'INTEREST' })}
              >
                <option value="FEE">{pay.fee}</option>
                <option value="INTEREST">{pay.interest}</option>
                <option value="PRINCIPAL">{pay.principal}</option>
              </select>
            </label>
            <label>
              {pay.flat}
              <MoneyInput
                value={draft.flatPenalty ?? ''}
                onValueChange={(value) => update({ flatPenalty: value })}
              />
            </label>
            <label>
              {pay.daily}
              <MoneyInput
                value={draft.dailyPenalty ?? ''}
                onValueChange={(value) => update({ dailyPenalty: value })}
              />
            </label>
            <small>{pay.unknown}</small>
          </FormSection>
          <button type="submit" className="secondary" disabled={reading}>
            {copy.check}
          </button>
          {review && (
            <>
              <Summary review={review} />
              {!local && !review.errors.length && (
                <button type="button" onClick={() => onSchedule(review.rows, review.terms)}>
                  {copy.preview}
                </button>
              )}
            </>
          )}
          <button type="button" className="plain" onClick={close}>
            {ru.cancel}
          </button>
        </form>
      )}
    </AccountForm>
  );
}
