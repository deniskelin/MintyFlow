import { cardRu as text } from './card-ru';
import { useState } from 'react';
import type { Account, CreditReport } from '@mintyflow/contracts';
import type { Portfolio } from './workspace';
import { TransferForm } from './transfer';
import { rubles } from './finance';
import { today } from './timezone';
import { Icon } from './ui';

const label = (date: string) => date.split('-').reverse().join('.');
type Props = {
  item: Portfolio;
  card: Account;
  report: CreditReport;
  reload: () => void;
  busy: boolean;
  offer: (card: Account, bill: { due: string; amount: string }) => void;
};

export function CardObligations({ item, card, report, reload, busy, offer }: Props) {
  const [pay, setPay] = useState(false);
  const policy = card.credit!;
  const open = report.bills.filter((b) => BigInt(b.amount) > BigInt(b.paid));
  const first = open[0];
  const source = item.accounts.find((a) => a.id === policy.source && !a.archivedOn);
  const close = () => setPay(false);
  const editable = !item.archived && item.role !== 'VIEWER';
  const canPay = editable && (first || BigInt(report.debt) > 0n);
  return (
    <>
      {open.map((bill, index) => {
        const due = BigInt(bill.amount) - BigInt(bill.paid);
        const auto = policy.planning === 'AUTO' ? BigInt(bill.remaining) : 0n;
        const gap = due - BigInt(bill.covered) - auto;
        const minimumLeft =
          BigInt(bill.minimum) > BigInt(bill.paid) ? BigInt(bill.minimum) - BigInt(bill.paid) : 0n;
        const minimumDone = BigInt(bill.paid) >= BigInt(bill.minimum) && BigInt(bill.paid) > 0n;
        return (
          <div className="card-obligation" key={bill.due}>
            <div className="card-obligation-head">
              <div className="card-obligation-deadline">
                <small>{text.deadline}</small>
                <strong>{label(bill.due)}</strong>
              </div>
              {index === 0 && canPay && (
                <button className="secondary" onClick={() => setPay(true)}>
                  {text.repay}
                </button>
              )}
            </div>
            <div className="card-obligation-figures">
              <div className="card-obligation-figure card-obligation-primary">
                <small>{text.grace}</small>
                <strong>{rubles(String(due))}</strong>
              </div>
              <div className="card-obligation-figure">
                <small>{text.minimum}</small>
                <strong>{rubles(String(minimumLeft))}</strong>
              </div>
              <div className="card-obligation-figure">
                <small>{text.gap}</small>
                <strong>{rubles(String(gap > 0n ? gap : 0n))}</strong>
              </div>
            </div>
            {minimumDone && due > 0n && (
              <p role="alert" className="card-warning">
                <Icon name="warning" size={18} />
                <span>
                  {text.minimumDoneGraceLost}
                  {BigInt(report.interest) > 0n ? ` · ${text.interestEstimate} ${rubles(report.interest)}` : ''}
                </span>
              </p>
            )}
            {!minimumDone && BigInt(bill.paid) > 0n && <p>{text.minimumPending}</p>}
            <details className="card-obligation-plan">
              <summary>{text.plan}</summary>
              <p>
                {text.cardPaid} · {rubles(bill.paid)}
                <br />
                {text.cardCovered} · {rubles(bill.covered)}
                <br />
                {policy.planning === 'AUTO' ? text.cardAuto : text.cardRemaining} · {rubles(bill.remaining)}
              </p>
              {editable && policy.planning === 'OFFER' && bill.remaining !== '0' && (
                <button disabled={busy} onClick={() => offer(card, { due: bill.due, amount: bill.remaining })}>
                  {text.cardOffer}
                </button>
              )}
            </details>
          </div>
        );
      })}
      {!open.length && canPay && (
        <div className="card-obligation-standalone">
          <button className="secondary" onClick={() => setPay(true)}>
            {text.repay}
          </button>
        </div>
      )}
      {report.bills
        .filter((bill) => bill.late)
        .map((bill) => (
          <p role="alert" className="card-warning" key={'late-' + bill.due}>
            <Icon name="warning" size={18} />
            <span>
              {text.latePayment} · {label(bill.due)}
            </span>
          </p>
        ))}
      {pay && (
        <TransferForm
          payment
          portfolios={[item]}
          initial={item.id}
          date={today()}
          seed={{
            kind: 'TRANSFER_IN',
            name: '',
            accountId: card.id,
            categoryId: null,
            comment: '',
            tags: [],
            splits: [],
            from: source?.id,
            to: card.id,
            amount: first ? String(BigInt(first.amount) - BigInt(first.paid)) : report.debt,
          }}
          close={close}
          back={close}
          copy={close}
          saved={() => {
            close();
            reload();
          }}
        />
      )}
    </>
  );
}
