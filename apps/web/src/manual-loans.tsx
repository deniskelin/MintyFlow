import { lazySection } from './lazy-section';
import { AccountForm, useAccountBusy, AccountFormContext } from './account-form';
import { debtRu } from './debt-strategies-ru';
import { LoanOverdue } from './loan-overdue';
import { LoanPlan } from './loan-plan';
import { useContext, useState, type FormEvent } from 'react';
import { formValues } from './api';
import { portfolioClient } from './portfolio-client';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { DatePicker } from './date-picker';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import type { Portfolio } from './workspace';
import { accountLabel } from './account-shared';

const DebtStrategies = lazySection(async () => (await import('./debt-strategies')).default);
type Loan = Portfolio['accounts'][number];
type Props = { item: Portfolio; date: string; reload: () => void };
type Action = 'loanDue' | 'loanReturn' | 'loanWriteOff';

export function ManualLoans({ loans, ...props }: Props & { loans: Loan[] }) {
  const inline = useContext(AccountFormContext);
  const { item, date } = props;
  const [compare, open] = useState(false);
  const debts = loans.filter(
    (a) => item.types.some((t) => t.id === a.typeId && t.base === 'LOAN') && BigInt(a.balance) < 0n,
  );
  const [editor, edit] = useState<{ loan: Loan; action: Action }>();
  if (inline && editor) return <LoanEditor {...props} {...editor} close={() => edit(undefined)} />;
  if (inline && compare) return <DebtStrategies {...props} loans={debts} close={() => open(false)} />;
  return (
    <>
      {debts.length > 0 && item.role !== 'VIEWER' && !item.archived && (
        <button type="button" className="secondary" onClick={() => open(true)}>
          {debtRu.title}
        </button>
      )}
      {compare && <DebtStrategies {...props} loans={debts} close={() => open(false)} />}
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
              {loan.name} · {issued ? accountsRu.lent : accountsRu.owe} ·{' '}
              {rubles(String(issued ? BigInt(loan.balance) : -BigInt(loan.balance)))}
            </strong>
            {!issued && <LoanPlan {...props} loan={loan} />}
            {!issued && <LoanOverdue item={item} loanId={loan.id} />}
            {issued &&
              plans.map((plan) => (
                <p key={plan.id} role="status">
                  {accountsRu.loanDate} · {plan.date.split('-').reverse().join('.')} · {rubles(plan.outstanding)}
                </p>
              ))}
            {editable &&
              (plans.length ? (
                <small>{accountsRu.loanCancelPlan}</small>
              ) : (
                <div className="line">
                  {(['loanDue', 'loanReturn', 'loanWriteOff'] as const).map((action) => (
                    <button type="button" className="secondary" key={action} onClick={() => edit({ loan, action })}>
                      {accountsRu[action]}
                    </button>
                  ))}
                </div>
              ))}
          </article>
        );
      })}
      {editor && <LoanEditor {...props} {...editor} close={() => edit(undefined)} />}
    </>
  );
}

function LoanEditor({
  loan,
  item,
  date,
  reload,
  close,
  action,
}: Props & { loan: Loan; action: Action; close: () => void }) {
  const inline = useContext(AccountFormContext);
  const [busy, wait] = useAccountBusy();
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
          comment: accountsRu.loanWriteOff,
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
    <AccountForm
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="operation-form" onSubmit={submit}>
        <h2>{accountsRu[action]}</h2>
        <strong>
          {loan.name} · {rubles(loan.balance)}
        </strong>
        {action === 'loanWriteOff' ? (
          <p>
            {accountsRu.loanWriteOffHint} {date.split('-').reverse().join('.')}
          </p>
        ) : (
          <>
            {destinations.length === 0 && <p role="alert">{accountsRu.loanNoAccount}</p>}
            <label>
              {accountsRu.loanBank}
              <select name="to" required>
                {destinations.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {ru.opAmount}
              <MoneyInput name="amount" required defaultValue={rubles(loan.balance, false)} />
            </label>
            <label>
              {accountsRu.loanDate}
              <DatePicker
                name="date"
                min={loan.opening}
                required
                defaultValue={date}
                ariaLabel={accountsRu.loanDate}
              />
            </label>
            {action === 'loanDue' && <small>{accountsRu.loanReminder}</small>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>{accountsRu[action]}</button>
        {inline && (
          <button className="secondary" disabled={busy} type="button" onClick={close}>
            {ru.cancel}
          </button>
        )}
      </form>
    </AccountForm>
  );
}
