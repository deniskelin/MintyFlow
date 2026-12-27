import { useContext } from 'react';
import { AccountFormContext, AccountForm, useAccountBusy } from './account-form';
import { LoanPrepayment } from './loan-prepayment';
import { prepaymentRu } from './loan-prepayment-ru';
import { LoanAmendments, description, ContractHistory } from './loan-amendments';
import { amendmentsRu } from './loan-amendments-ru';
import type { LoanAmendment } from '@mintyflow/contracts';
import { loanPlanRu as copy } from './loan-plan-ru';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import {
  loanProposalSchema,
  type LoanImpact,
  type LoanPlanView,
  type LoanProposal,
  type LoanRow,
} from '@mintyflow/contracts';
import { rubles, kopecks } from './finance';
import { MoneyInput } from './money-input';
import { formValues } from './api';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import { DatePicker } from './date-picker';
import { ru } from './ru';
import { offlineRuntimeMeta, offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import type { Portfolio } from './workspace';

const Simulation = lazy(() => import('./offline-prepayment'));
const Summary = lazy(async () => ({ default: (await import('./loan-input')).Summary }));
const LoanInput = lazy(async () => ({ default: (await import('./loan-input')).LoanInput }));
type Props = { item: Portfolio; loan: Portfolio['accounts'][number]; date: string; reload: () => void };
type Row = LoanRow & { locked?: boolean };

function format(date: string) {
  return date.split('-').reverse().join('.');
}
function summarize(row: LoanRow) {
  return format(row.due) + ' · ' + rubles(String(BigInt(row.principal) + BigInt(row.fee) + BigInt(row.interest)));
}
function Changes({ impact }: { impact: LoanImpact }) {
  return (
    <section aria-label={copy.impact}>
      <h3>
        {copy.until}
        {format(impact.through)}
      </h3>
      <p>
        {copy.add}
        {impact.created}
        {copy.change}
        {impact.updated}
        {copy.remove}
        {impact.removed}
      </p>
      <p>
        {copy.nearest}
        {rubles(impact.oldPayment)} → {rubles(impact.payment)}
      </p>
      <p>
        {copy.over}
        {rubles(impact.oldOverpayment)} → {rubles(impact.overpayment)}
      </p>
      {impact.forecast && (
        <p>
          {amendmentsRu.minimum}
          {rubles(impact.forecast.before)} → {rubles(impact.forecast.after)}
        </p>
      )}
      <p>
        {copy.gaps}
        {impact.newGaps.length}
      </p>
      {impact.newGaps.length > 0 && (
        <details>
          <summary>{copy.dates}</summary>
          {impact.newGaps.map(format).join(', ')}
        </details>
      )}
    </section>
  );
}

function EditRow({ row, save, cancel }: { row: Row; save: (r: Row) => void; cancel: () => void }) {
  const [error, setError] = useState('');
  const inline = useContext(AccountFormContext);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    try {
      const principal = kopecks(values.principal ?? '');
      if (principal === '0') throw new Error(copy.positive);
      save({
        ...row,
        due: values.due!,
        principal,
        interest: kopecks(values.interest ?? ''),
        fee: kopecks(values.fee ?? ''),
        pinned: values.pin === 'on',
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <AccountForm close={cancel}>
      <form onSubmit={submit}>
        <h2>{copy.installment}</h2>
        <label>
          {copy.date}
          <DatePicker name="due" required defaultValue={row.due} ariaLabel={copy.due} />
        </label>
        <label>
          {copy.principal}
          <MoneyInput name="principal" required defaultValue={rubles(row.principal, false)} />
        </label>
        <label>
          {copy.interest}
          <MoneyInput name="interest" required defaultValue={rubles(row.interest, false)} />
        </label>
        <label>
          {copy.fee}
          <MoneyInput name="fee" required defaultValue={rubles(row.fee, false)} />
        </label>
        <label className="toggle">
          <input type="checkbox" name="pin" defaultChecked={row.pinned ?? true} />
          {copy.pin}
        </label>
        {error && <p role="alert">{error}</p>}
        <button>{copy.save}</button>
        {inline && (
          <button className="secondary" type="button" onClick={cancel}>
            {copy.close}
          </button>
        )}
      </form>
    </AccountForm>
  );
}

export function LoanPlan({ item, loan, date, reload }: Props) {
  const [plan, show] = useState<LoanPlanView>();
  const [rows, replace] = useState<Row[]>([]);
  const [sourceId, source] = useState('');
  const [terms, conditions] = useState<unknown>();
  const [reason, note] = useState('');
  const [prepay, setPrepay] = useState(false);
  const [amending, amend] = useState(false);
  const [entry, enter] = useState(false);
  const [edit, select] = useState<number>();
  const [review, compare] = useState<{ input: LoanProposal; impact: LoanImpact }>();
  const [busy, wait] = useAccountBusy();
  const [error, fail] = useState('');
  const [stale, expired] = useState(false);
  const offline = offlineRuntimeMeta();
  const editable = !offline && !item.archived && item.role !== 'VIEWER';
  const sources = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      item.types.some((t) => t.id === a.typeId && !['CREDIT', 'LOAN', 'RECEIVABLE', 'BROKERAGE'].includes(t.base)),
  );
  function online() {
    const offline = !!offlineRuntimeSnapshot();
    if (navigator.onLine && !offlineBlocked('previewLoan', offline) && !offlineBlocked('applyLoan', offline))
      return true;
    fail(copy.offline);
    return false;
  }
  async function run(fn: () => Promise<void>, read = false) {
    if (!read && !online()) return;
    wait(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      if (e instanceof PortfolioClientError && e.kind === 'operation-conflict') {
        expired(true);
        compare(undefined);
        fail(copy.stale);
      } else fail(e instanceof PortfolioClientError && e.kind === 'bad-data' ? copy.invalid : (e as Error).message);
    } finally {
      wait(false);
    }
  }
  function load() {
    void run(async () => {
      const data = await portfolioClient.loanPlan(item.id, loan.id);
      amend(false);
      show(data);
      replace(data.rows);
      source(data.sourceId ?? sources[0]?.id ?? '');
      conditions(data.terms);
      expired(false);
      compare(undefined);
      note(data.revision ? copy.update : copy.manualStart);
    }, true);
  }
  function close() {
    if (!busy) {
      show(undefined);
      fail('');
      compare(undefined);
      expired(false);
    }
  }
  function previewAmendment(amendment: LoanAmendment) {
    if (!plan?.sourceId) return;
    const input: LoanProposal = {
      revision: plan.revision,
      rows: plan.rows,
      sourceId: plan.sourceId,
      reason: description(amendment),
      amendment,
    };
    void run(async () => compare({ input, impact: await portfolioClient.previewLoan(item.id, loan.id, input) }));
  }
  function preview() {
    if (!plan) return;
    void run(async () => {
      const unlock = plan.rows
        .filter((p) => p.pinned && !p.locked && !rows.some((r) => r.pinned && r.due === p.due))
        .map((r) => r.due);
      const parsed = loanProposalSchema.safeParse({
        revision: plan.revision,
        rows: rows.filter((r) => !r.locked),
        sourceId,
        terms,
        reason,
        unlock,
      });
      if (!parsed.success) throw new Error(copy.incomplete);
      const input = parsed.data;
      const impact = await portfolioClient.previewLoan(item.id, loan.id, input);
      compare({ input, impact });
    });
  }
  function apply() {
    if (review)
      void run(async () => {
        await portfolioClient.applyLoan(item.id, loan.id, { ...review.input, token: review.impact.token });
        show(undefined);
        compare(undefined);
        reload();
      });
  }
  if (!plan)
    return (
      <>
        <button className="secondary" type="button" disabled={busy} onClick={load}>
          {copy.heading}
        </button>
        {error && <p role="alert">{error}</p>}
      </>
    );
  if (prepay && offline)
    return (
      <Suspense fallback={<p>{copy.loading}</p>}>
        <Simulation plan={plan} date={date} close={() => setPrepay(false)} />
      </Suspense>
    );
  if (prepay)
    return (
      <LoanPrepayment
        portfolioId={item.id}
        loanId={loan.id}
        date={date}
        sources={sources}
        sourceId={sourceId}
        close={() => setPrepay(false)}
        done={() => {
          setPrepay(false);
          show(undefined);
          reload();
        }}
      />
    );
  if (entry)
    return (
      <Suspense fallback={<p>{copy.loading}</p>}>
        <LoanInput
          item={item}
          loan={loan}
          date={date}
          local={!!offline}
          terms={terms}
          close={() => enter(false)}
          onSchedule={(incoming, nextTerms) => {
            if (!online()) {
              enter(false);
              return;
            }
            const keep = rows.filter((r) => r.locked || r.pinned);
            const merged = [...keep, ...incoming.filter((r) => !keep.some((k) => k.due === r.due))];
            replace(merged.sort((a, b) => a.due.localeCompare(b.due)));
            conditions(nextTerms);
            enter(false);
            fail(keep.length ? copy.preserve : '');
          }}
        />
      </Suspense>
    );
  if (edit !== undefined)
    return (
      <EditRow
        row={rows[edit]!}
        cancel={() => select(undefined)}
        save={(r) => {
          const copy = [...rows];
          copy[edit] = r;
          replace(copy.sort((a, b) => a.due.localeCompare(b.due)));
          select(undefined);
        }}
      />
    );
  return (
    <AccountForm close={close}>
      <div className="loan-plan">
        <h2>{loan.name}</h2>
        {review ? (
          <>
            {review.input.amendment && <p>{review.input.reason}</p>}
            <Changes impact={review.impact} />
            {review.impact.schedule && (
              <Suspense fallback={<p>{copy.loading}</p>}>
                <div className="loan-input">
                  <Summary review={{ rows: review.impact.schedule, errors: [], warnings: [] }} />
                </div>
              </Suspense>
            )}
            <button disabled={busy} onClick={apply}>
              {copy.apply}
            </button>
            <button className="secondary" disabled={busy} onClick={() => compare(undefined)}>
              {copy.back}
            </button>
          </>
        ) : amending ? (
          <>
            <LoanAmendments date={date} busy={busy || stale} preview={previewAmendment} />
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                amend(false);
                fail('');
              }}
            >
              {copy.back}
            </button>
          </>
        ) : (
          <>
            {offline && (
              <>
                <p>
                  {ru.offlineLastSync} · {new Date(offline.lastSyncAt).toLocaleString('ru-RU')}
                </p>
                <p>{copy.local}</p>
                <p>
                  {copy.source} · {item.accounts.find((a) => a.id === plan.sourceId)?.name ?? '—'}
                </p>
                <button type="button" className="secondary" onClick={() => enter(true)}>
                  {copy.calculator}
                </button>
                {'annual' in plan.terms && plan.terms.annual && plan.terms.mode !== 'import' && (
                  <button className="secondary" type="button" onClick={() => setPrepay(true)}>
                    {prepaymentRu.title}
                  </button>
                )}
              </>
            )}
            <ContractHistory history={plan.history} />
            <p>
              {plan.revision ? copy.version + plan.revision : copy.manual} · {rows.length}
              {copy.count}
            </p>
            {editable && (
              <>
                {plan.rows.some((r) => !r.locked) && (
                  <button
                    className="secondary"
                    disabled={busy || stale}
                    onClick={() => {
                      if (!online()) return;
                      amend(true);
                      fail('');
                    }}
                  >
                    {amendmentsRu.title}
                  </button>
                )}
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (online()) enter(true);
                  }}
                >
                  {copy.terms}
                </button>
                {'annual' in plan.terms && plan.terms.annual && plan.terms.mode !== 'import' ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || !sourceId || stale}
                    onClick={() => setPrepay(true)}
                  >
                    {prepaymentRu.title}
                  </button>
                ) : (
                  <p>{prepaymentRu.unavailable}</p>
                )}
                <label>
                  {copy.source}
                  <select value={sourceId} disabled={busy} onChange={(e) => source(e.target.value)}>
                    {sources.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!sources.length && <p>{copy.noSource}</p>}
                <label>
                  {copy.reason}
                  <input value={reason} maxLength={240} disabled={busy} onChange={(e) => note(e.target.value)} />
                </label>
              </>
            )}
            {rows.length > 0 && (
              <details>
                <summary>
                  {copy.rows}
                  {rows.length}
                </summary>
                {rows.map((r, i) => (
                  <details key={i}>
                    <summary>
                      {summarize(r)} {r.locked ? copy.locked : r.pinned ? copy.pinned : ''}
                    </summary>
                    <p>
                      {copy.amount}
                      {rubles(r.principal)}
                      {copy.interestPart}
                      {rubles(r.interest)}
                      {copy.feePart}
                      {rubles(r.fee)}
                    </p>
                    {editable && !r.locked && (
                      <button className="secondary" disabled={busy} onClick={() => select(i)}>
                        {copy.edit}
                      </button>
                    )}
                  </details>
                ))}
              </details>
            )}
            {plan.history.length > 0 && (
              <details>
                <summary>{copy.history}</summary>
                {plan.history.map((v) => (
                  <details key={v.revision}>
                    <summary>
                      №{v.revision} · {new Date(v.createdAt).toLocaleDateString('ru-RU')} · {v.reason}
                    </summary>
                    {v.rows.map((r) => (
                      <p key={r.due}>{summarize(r)}</p>
                    ))}
                  </details>
                ))}
              </details>
            )}
            {editable && rows.some((r) => !r.locked) && (
              <button disabled={busy || !sourceId || stale} onClick={preview}>
                {copy.compare}
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {stale && (
          <button disabled={busy} onClick={load}>
            {copy.reload}
          </button>
        )}
        <button className="plain" disabled={busy} onClick={close}>
          {copy.close}
        </button>
      </div>
    </AccountForm>
  );
}
