import { debtRu } from './debt-strategies-ru';
import { LoanOverdue } from './loan-overdue';
import { LoanPlan } from './loan-plan';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { formValues } from './api';
import { portfolioClient } from './portfolio-client';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { DatePicker } from './date-picker';
import { ru } from './ru';
import type { Portfolio } from './workspace';

const DebtStrategies = lazy(() => import('./debt-strategies'));
type Loan = Portfolio['accounts'][number];
type Props = { item: Portfolio; date: string; reload: () => void };
type Action = 'loanDue' | 'loanReturn' | 'loanWriteOff';

export function ManualLoans({ loans, ...props }: Props & { loans: Loan[] }) {
  const { item, date } = props;
  const [compare, open] = useState(false);
  const debts = loans.filter(
    (a) => item.types.some((t) => t.id === a.typeId && t.base === 'LOAN') && BigInt(a.balance) < 0n,
  );
  const [editor, edit] = useState<{ loan: Loan; action: Action }>();
  return (
    <>
      {debts.length > 0 && item.role !== 'VIEWER' && !item.archived && (
        <button type="button" className="secondary" onClick={() => open(true)}>
          {debtRu.title}
        </button>
      )}
      {compare && (
        <Suspense>
          <DebtStrategies {...props} loans={debts} close={() => open(false)} />
        </Suspense>
      )}
      {loans.map((loan) => {
        const issued = item.types.some((t) => t.id === loan.typeId && t.base === 'RECEIVABLE');
        const plans = item.rows.filter(
          (r) => !r.actual && r.parts.some((p) => p.kind === 'TRANSFER_OUT' && p.accountId === loan.id),
        );
        const editable =
          issued && item.role !== 'VIEWER' && !item.archived && loan.opening <= date && BigInt(loan.balance) > 0n;
        return (
          <article key={loan.id}>
            <strong>
              {loan.name} · {issued ? ru.lent : ru.owe} ·{' '}
              {rubles(String(issued ? BigInt(loan.balance) : -BigInt(loan.balance)))}
            </strong>
            {!issued && <LoanPlan {...props} loan={loan} />}
            {!issued && <LoanOverdue item={item} loanId={loan.id} />}
            {issued &&
              plans.map((plan) => (
                <p key={plan.id} role="status">
                  {ru.loanDate} · {plan.date.split('-').reverse().join('.')} · {rubles(plan.outstanding)}
                </p>
              ))}
            {editable &&
              (plans.length ? (
                <small>{ru.loanCancelPlan}</small>
              ) : (
                <div className="line">
                  {(['loanDue', 'loanReturn', 'loanWriteOff'] as const).map((action) => (
                    <button type="button" className="secondary" key={action} onClick={() => edit({ loan, action })}>
                      {ru[action]}
                    </button>
                  ))}
                </div>
              ))}
          </article>
        );
      })}
      {editor && <LoanDialog {...props} {...editor} close={() => edit(undefined)} />}
    </>
  );
}

function LoanDialog({
  loan,
  item,
  date,
  reload,
  close,
  action,
}: Props & { loan: Loan; action: Action; close: () => void }) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const destinations = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      item.types.some((t) => t.id === a.typeId && !['BROKERAGE', 'LOAN', 'RECEIVABLE', 'CREDIT'].includes(t.base)),
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = formValues(new FormData(event.currentTarget));
    wait(true);
    try {
      if (action === 'loanWriteOff') {
        await portfolioClient.reconcileAccount(item.id, loan.id, {
          date,
          balance: '0',
          expected: loan.balance,
          comment: ru.loanWriteOff,
        });
      } else {
        const amount = kopecks(data.amount ?? '');
        if (BigInt(amount) <= 0n || BigInt(amount) > BigInt(loan.balance)) throw new Error(ru.loanTooMuch);
        await portfolioClient.createTransfer({
          date: data.date,
          amount,
          transfer: 'TRANSFER',
          from: loan.id,
          to: data.to,
          done: action === 'loanReturn',
        });
      }
      close();
      reload();
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="operation-form" onSubmit={submit}>
        <h2>{ru[action]}</h2>
        <strong>
          {loan.name} · {rubles(loan.balance)}
        </strong>
        {action === 'loanWriteOff' ? (
          <p>
            {ru.loanWriteOffHint} {date.split('-').reverse().join('.')}
          </p>
        ) : (
          <>
            {destinations.length === 0 && <p role="alert">{ru.loanNoAccount}</p>}
            <label>
              {ru.loanBank}
              <select name="to" required>
                {destinations.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {ru.opAmount}
              <MoneyInput name="amount" required defaultValue={rubles(loan.balance, false)} />
            </label>
            <label>
              {ru.loanDate}
              <DatePicker name="date" min={loan.opening} required defaultValue={date} ariaLabel={ru.loanDate} />
            </label>
            {action === 'loanDue' && <small>{ru.loanReminder}</small>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>{ru[action]}</button>
      </form>
    </Dialog>
  );
}
