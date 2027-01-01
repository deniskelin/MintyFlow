import { useState, type FormEvent } from 'react';
import { accountLabel, today } from './account-shared';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import type { Entry } from './journal';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import type { Portfolio } from './workspace';
import { DatePicker } from './date-picker';
import { formValues } from './api';

export function Progress({ row }: { row: Entry }) {
  if (row.paid === '0') return null;
  return (
    <p>
      {ru.paidAmount} {rubles(row.paid)} ·{' '}
      {row.cancelled ? ru.cancelledAmount : operationsRu.outstandingAmount + ' ' + rubles(row.outstanding)}
    </p>
  );
}

export function RemainderOptions({ row }: { row: Entry }) {
  const [move, setMove] = useState(false);
  return (
    <>
      <label>
        {operationsRu.smallerAmount}
        <select name="remainder" onChange={(e) => setMove(e.target.value === 'MOVE')}>
          <option value="FINISH">{operationsRu.finishAmount}</option>
          <option value="KEEP">{operationsRu.keepAmount}</option>
          <option value="MOVE">{operationsRu.moveAmount}</option>
        </select>
      </label>
      {move && (
        <label>
          {operationsRu.nextDate}
          <DatePicker name="nextDate" required defaultValue={row.date} ariaLabel={operationsRu.nextDate} />
        </label>
      )}
    </>
  );
}

type Props = { row: Entry; saved: (date: string) => void };
export function CancelRemainder({
  row,
  saved,
  busy,
  setBusy,
  setError,
}: Props & { busy: boolean; setBusy: (value: boolean) => void; setError: (value: string) => void }) {
  const [ask, confirm] = useState(false);
  async function cancel() {
    setBusy(true);
    try {
      if (row.group)
        await portfolioClient.confirmTransfer(row.group, {
          expectedPaid: row.paid,
          cancelRemainder: true,
          date: row.date,
          amount: row.outstanding,
        });
      else
        await portfolioClient.cancelOperation(row.portfolioId, row.id, {
          expectedPaid: row.paid,
        });
      saved(row.date);
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  return ask ? (
    <div className="plan-info">
      <p>
        {operationsRu.removeFromPlan} {rubles(row.outstanding)}. {operationsRu.keepActual}
      </p>
      <button type="button" disabled={busy} onClick={cancel}>
        {operationsRu.confirmCancel}
      </button>
      <button className="plain" type="button" disabled={busy} onClick={() => confirm(false)}>
        {ru.back}
      </button>
    </div>
  ) : (
    <button className="plain" type="button" disabled={busy} onClick={() => confirm(true)}>
      {ru.cancelAmount}
    </button>
  );
}

export function DeleteOperation({ row, saved }: { row: Entry; saved: (date: string) => void }) {
  const [ask, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await portfolioClient.operationsLifecycle(row.portfolioId, { action: 'TRASH', ids: [row.id] });
      saved(row.date);
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  return ask ? (
    <div className="plan-info">
      <p>{operationsRu.deleteOperationHint}</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => void remove()}>
        {operationsRu.confirmDelete}
      </button>
      <button
        className="plain"
        type="button"
        disabled={busy}
        onClick={() => {
          setError('');
          confirm(false);
        }}
      >
        {ru.back}
      </button>
    </div>
  ) : (
    <button
      className="plain"
      type="button"
      onClick={() => {
        setError('');
        confirm(true);
      }}
    >
      {operationsRu.deleteOperation}
    </button>
  );
}

export function RefundForm({
  duplicate,
  row,
  saved,
  accounts,
  close,
  available,
}: Props & {
  accounts: Portfolio['accounts'];
  close: () => void;
  available: string;
  duplicate?: Entry | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    setBusy(true);
    try {
      const amount = kopecks(String(values.amount));
      if (BigInt(amount) > BigInt(available)) throw new Error(operationsRu.refundLimit + ' ' + rubles(available));
      await portfolioClient.refundOperation(row.portfolioId, row.id, {
        ...values,
        amount,
        expectedPaid: row.paid,
        cancelRemainder: !!values.cancelRemainder,
      });
      saved(String(values.date));
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="operation-form" onSubmit={submit}>
        <h2>
          {ru.refund} · {row.name || ru.opTypes.EXPENSE}
        </h2>
        <p>
          {operationsRu.refundLimit} {rubles(available)}. {operationsRu.refundHint}
        </p>
        <label>
          {ru.opAmount}
          <MoneyInput
            name="amount"
            defaultValue={rubles(
              duplicate && BigInt(duplicate.amount) < BigInt(available) ? duplicate.amount : available,
              false,
            )}
            required
          />
        </label>
        <label>
          {ru.opDate}
          <DatePicker name="date" defaultValue={today()} required ariaLabel={ru.opDate} />
        </label>
        <label>
          {ru.opAccount}
          <select name="accountId" required defaultValue={duplicate?.accountId ?? row.accountId ?? ''}>
            <option value="">{operationsRu.pickAccount}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </label>
        {row.outstanding !== '0' && (
          <label className="toggle">
            <input type="checkbox" name="cancelRemainder" />
            {ru.cancelAmount} · {rubles(row.outstanding)}
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>{operationsRu.planRefund}</button>
      </form>
    </Dialog>
  );
}
