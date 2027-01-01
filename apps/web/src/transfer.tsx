import { currencyRu } from './currency-ru';
import { offlineRuntimeSnapshot } from './offline';
import { offlineReady } from './offline-capability';
import { loanPaymentRu as pay } from './loan-payment-ru';
import { navRu } from './navigation.ru';
import { useState, type FormEvent } from 'react';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import {
  confirmNegativeBalance,
  negativeFailure,
  negativeWritePayload,
  type NegativeConfirmationChallenge,
} from './negative-confirmation';
import { accountLabel, today } from './account-shared';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import { Reuse, tags, type Seed } from './operation-tools';
import { CancelRemainder, Progress, RemainderOptions } from './remainder';
import { DatePicker } from './date-picker';
import { formValues } from './api';

type Props = {
  payment?: boolean;
  seed?: Seed | undefined;
  copy: (data: Seed) => void;
  portfolios: Portfolio[];
  initial: string;
  initialFrom?: string | undefined;
  row?: Entry | undefined;
  date: string;
  close: () => void;
  saved: (date: string) => void;
  back: () => void;
};

export function TransferForm({
  initialFrom,
  payment,
  portfolios,
  initial,
  row,
  date,
  close,
  saved,
  back,
  seed,
  copy,
}: Props) {
  const accounts = portfolios.flatMap((p) =>
    p.accounts.map((a) => ({
      id: a.id,
      label: p.name + ' · ' + accountLabel(a),
      portfolio: p.id,
      base: p.types.find((t) => t.id === a.typeId)!.base,
      editable: !a.fx && p.role !== 'VIEWER' && !p.archived && !a.archivedOn,
    })),
  );
  const candidates = accounts.filter((a) => a.editable && a.base !== 'BROKERAGE');
  const parts = row
    ? portfolios.flatMap((p) =>
        p.rows
          .filter((r) => r.group === row.group && r.batch === row.batch && r.actual === row.actual)
          .flatMap((r) => r.parts),
      )
    : [];
  const lookup = (id: string) => accounts.find((a) => a.id === id);
  const original = lookup(parts.find((l) => l.kind === 'TRANSFER_OUT')?.accountId ?? '');
  const isDebt = (a: (typeof candidates)[number]) => a.base === 'LOAN' || a.base === 'CREDIT';
  const paymentTarget = payment ? candidates.find((a) => a.portfolio === initial && isDebt(a)) : undefined;
  const [from, source] = useState(
    original?.id ??
      seed?.from ??
      initialFrom ??
      candidates.find((a) => a.portfolio === initial && (!payment || !isDebt(a)))?.id ??
      '',
  );
  const [to, target] = useState(seed?.to ?? paymentTarget?.id ?? '');
  const recipient = parts.find((p) => p.kind === 'TRANSFER_IN');
  const fee = parts.find((p) => p.kind === 'FEE');
  const interest = parts.find((p) => p.kind === 'INTEREST');
  const [manual, setManual] = useState(false);
  const loanPayment = row?.transfer === 'LOAN_PAYMENT';
  const offline = offlineReady(row ? 'confirmTransfer' : 'createTransfer', !!offlineRuntimeSnapshot());
  const contract = recipient?.accountId
    ? portfolios.find((p) => p.loanRules?.[recipient.accountId!])?.loanRules?.[recipient.accountId]
    : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [negativeChallenge, setNegativeChallenge] = useState<NegativeConfirmationChallenge>();
  function clearError(value: string) {
    setError(value);
    setNegativeChallenge(undefined);
  }
  const debit = lookup(from),
    credit = lookup(to);
  const transfer =
    row?.transfer ??
    (debit?.base === 'LOAN'
      ? 'LOAN_RECEIPT'
      : credit?.base === 'LOAN'
        ? 'LOAN_PAYMENT'
        : debit?.base === 'CREDIT'
          ? 'WITHDRAW'
          : credit?.base === 'CREDIT'
            ? 'REPAY'
            : 'TRANSFER');
  const editable = row
    ? !row.actual &&
      parts.some((l) => l.kind === 'TRANSFER_IN') &&
      parts.some((l) => l.kind === 'TRANSFER_OUT') &&
      parts.every((l) => !!l.accountId && lookup(l.accountId)?.editable)
    : candidates.length >= 2;
  const name = row?.detached
    ? row.kind === 'TRANSFER_IN'
      ? operationsRu.removedSource
      : operationsRu.removedTarget
    : ru.transferTypes[transfer];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    setBusy(true);
    try {
      const money = (key: string) => kopecks(String(values[key] || '0'));
      const body = negativeWritePayload(
        {
          ...values,
          tags: tags(String(values.tags ?? '')),
          expectedPaid: row?.paid,
          ...(loanPayment && manual
            ? {
                allocation: {
                  principal: money('principalPart'),
                  fee: money('feePart'),
                  interest: money('interestPart'),
                },
              }
            : {}),
          ...(loanPayment ? { bankPenalty: values.bankPenalty ? money('bankPenalty') : undefined } : {}),
          from,
          to,
          transfer,
          amount: money('amount'),
          fee: money('fee'),
          creditTransfer: !!values.creditTransfer,
          rate: money('rate'),
          interest: money('interest'),
          done: !!values.done,
        },
        negativeChallenge ? confirmNegativeBalance(negativeChallenge) : undefined,
      );

      if (row) await portfolioClient.confirmTransfer(row.group ?? '', body);
      else await portfolioClient.createTransfer(body);
      saved(String(values.date));
    } catch (e) {
      const failure = negativeFailure(e);
      if (failure) {
        setError(failure.message);
        setNegativeChallenge(failure.challenge);
      } else {
        setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
        setNegativeChallenge(undefined);
      }
      setBusy(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="operation-form" onSubmit={submit} onChange={() => clearError('')}>
        <h2>{name}</h2>
        {portfolios.some((p) => p.accounts.some((a) => a.fx)) && <small>{currencyRu.viaAccount}</small>}
        {row ? (
          <div className="plan-info">
            <p>
              {operationsRu.originalPlan} · {row.planned.split('-').reverse().join('.')} · {rubles(row.amount)}
            </p>
            <Progress row={row} />
            {parts.map((p) => (
              <p key={p.kind}>
                {ru.legs[p.kind as keyof typeof ru.legs]} · {p.accountId ? lookup(p.accountId)?.label : ''} ·{' '}
                {rubles(p.delta)}
              </p>
            ))}
            {row.actual && (
              <small>
                {operationsRu.actualResult} · {row.date.split('-').reverse().join('.')}
              </small>
            )}
            {!row.actual && !editable && <p>{operationsRu.bothSides}</p>}
          </div>
        ) : (
          <>
            <button className="plain" type="button" onClick={back}>
              {ru.back}
            </button>
            {payment && !paymentTarget ? (
              <p>{navRu.missingLoan}</p>
            ) : !editable ? (
              <p>{operationsRu.twoAccounts}</p>
            ) : (
              <>
                <label>
                  {operationsRu.from}
                  <select
                    required
                    value={from}
                    name="from"
                    onChange={(event) => {
                      source(event.target.value);
                      target('');
                    }}
                  >
                    {candidates
                      .filter((a) => !payment || !isDebt(a))
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {operationsRu.to}
                  <select required value={to} name="to" onChange={(event) => target(event.target.value)}>
                    <option value="">{operationsRu.pickAccount}</option>
                    {candidates
                      .filter(
                        (a) =>
                          (!payment || isDebt(a)) &&
                          a.id !== from &&
                          !(a.base === 'LOAN' && debit?.base === 'LOAN'),
                      )
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
          </>
        )}
        {editable && (
          <>
            {row && original && (
              <label>
                {operationsRu.from}
                <select name="from" value={from} onChange={(event) => source(event.target.value)}>
                  {candidates
                    .filter(
                      (a) =>
                        a.portfolio === original.portfolio &&
                        a.id !== parts.find((p) => p.kind === 'TRANSFER_IN')?.accountId &&
                        (a.base === original.base ||
                          ![original.base, a.base].some((b) => ['CREDIT', 'LOAN', 'RECEIVABLE'].includes(b))),
                    )
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              {loanPayment ? pay.total : transfer === 'LOAN_PAYMENT' ? operationsRu.principal : ru.opAmount}
              <MoneyInput
                name="amount"
                required
                defaultValue={row ? rubles(row.outstanding, false) : seed ? rubles(seed.amount, false) : ''}
              />
            </label>
            <label>
              {ru.opDate}
              <DatePicker name="date" required defaultValue={row ? today() : date} ariaLabel={ru.opDate} />
            </label>
            {!row && (
              <>
                {transfer === 'WITHDRAW' && (
                  <label className="credit-check">
                    <input type="checkbox" name="creditTransfer" />
                    {ru.creditKinds.TRANSFER}
                  </label>
                )}
                {transfer === 'LOAN_PAYMENT' && (
                  <label>
                    {operationsRu.interest}
                    <MoneyInput name="interest" defaultValue={rubles(seed?.interest ?? '0', false)} />
                  </label>
                )}
                <div className="pin-row">
                  <label>
                    {operationsRu.fee}
                    <MoneyInput name="fee" defaultValue={rubles(seed?.fee ?? '0', false)} />
                  </label>
                  <label>
                    {operationsRu.feeRate}
                    <input name="rate" inputMode="decimal" defaultValue="0" />
                  </label>
                </div>
                <label>
                  {operationsRu.feeSource}
                  <select name="feeAccount" key={from + to} defaultValue={seed?.feeAccount ?? ''}>
                    {debit?.base !== 'LOAN' && debit?.base !== 'RECEIVABLE' && (
                      <option value="">{operationsRu.sourceDefault}</option>
                    )}
                    {candidates
                      .filter(
                        (a) =>
                          a.base !== 'LOAN' &&
                          a.base !== 'RECEIVABLE' &&
                          (a.portfolio === debit?.portfolio || a.portfolio === credit?.portfolio),
                      )
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {operationsRu.tags}
                  <input name="tags" defaultValue={seed?.tags.join(', ')} />
                </label>
                <label className="toggle">
                  <input type="checkbox" name="done" />
                  {operationsRu.markActual}
                </label>
              </>
            )}
            {row && !loanPayment && <RemainderOptions row={row} />}
            {loanPayment && (
              <>
                {!offline && row.loanPenalty === undefined && row.date < today() && (
                  <label>
                    {pay.penalty}
                    <MoneyInput name="bankPenalty" />
                  </label>
                )}
                <small>{offline ? pay.offline : pay.hint}</small>
                <small>
                  {pay.priority} ·{' '}
                  {contract?.priority === 'INTEREST'
                    ? pay.interest
                    : contract?.priority === 'PRINCIPAL'
                      ? pay.principal
                      : pay.fee}
                </small>
                <label>
                  <input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />
                  {pay.allocation}
                </label>
                {manual && (
                  <>
                    <label>
                      {pay.principal}
                      <MoneyInput name="principalPart" />
                    </label>
                    <label>
                      {pay.interest}
                      <MoneyInput name="interestPart" />
                    </label>
                    <label>
                      {pay.fee}
                      <MoneyInput name="feePart" />
                    </label>
                  </>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button disabled={busy}>
              {negativeChallenge ? operationsRu.allowNegative : row ? operationsRu.markDone : ru.save}
            </button>
            {row && !(loanPayment && offline) && (
              <CancelRemainder {...{ row, saved, busy, setBusy, setError: clearError }} />
            )}
          </>
        )}
        {row && original && recipient && parts.every((p) => !!p.accountId && lookup(p.accountId)?.editable) && (
          <Reuse
            row={row}
            saved={saved}
            template={recipient.portfolioId === original.portfolio}
            copy={() =>
              copy({
                ...row,
                from: original.id,
                to: recipient.accountId,
                feeAccount: fee?.accountId ?? null,
                fee: fee?.delta.replace('-', ''),
                interest: interest?.delta.replace('-', ''),
              })
            }
          />
        )}
      </form>
    </Dialog>
  );
}
