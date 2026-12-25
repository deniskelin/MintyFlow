import { cardRu as text } from './card-ru';
import type { Account, CreditReport } from '@mintyflow/contracts';
import { rubles } from './finance';
import { offlineRuntimeMeta } from './offline';
import { formatDateTime, today } from './timezone';
import type { Portfolio } from './workspace';
import { summarizeCards, cardView, allowanceUsage } from './card-summary';
import './card-limits.css';

const label = (date: string) => date.split('-').reverse().join('.');
const money = (value: bigint | null) => (value === null ? text.unknown : rubles(String(value)));
const titles = { interest: text.interest, fee: text.fee };
type Usage = NonNullable<CreditReport['withdrawalUsage']>['fee'];

function Limit({
  title,
  cap,
  usage,
  available,
}: {
  title: string;
  cap: string;
  usage: Usage;
  available: bigint | null;
}) {
  const { planned, excess, progress, limited } = allowanceUsage(cap, usage, available);
  return (
    <div className="card-allowance" role="group" aria-label={title}>
      <div className="card-allowance-head">
        <strong className="card-allowance-title">
          {text.withdrawn} {title.toLowerCase()} {rubles(usage.used).replace(' ₽', '')} {text.of} {rubles(cap)}
        </strong>
        {usage.next && (
          <small className="card-allowance-reset">
            {text.drawNext} {label(usage.next)}
          </small>
        )}
      </div>
      <div className="card-meter" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="card-allowance-summary">
        <span>
          {text.free} <strong>{rubles(usage.free)}</strong>
        </span>
        {limited && (
          <span>
            {text.now} · <strong>{money(available)}</strong>
          </span>
        )}
      </div>
      {planned > 0n && (
        <div className="card-allowance-plan">
          <span>
            {text.planned} <strong>{rubles(usage.planned)}</strong>
          </span>
          <span>
            {text.after} <strong>{rubles(usage.after)}</strong>
          </span>
        </div>
      )}
      {excess > 0n && (
        <span className="error">
          {text.excess} {money(excess)}
        </span>
      )}
    </div>
  );
}

function reportDay() {
  const meta = offlineRuntimeMeta();
  return today(meta ? new Date(meta.lastSyncAt) : new Date());
}
export function WithdrawalLimits({ card, report }: { card: Account; report: CreditReport }) {
  const policy = card.credit!;
  const usage = report.withdrawalUsage;
  const rule = policy.interestLimit === 'LINKED' ? policy : policy.interestLimit;
  const view = cardView({ ...card, report }, reportDay());
  if (!usage)
    return (
      <p>
        {text.drawFree} · {rubles(report.usage.free)} · {text.drawUsed} · {rubles(report.usage.used)}
        {report.usage.next && ' · ' + text.drawNext + ' ' + label(report.usage.next)}
      </p>
    );
  const paid = view.paid;
  return (
    <div className="card-allowances">
      {rule && usage.interest && (
        <div className="card-allowance-wrap">
          <Limit title={titles.interest} cap={rule.cap} usage={usage.interest} available={view.interest} />
          <small className="card-allowance-hint">{view.interest === null ? text.check : text.drawGraceHint}</small>
        </div>
      )}
      {policy.applies.length > 0 && (
        <Limit title={titles.fee} cap={policy.cap} usage={usage.fee} available={view.fee} />
      )}
      {paid && (
        <div className="card-allowance" role="group" aria-label={text.paidTitle}>
          <div className="card-allowance-head">
            <strong className="card-allowance-title">
              {text.paidTitle} · {rubles(String(paid.cap))}
            </strong>
          </div>
          <div className="card-allowance-summary">
            <span>
              {text.paidUsed} <strong>{rubles(String(paid.used))}</strong>
            </span>
            <span>
              {text.paidLeft} <strong>{rubles(String(paid.left))}</strong>
            </span>
          </div>
          {paid.exceeded && <span className="error">{text.paidExceeded}</span>}
        </div>
      )}
    </div>
  );
}

export const widgetTitle = text.widget;
export function CardSummary({ items, widget = false }: { items: Portfolio[]; widget?: boolean }) {
  const meta = offlineRuntimeMeta();
  const day = reportDay();
  const cards = items.flatMap((item) =>
    item.accounts
      .filter((a) => a.base === 'CREDIT' && !a.archivedOn && a.opening <= day)
      .map((a) => ({ ...a, portfolio: item.name, report: item.credits.find((r) => r.id === a.id) })),
  );
  if (!cards.length) return null;
  const summary = summarizeCards(cards, day);
  const total = ({ amount, count }: { amount: bigint; count: number }) =>
    count === 0
      ? text.unknown
      : money(amount) + (count < cards.length ? ' · ' + count + ' ' + text.of + ' ' + cards.length : '');
  return (
    <div className={widget ? 'tile wide card-summary' : 'card-summary'}>
      {widget && <h3>{widgetTitle}</h3>}
      {meta && (
        <p>
          {text.snapshot} {formatDateTime(new Date(meta.lastSyncAt), { dateStyle: 'short', timeStyle: 'short' })}
        </p>
      )}
      {widget ? (
        <div className="card-stats">
          <span>
            {titles.interest}
            <strong>{total(summary.interest)}</strong>
          </span>
          <span>
            {titles.fee}
            <strong>{total(summary.fee)}</strong>
          </span>
        </div>
      ) : (
        <div className="card-table" tabIndex={0} role="region" aria-label={text.summary}>
          <table>
            <caption>
              {text.asOf} {label(day)}
            </caption>
            <thead>
              <tr>
                <th>{text.card}</th>
                <th>{text.available}</th>
                <th>{titles.interest}</th>
                <th>{titles.fee}</th>
                <th>{text.grace}</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.map(({ card, available, interest, fee, paid, openBills }) => {
                const usage = card.report?.withdrawalUsage;
                return (
                  <tr key={card.id}>
                    <th scope="row">
                      {items.length > 1 && card.portfolio + ' · '}
                      {card.name}
                    </th>
                    <td data-label={text.available}>{money(available)}</td>
                    <td data-label={titles.interest}>
                      {money(interest)}
                      {usage?.interest?.next && (
                        <small>
                          {text.reset} {label(usage.interest.next)}
                        </small>
                      )}
                    </td>
                    <td data-label={titles.fee}>
                      {money(fee)}
                      {usage?.fee.next && (
                        <small>
                          {text.reset} {label(usage.fee.next)}
                        </small>
                      )}
                      {paid && (
                        <small>
                          {text.paidLeft} {rubles(String(paid.left))}
                        </small>
                      )}
                    </td>
                    <td data-label={text.grace}>
                      {openBills?.length
                        ? openBills.map((b) => (
                            <div key={b.due}>
                              {money(b.outstanding)} {text.until} {label(b.due)}
                            </div>
                          ))
                        : openBills
                          ? '—'
                          : text.unknown}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {summary.rows.length > 1 && (
              <tfoot>
                <tr>
                  <th scope="row">{text.total}</th>
                  <td data-label={text.available}>{money(summary.available)}</td>
                  <td data-label={titles.interest}>{total(summary.interest)}</td>
                  <td data-label={titles.fee}>{total(summary.fee)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
