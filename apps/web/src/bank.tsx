import { offlineRuntimeSnapshot } from './offline';
import { cardRu as text } from './card-ru';
import { useState, type FormEvent } from 'react';
import { today, type Account } from './accounts';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import type { CreditReport, Policy } from './credit';
import type { Portfolio } from './workspace';
import { PeriodPicker } from './date-picker';
import { singleMonth, type PeriodRange } from './period';
import { formValues } from './api';
import { CardSummary } from './card-limits';
import { availableCredit } from './card-summary';

type Key = keyof typeof ru.bankFields;
type Values = Record<Key, string>;
type Comparison = { previous: Values; current: Values; charged: boolean };
export type Statement = Comparison & { date: string; at: string };
type Props = { item: Portfolio; card: Account; report: CreditReport };
const keys = Object.keys(ru.bankFields) as Key[];
const label = (s: string) => s.split('-').reverse().join('.');
const format = (key: Key, value: string) => (key === 'due' ? label(value) : rubles(value));

function Differences({ previous, current, charged }: Comparison) {
  const changes = keys.filter((k) => previous[k] !== current[k]);
  return (
    <div className="plan-info">
      {changes.length ? (
        <>
          <small>
            {ru.bankBefore} → {ru.bankAfter}
          </small>
          {changes.map((k) => (
            <p key={k}>
              {ru.bankFields[k]}
              <br />
              {format(k, previous[k])} → <strong>{format(k, current[k])}</strong>
            </p>
          ))}
        </>
      ) : (
        ru.bankSame
      )}
      {charged && (
        <p>
          {ru.costInterest} · {rubles(current.interest)}
        </p>
      )}
    </div>
  );
}
export function Bank({ item, card, report, reload }: Props & { reload: () => void }) {
  const [open, show] = useState(false),
    [preview, set] = useState<Comparison>(),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const bill = report.bills.find((b) => BigInt(b.amount) > BigInt(b.paid));
  const initial: Values = {
    debt: report.debt,
    available: report.available,
    interest: report.interest,
    minimum: report.minimum,
    free: report.usage.free,
    due: bill?.due ?? today(),
    grace: bill ? String(BigInt(bill.amount) - BigInt(bill.paid)) : '0',
  };
  function close() {
    show(false);
    set(undefined);
    fail('');
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      wait(true);
      fail('');
      const form_ = formValues(form);
      const values = Object.fromEntries(
        keys.map((k) => [k, k === 'due' ? (form_[k] ?? '') : kopecks(form_[k] ?? '')]),
      );
      const response = await portfolioClient.reconcileCredit(item.id, card.id, {
        ...values,
        charged: form.has('charged'),
        revision: card.creditRevision,
        confirm: !!preview,
        expected: preview?.previous,
      });
      if (!preview) {
        if ('previous' in response) set(response);
      } else {
        close();
        reload();
      }
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <p>
        {ru.interestEstimate} · {rubles(report.interest)}
        <br />
        <small>
          {card.credit?.interest
            ? text.manual
            : text.rate + rubles(String(card.credit?.annual ?? 0), false) + text.annual + ru.interestHint}
        </small>
      </p>
      {!item.archived && item.role !== 'VIEWER' && (
        <button
          disabled={!!offlineRuntimeSnapshot()}
          title={offlineRuntimeSnapshot() ? ru.offlineUnavailable : undefined}
          className="secondary"
          onClick={() => show(true)}
        >
          {ru.bankTitle}
        </button>
      )}
      {card.statements.length > 0 && (
        <details>
          <summary>
            {ru.bankHistory} ({card.statements.length})
          </summary>
          {[...card.statements].reverse().map((s) => (
            <div key={s.at}>
              <strong>{label(s.date)}</strong>
              <Differences {...s} />
            </div>
          ))}
        </details>
      )}
      {open && (
        <Dialog close={close}>
          <form className="operation-form credit-form" onSubmit={submit}>
            <h2>{ru.bankTitle}</h2>
            <strong>
              {card.name} · {label(today())}
            </strong>
            <div hidden={!!preview}>
              {keys.map((k) =>
                k === 'due' ? (
                  <label key={k}>
                    {ru.bankFields[k]}
                    <input name={k} required type="date" defaultValue={initial[k]} />
                  </label>
                ) : (
                  <label key={k}>
                    {ru.bankFields[k]}, ₽
                    <MoneyInput name={k} required defaultValue={rubles(initial[k], false)} />
                  </label>
                ),
              )}
              <label className="credit-check">
                <input type="checkbox" name="charged" />
                {ru.bankPaid}
              </label>
            </div>
            {preview && (
              <>
                <p>{ru.bankImpact}</p>
                <Differences {...preview} />
                <button type="button" className="plain" onClick={() => set(undefined)}>
                  {ru.back}
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button disabled={busy}>{preview ? ru.bankApply : ru.bankCompare}</button>
          </form>
        </Dialog>
      )}
    </>
  );
}
export function AlertFields({ policy: t }: { policy: Policy | null }) {
  return (
    <details>
      <summary>{ru.alertSettings}</summary>
      {Object.entries(ru.alertKinds).map(([v, title]) => (
        <div key={v}>
          <label className="credit-check">
            <input type="checkbox" name="alerts" value={v} defaultChecked={t?.alerts?.includes(v) ?? true} />
            {title}
          </label>
          {v === 'PAYMENT' && (
            <label>
              {ru.alertDays}
              <input name="reminders" defaultValue={(t?.reminders ?? [7, 3, 1]).join(', ')} />
            </label>
          )}
          {v === 'GRACE' && (
            <label>
              {ru.alertDays}
              <input name="graceDays" defaultValue={(t?.graceDays ?? [14, 7, 3, 1]).join(', ')} />
            </label>
          )}
        </div>
      ))}
    </details>
  );
}
export function Warnings({ card, item, report }: Props) {
  const alerts = new Set(report.alerts);
  if (report.draws.some((d) => d.over)) alerts.add('CAP');
  if (report.usage.exceeded) alerts.add('CAP');
  for (const r of item.rows) {
    if (r.actual) continue;
    if (r.shortfalls.some((s) => s.accountId === card.id)) alerts.add('LIMIT');
    if (
      r.transfer === 'REPAY' &&
      r.parts.some((p) => p.accountId === card.id) &&
      (r.shortfalls.length || BigInt(r.free) < 0n)
    )
      alerts.add('SHORT');
  }
  const enabled = [...alerts].filter((k) => card.credit?.alerts?.includes(k) ?? true);
  return enabled.length ? (
    <ul aria-live="polite">
      {enabled.map((k) => (
        <li key={k}>{ru.alertKinds[k as keyof typeof ru.alertKinds]}</li>
      ))}
    </ul>
  ) : null;
}
export function Costs({ reports, date }: { reports: CreditReport[]; date: string }) {
  const defaultPeriod = singleMonth(date);
  const [period, changePeriod] = useState<PeriodRange>(defaultPeriod);
  const from = period.from;
  const to = period.to;
  const costs = reports.flatMap((r) => r.costs).filter((c) => c.date >= from && c.date <= to);
  const sum = (k: 'interest' | 'fee') => costs.reduce((s, c) => s + BigInt(c[k]), 0n);
  return (
    <details>
      <summary>
        {ru.costTitle} · {rubles(String(sum('fee') + sum('interest')))}
      </summary>
      <div className="credit-pair">
        <PeriodPicker
          value={period}
          onApply={changePeriod}
          onReset={() => changePeriod(defaultPeriod)}
          canReset={
            period.mode !== defaultPeriod.mode ||
            period.from !== defaultPeriod.from ||
            period.to !== defaultPeriod.to
          }
          ariaLabel={ru.period}
        />
      </div>
      <p>
        {ru.costFees} · {rubles(String(sum('fee')))}
        <br />
        {ru.costInterest} · {rubles(String(sum('interest')))}
      </p>
    </details>
  );
}
export function CreditSummary({ items, date }: { items: Portfolio[]; date: string }) {
  const cards = items.flatMap((item) =>
    item.accounts.filter((a) => !a.archivedOn && item.types.some((t) => t.id === a.typeId && t.base === 'CREDIT')),
  );
  if (!cards.length) return null;
  const reports = items.flatMap((i) => i.credits);
  const bills = reports
    .flatMap((r) => r.bills)
    .filter((b) => BigInt(b.amount) > BigInt(b.paid))
    .sort((a, b) => a.due.localeCompare(b.due));
  const limit = cards.reduce((s, c) => s + BigInt(c.limit), 0n),
    debt = cards.reduce((s, c) => s + (BigInt(c.balance) < 0n ? -BigInt(c.balance) : 0n), 0n);
  const next = bills
    .filter((b) => b.due >= date && Date.parse(b.due) - Date.parse(date) <= 30 * 86400000)
    .reduce((sum, b) => sum + BigInt(b.amount) - BigInt(b.paid), 0n);
  return (
    <section className="sheet cards">
      <h2>{ru.cardsTitle}</h2>
      <div className="card-stats">
        {[
          [ru.totalLimit, rubles(String(limit))],
          [ru.cardDebt, rubles(String(debt))],
          [ru.cardUsage, limit ? String((debt * 100n) / limit) + '%' : '—'],
          [ru.cardAvailable, rubles(String(cards.reduce((sum, c) => sum + availableCredit(c), 0n)))],
          [ru.nearest, bills.length ? label(bills[0]!.due) : '—'],
          [ru.cardNext, rubles(String(next))],
        ].map(([k, v]) => (
          <span key={k}>
            {k}
            <strong>{v}</strong>
          </span>
        ))}
      </div>
      <CardSummary items={items} />
      <Costs reports={reports} date={date} />
    </section>
  );
}
