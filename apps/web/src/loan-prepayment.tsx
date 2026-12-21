import { useState, type FormEvent } from 'react';
import {
  prepaymentSchema,
  type PrepaymentReview,
  type Prepayment,
  type PrepaymentApply,
} from '@mintyflow/contracts';
import { Dialog, kopecks, rubles } from './finance';
import { DatePicker } from './date-picker';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import { prepaymentRu as copy } from './loan-prepayment-ru';
import './loan-prepayment.css';

const format = (date: string) => date.split('-').reverse().join('.');
type Props = {
  portfolioId: string;
  loanId: string;
  date: string;
  sources: { id: string; name: string }[];
  sourceId: string;
  close: () => void;
  done: () => void;
};
type Strategy = PrepaymentApply['strategy'];

type Forecast = Pick<PrepaymentReview['before'], 'goals'>;
export function RepaymentGoals({ before, after }: { before: Forecast; after: Forecast }) {
  return (
    <>
      {' '}
      <strong>{copy.goals}</strong>
      {!after.goals.length && copy.none}
      {after.goals.map((goal, i) => {
        const previous = before.goals[i]!.projected;
        return (
          <p key={i}>
            {goal.name} · {format(goal.date)}
            <br />
            {goal.projected === null || previous === null ? (
              copy.outside
            ) : (
              <>
                {rubles(previous)} → {rubles(goal.projected)}
                {copy.of}
                {rubles(goal.target)}
              </>
            )}
          </p>
        );
      })}
    </>
  );
}

function Results({ review, strategy }: { review: PrepaymentReview; strategy: Strategy }) {
  const { before } = review,
    after = review[strategy];
  const metrics = [
    [copy.regular, rubles(before.payment), rubles(after.payment)],
    [copy.count, before.count, after.count],
    [copy.end, format(before.end), format(after.end)],
    [copy.cost, rubles(before.overpayment), rubles(after.overpayment)],
    [copy.saving, rubles(before.saving), rubles(after.saving)],
    [copy.free, rubles(before.free), rubles(after.free)],
    [copy.savings, rubles(before.savings), rubles(after.savings)],
    [copy.low, rubles(before.low), rubles(after.low)],
    [copy.gaps, before.gaps.length, after.gaps.length],
  ];
  return (
    <>
      <p>
        {copy.through}
        {format(review.through)}
        {copy.minimum}
        {rubles(review.minimum)}
      </p>
      <table>
        <caption>{copy.from}</caption>
        <thead>
          <tr>
            <th />
            <th>{copy.before}</th>
            <th>{after.count ? copy[strategy] : copy.full}</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, old, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{old}</td>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {after.gaps.length > 0 && (
        <details>
          <summary>
            {copy.risk} · {format(after.gaps[0]!)}
          </summary>
          {after.gaps.map(format).join(', ')}
        </details>
      )}
      <RepaymentGoals before={before} after={after} />
    </>
  );
}

export function LoanPrepayment(props: Props) {
  const { portfolioId, loanId, sources, close, done } = props;
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(props.date);
  const [sourceId, setSource] = useState(props.sourceId);
  const [strategy, choose] = useState<Strategy>('term');
  const [review, show] = useState<{ input: Prepayment; data: PrepaymentReview }>();
  const [busy, wait] = useState(false);
  const [message, notify] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    wait(true);
    notify('');
    try {
      if (review) {
        try {
          await portfolioClient.applyPrepayment(portfolioId, loanId, {
            ...review.input,
            strategy,
            token: review.data.token,
          });
          done();
          return;
        } catch (e) {
          if (!(e instanceof PortfolioClientError && e.kind === 'operation-conflict')) throw e;
          show(undefined);
          notify(copy.stale);
        }
      }
      const input = prepaymentSchema.parse({ amount: kopecks(amount), date, sourceId });
      const data = await portfolioClient.previewPrepayment(portfolioId, loanId, input);
      show({ input, data });
    } catch (e) {
      notify(e instanceof PortfolioClientError && e.kind !== 'bad-data' ? e.message : copy.invalid);
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="loan-prepayment" onSubmit={submit}>
        <h2>{copy.title}</h2>
        {message && <p role="alert">{message}</p>}
        {review ? (
          <div key={review.data.token}>
            <p>
              {format(date)} · {sources.find((a) => a.id === sourceId)?.name}
            </p>
            <p>
              {copy.total}
              <strong>{rubles(review.data.total)}</strong>
              {copy.interest}
              {rubles(review.data.interest)}
            </p>
            {review.data.term.count > 0 && (
              <fieldset disabled={busy}>
                {(['term', 'payment'] as const).map((s) => (
                  <label key={s} className="toggle">
                    <input type="radio" name="strategy" checked={strategy === s} onChange={() => choose(s)} />
                    {copy[s]}
                  </label>
                ))}
              </fieldset>
            )}
            <Results review={review.data} strategy={strategy} />
            <p>{copy.actual}</p>
            <button disabled={busy}>{copy.confirm}</button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                show(undefined);
                notify('');
              }}
            >
              {copy.back}
            </button>
          </div>
        ) : (
          <>
            <p>{copy.hint}</p>
            <label>
              {copy.amount}
              <input
                required
                disabled={busy}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label>
              {copy.date}
              <DatePicker ariaLabel={copy.date} required value={date} onChange={setDate} disabled={busy} />
            </label>
            <label>
              {copy.source}
              <select value={sourceId} disabled={busy} onChange={(e) => setSource(e.target.value)}>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy}>{copy.compare}</button>
          </>
        )}
        <button type="button" className="plain" disabled={busy} onClick={close}>
          {copy.cancel}
        </button>
      </form>
    </Dialog>
  );
}
