import { cardRu as text } from './card-ru';
import type { Account, CreditReport } from '@mintyflow/contracts';
import { rubles } from './finance';
import { offlineRuntimeMeta } from './offline';
import { formatDateTime, today } from './timezone';
import type { Portfolio } from './workspace';
import { summarizeCards, cardAvailability } from './card-summary';
import { ru } from './ru';
import './card-limits.css';

const label = (date: string) => date.split('-').reverse().join('.');
const money = (value: bigint | null) => (value === null ? text.unknown : rubles(String(value)));
const titles = { interest: text.interest, fee: text.fee };
type Usage = NonNullable<CreditReport['withdrawalUsage']>['fee'];
function paidUsage(policy: { cap?: string; paidCap?: string } | null | undefined, usage: Usage) {
  const paidCap = BigInt(policy?.paidCap ?? '0');
  if (paidCap <= 0n) return null;
  const cap = BigInt(policy?.cap ?? '0');
  const used = BigInt(usage.used) + BigInt(usage.planned);
  const over = used > cap ? used - cap : 0n;
  return {
    cap: paidCap,
    used: over,
    left: over < paidCap ? paidCap - over : 0n,
    exceeded: over > paidCap,
  };
}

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
  const excess = BigInt(usage.used) + BigInt(usage.planned) - BigInt(cap);
  return (
    <div className="card-allowance" role="group" aria-label={title}>
      <strong>
        {text.withdrawn} {title.toLowerCase()} {rubles(usage.used).replace(' ₽', '')} {text.of} {rubles(cap)}
      </strong>
      <span>
        {text.free} {rubles(usage.free)}
      </span>
      <span>
        {text.planned} {rubles(usage.planned)}
      </span>
      <span>
        {text.after} {rubles(usage.after)}
      </span>
      {excess > 0n && (
        <span className="error">
          {text.excess} {money(excess)}
        </span>
      )}
      <span>
        {text.now} · {money(available)}
      </span>
      {usage.next && (
        <small>
          {ru.drawNext} {label(usage.next)}
        </small>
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
  const row = cardAvailability({ ...card, report }, reportDay());
  if (!usage)
    return (
      <p>
        {ru.drawFree} · {rubles(report.usage.free)} · {ru.drawUsed} · {rubles(report.usage.used)}
        {report.usage.next && ' · ' + ru.drawNext + ' ' + label(report.usage.next)}
      </p>
    );
  const paid = paidUsage(policy, usage.fee);
  return (
    <div className="card-allowances">
      {rule && usage.interest && (
        <div>
          <Limit title={titles.interest} cap={rule.cap} usage={usage.interest} available={row.interest} />
          <small>{row.interest === null ? text.check : ru.drawGraceHint}</small>
        </div>
      )}
      {policy.applies.length > 0 && (
        <Limit title={titles.fee} cap={policy.cap} usage={usage.fee} available={row.fee} />
      )}
      {paid && (
        <div className="card-allowance" role="group" aria-label={text.paidTitle}>
          <strong>
            {text.paidTitle} · {rubles(String(paid.cap))}
          </strong>
          <span>
            {text.paidUsed} {rubles(String(paid.used))}
          </span>
          <span>
            {text.paidLeft} {rubles(String(paid.left))}
          </span>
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
              {summary.rows.map(({ card, available, interest, fee }) => {
                const usage = card.report?.withdrawalUsage;
                const paid = usage ? paidUsage(card.credit, usage.fee) : null;
                const bills = card.report?.bills.filter((b) => BigInt(b.amount) > BigInt(b.paid));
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
                      {bills?.length
                        ? bills.map((b) => (
                            <div key={b.due}>
                              {money(BigInt(b.amount) - BigInt(b.paid))} {text.until} {label(b.due)}
                            </div>
                          ))
                        : bills
                          ? '—'
                          : text.unknown}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{text.total}</th>
                <td data-label={text.available}>{money(summary.available)}</td>
                <td data-label={titles.interest}>{total(summary.interest)}</td>
                <td data-label={titles.fee}>{total(summary.fee)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
