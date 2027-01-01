import { AccountForm, useAccountBusy } from './account-form';
import { useState, type FormEvent } from 'react';
import { debtInputSchema, type DebtInput, type DebtReview, type DebtApply } from '@mintyflow/contracts';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { DatePicker } from './date-picker';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import type { Portfolio } from './workspace';
import { accountLabel } from './account-shared';
import { debtRu as ru } from './debt-strategies-ru';
import { RepaymentGoals } from './loan-prepayment';
import { prepaymentRu } from './loan-prepayment-ru';
import './loan-prepayment.css';

const format = (date: string) => date.split('-').reverse().join('.');
type Props = { item: Portfolio; loans: Portfolio['accounts']; date: string; reload: () => void; close: () => void };
type Strategy = DebtApply['strategy'];
function Results({
  review,
  selected,
  choose,
}: {
  review: DebtReview;
  selected: Strategy;
  choose: (s: Strategy) => void;
}) {
  const { before, options } = review;
  const current = options.find((o) => o.strategy === selected)!;
  const metrics = [
    [ru.spent, rubles(before.spent), rubles(current.spent)],
    [ru.end, before.end && format(before.end), current.end && format(current.end)],
    [ru.payments, before.payments, current.payments],
    [ru.total, rubles(before.total), rubles(current.total)],
    [ru.cost, rubles(before.overpayment), rubles(current.overpayment)],
    [prepaymentRu.free, rubles(before.free), rubles(current.free)],
    [prepaymentRu.savings, rubles(before.savings), rubles(current.savings)],
    [ru.low, rubles(before.low), rubles(current.low)],
    [ru.gaps, before.gaps.length, current.gaps.length],
  ];
  return (
    <>
      <p>
        {ru.through} {format(review.through)} · {ru.threshold} {rubles(review.minimum)}
      </p>
      {review.excluded.length > 0 && (
        <p>
          {ru.excluded} · {review.excluded.map((d) => d.name + ' · ' + ru.reasons[d.reason]).join('; ')}
        </p>
      )}
      {!before.debts.length ? (
        <p>{ru.empty}</p>
      ) : (
        <>
          <p>{ru.scope}</p>
          <p>
            {ru.search} · {review.searched}. {ru.bound} {review.limit}. {ru.extra}
          </p>
          <fieldset>
            {options.map((o) => (
              <label key={o.strategy} className="toggle">
                <input
                  type="radio"
                  name="strategy"
                  checked={o.strategy === selected}
                  onChange={() => choose(o.strategy)}
                  aria-label={ru[o.strategy]}
                />
                <span>
                  <strong>{ru[o.strategy]}</strong> · {o.end && format(o.end)}
                  <br />
                  {ru.cost} {rubles(o.overpayment)} · {ru.gaps} {o.gaps.length}
                  {!o.reachable && (
                    <>
                      {' '}
                      · <strong>{ru.unreachable}</strong>
                    </>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
          <table>
            <thead>
              <tr>
                <th />
                <th>{ru.before}</th>
                <th>{ru[selected]}</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map(([title, a, b]) => (
                <tr key={title}>
                  <th scope="row">{title}</th>
                  <td>{a}</td>
                  <td>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {before.end && before.end > review.through && <p>{ru.outside}</p>}
          {current.spent === '0' && <p>{ru.short}</p>}
          {current.gaps.length > 0 && (
            <details>
              <summary>
                {ru.unreachable} · {format(current.gaps[0]!)}
              </summary>
              <p>{current.gaps.map(format).join(', ')}</p>
            </details>
          )}
          <RepaymentGoals before={before} after={current} />
          <strong>{ru.details}</strong>
          {current.debts.map((d, i) => (
            <p key={d.id}>
              {i + 1}. <strong>{d.name}</strong> · {d.annual / 100}% · {ru.balance} {rubles(d.principal)}
              <br />
              {ru.spent} {rubles(d.upfront)}{' '}
              {d.interest !== '0' && (
                <>
                  ({ru.interest} {rubles(d.interest)})
                </>
              )}{' '}
              · {ru.next} {rubles(d.next)} · {format(d.end)}
            </p>
          ))}
          <p>{ru.plan}</p>
        </>
      )}
    </>
  );
}
export default function DebtStrategies({ item, date: initial, loans, close, reload }: Props) {
  const sources = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      item.types.some((t) => t.id === a.typeId && !['CREDIT', 'LOAN', 'RECEIVABLE', 'BROKERAGE'].includes(t.base)),
  );
  const [amount, setAmount] = useState(''),
    [date, setDate] = useState(initial),
    [sourceId, source] = useState(sources[0]?.id ?? '');
  const [order, reorder] = useState(loans);
  const [review, show] = useState<{ input: DebtInput; data: DebtReview }>();
  const [selected, choose] = useState<Strategy>('rate');
  const [busy, wait] = useAccountBusy(),
    [error, fail] = useState('');
  function move(i: number, j: number) {
    const list = [...order];
    list.splice(j, 0, ...list.splice(i, 1));
    reorder(list);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const offline = !!offlineRuntimeSnapshot();
    if (!navigator.onLine || offlineBlocked('previewDebts', offline) || offlineBlocked('applyDebts', offline)) {
      fail(ru.offline);
      return;
    }
    wait(true);
    fail('');
    try {
      const input =
        review?.input ??
        debtInputSchema.parse({ amount: kopecks(amount), date, sourceId, order: order.map((a) => a.id) });
      if (review) {
        try {
          await portfolioClient.applyDebts(item.id, { ...input, token: review.data.token, strategy: selected });
          close();
          reload();
          return;
        } catch (err) {
          if (!(err instanceof PortfolioClientError && err.kind === 'operation-conflict')) throw err;
          show(undefined);
        }
      }
      show({ input, data: await portfolioClient.previewDebts(item.id, input) });
      if (review) fail(ru.stale);
    } catch (err) {
      fail(err instanceof PortfolioClientError && err.kind !== 'bad-data' ? err.message : ru.invalid);
    } finally {
      wait(false);
    }
  }
  return (
    <AccountForm
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="loan-prepayment" onSubmit={submit}>
        <h2>{ru.title}</h2>
        {error && <p role="alert">{error}</p>}
        {review ? (
          <div key={review.data.token}>
            <p>
              {format(date)} · {review.data.sourceName} · {rubles(review.input.amount)}
            </p>
            <Results
              review={review.data}
              selected={selected}
              choose={(s) => {
                if (!busy) choose(s);
              }}
            />
            <button disabled={busy || !review.data.options.find((o) => o.strategy === selected)?.reachable}>
              {ru.confirm}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                show(undefined);
                fail('');
              }}
            >
              {ru.back}
            </button>
          </div>
        ) : (
          <>
            <p>{ru.hint}</p>
            <label>
              {ru.amount}
              <MoneyInput required disabled={busy} value={amount} onValueChange={setAmount} />
            </label>
            <label>
              {ru.date}
              <DatePicker ariaLabel={ru.date} required value={date} onChange={setDate} disabled={busy} />
            </label>
            <label>
              {ru.source}
              <select required value={sourceId} disabled={busy} onChange={(e) => source(e.target.value)}>
                {sources.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a)}
                  </option>
                ))}
              </select>
            </label>
            <fieldset disabled={busy}>
              <legend>{ru.order}</legend>
              {order.map((a, i) => (
                <div className="line" key={a.id}>
                  {i + 1}. {accountLabel(a)}
                  <button type="button" className="plain" disabled={!i} onClick={() => move(i, i - 1)}>
                    {ru.up}
                  </button>
                  <button
                    type="button"
                    className="plain"
                    disabled={i === order.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    {ru.down}
                  </button>
                </div>
              ))}
            </fieldset>
            <p>{ru.methods}</p>
            <button disabled={busy}>{ru.compare}</button>
          </>
        )}
        <button type="button" className="plain" disabled={busy} onClick={close}>
          {ru.cancel}
        </button>
      </form>
    </AccountForm>
  );
}
