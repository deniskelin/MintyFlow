import { useState, type FormEvent } from 'react';
import { today } from './accounts';
import { Dialog, finance, kopecks, rubles } from './finance';
import type { Entry } from './journal';
import { ru } from './ru';
import type { Portfolio } from './workspace';
import { DatePicker } from './date-picker';
import { idResponse } from './contracts';
import { formValues } from './api';

export function Progress({ row }: { row: Entry }) {
  if (row.paid === '0') return null;
  return (
    <p>
      {ru.paidAmount} {rubles(row.paid)} ·{' '}
      {row.cancelled ? ru.cancelledAmount : ru.outstandingAmount + ' ' + rubles(row.outstanding)}
    </p>
  );
}

export function RemainderOptions({ row }: { row: Entry }) {
  const [move, setMove] = useState(false);
  return (
    <>
      <label>
        {ru.smallerAmount}
        <select name="remainder" onChange={(e) => setMove(e.target.value === 'MOVE')}>
          <option value="FINISH">{ru.finishAmount}</option>
          <option value="KEEP">{ru.keepAmount}</option>
          <option value="MOVE">{ru.moveAmount}</option>
        </select>
      </label>
      {move && (
        <label>
          {ru.nextDate}
          <DatePicker name="nextDate" required defaultValue={row.date} ariaLabel={ru.nextDate} />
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
        await finance('/transfers/' + row.group + '/confirm', null, {
          expectedPaid: row.paid,
          cancelRemainder: true,
          date: row.date,
          amount: row.outstanding,
        });
      else
        await finance('/' + row.portfolioId + '/operations/' + row.id + '/cancel', null, {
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
        {ru.removeFromPlan} {rubles(row.outstanding)}. {ru.keepActual}
      </p>
      <button type="button" disabled={busy} onClick={cancel}>
        {ru.confirmCancel}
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
      if (BigInt(amount) > BigInt(available)) throw new Error(ru.refundLimit + ' ' + rubles(available));
      await finance('/' + row.portfolioId + '/operations/' + row.id + '/refund', idResponse, {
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
          {ru.refundLimit} {rubles(available)}. {ru.refundHint}
        </p>
        <label>
          {ru.opAmount}
          <input
            name="amount"
            inputMode="decimal"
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
            <option value="">{ru.pickAccount}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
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
        <button disabled={busy}>{ru.planRefund}</button>
      </form>
    </Dialog>
  );
}
