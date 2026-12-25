import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { cardRu as text } from './card-ru';
import { useState, type FormEvent } from 'react';
import { type Account, today } from './account-shared';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import type { CreditPolicy as Policy, CreditReport } from './contracts';
import type { Portfolio } from './workspace';
import { DatePicker, PeriodPicker } from './date-picker';
import { singleMonth, type PeriodRange } from './period';
import { CardSummary } from './card-limits';
import { availableCredit } from './card-summary';
import { Icon } from './ui';
import type { CreditSpendResponse } from '@mintyflow/contracts';

type Key = keyof typeof accountsRu.bankFields;
type BillValue = { due: string; grace: string; minimum: string };
type Values = {
  debt: string;
  available: string;
  minimum: string;
  interest: string;
  free: string;
  due: string;
  grace: string;
  bills?: BillValue[] | undefined;
};
type Comparison = { previous: Values; current: Values; charged: boolean };
export type Statement = Comparison & { date: string; at: string };
type Props = { item: Portfolio; card: Account; report: CreditReport };
const scalarKeys = ['debt', 'available', 'interest', 'free'] as const;
const label = (s: string) => s.split('-').reverse().join('.');
const format = (key: Key, value: string) => (key === 'due' ? label(value) : rubles(value));

function billsOf(values: Values): BillValue[] {
  return values.bills ?? (values.due ? [{ due: values.due, grace: values.grace, minimum: values.minimum }] : []);
}

function Differences({ previous, current, charged }: Comparison) {
  const scalarChanges = scalarKeys.filter((k) => previous[k] !== current[k]);
  const prevBills = billsOf(previous);
  const currBills = billsOf(current);
  const dues = [...new Set([...prevBills.map((b) => b.due), ...currBills.map((b) => b.due)])].sort();
  const billRows = dues.filter((due) => {
    const a = prevBills.find((b) => b.due === due);
    const b = currBills.find((x) => x.due === due);
    return JSON.stringify(a) !== JSON.stringify(b);
  });
  const changed = scalarChanges.length > 0 || billRows.length > 0;
  return (
    <div className="plan-info">
      {changed ? (
        <>
          <small>
            {accountsRu.bankBefore} → {accountsRu.bankAfter}
          </small>
          {scalarChanges.map((k) => (
            <p key={k}>
              {accountsRu.bankFields[k]}
              <br />
              {format(k, previous[k])} → <strong>{format(k, current[k])}</strong>
            </p>
          ))}
          {billRows.length > 0 && (
            <>
              <small>{accountsRu.bankBills}</small>
              {billRows.map((due) => {
                const before = prevBills.find((b) => b.due === due);
                const after = currBills.find((b) => b.due === due);
                if (!before && after)
                  return (
                    <p key={due}>
                      {accountsRu.bankBillAdded} · {label(due)} · {text.grace} {rubles(after.grace)} ·{' '}
                      {text.minimum} {rubles(after.minimum)}
                    </p>
                  );
                if (before && !after)
                  return (
                    <p key={due}>
                      {accountsRu.bankBillRemoved} · {label(due)} · {text.grace} {rubles(before.grace)} ·{' '}
                      {text.minimum} {rubles(before.minimum)}
                    </p>
                  );
                if (!before || !after) return null;
                return (
                  <p key={due}>
                    {label(due)}
                    {before.grace !== after.grace && (
                      <>
                        {' · '}
                        {text.grace} {rubles(before.grace)} → <strong>{rubles(after.grace)}</strong>
                      </>
                    )}
                    {before.minimum !== after.minimum && (
                      <>
                        {' · '}
                        {text.minimum} {rubles(before.minimum)} → <strong>{rubles(after.minimum)}</strong>
                      </>
                    )}
                  </p>
                );
              })}
            </>
          )}
        </>
      ) : (
        accountsRu.bankSame
      )}
      {charged && (
        <p>
          {accountsRu.costInterest} · {rubles(current.interest)}
        </p>
      )}
    </div>
  );
}
export function Bank({
  item,
  card,
  report,
  reload,
  navigation,
}: Props & {
  navigation?: { touch: () => void; cancel: () => void; back: () => void; exit: () => void; close: () => void };
  reload: () => void;
}) {
  const compact = !!navigation;
  const [open, show] = useState(false),
    [preview, set] = useState<Comparison>(),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const initialBills: BillValue[] = report.bills
    .filter((b) => BigInt(b.amount) > BigInt(b.paid))
    .map((b) => ({
      due: b.due,
      grace: rubles(String(BigInt(b.amount) - BigInt(b.paid)), false),
      minimum: rubles(String(BigInt(b.minimum) > BigInt(b.paid) ? BigInt(b.minimum) - BigInt(b.paid) : 0n), false),
    }));
  const [bills, setBills] = useState<BillValue[]>(initialBills);
  const blocked = offlineBlocked('reconcileCredit', !!offlineRuntimeSnapshot());
  const initial = {
    debt: report.debt,
    available: report.available,
    interest: report.interest,
    free: report.usage.free,
  };
  function openDialog() {
    setBills(initialBills);
    show(true);
  }
  function close() {
    show(false);
    set(undefined);
    fail('');
  }
  function editBill(index: number, patch: Partial<BillValue>) {
    setBills(bills.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const form_ = Object.fromEntries(form) as Record<string, string>;
    try {
      wait(true);
      fail('');
      const values = {
        debt: kopecks(form_.debt ?? ''),
        available: kopecks(form_.available ?? ''),
        interest: kopecks(form_.interest ?? ''),
        free: kopecks(form_.free ?? ''),
        bills: bills
          .filter((b) => b.due)
          .map((b) => ({ due: b.due, grace: kopecks(b.grace || '0'), minimum: kopecks(b.minimum || '0') })),
      };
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
        navigation?.close();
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
      {compact ? (
        <p hidden>
          {text.interestEstimate} · {rubles(report.interest)}
          <br />
          <small>
            {card.credit?.interest
              ? text.manual
              : text.rate + rubles(String(card.credit?.annual ?? 0), false) + text.annual + accountsRu.interestHint}
          </small>
        </p>
      ) : (
        <div className="credit-bank-info">
          <p className="credit-interest">
            {text.interestEstimate} · <strong>{rubles(report.interest)}</strong>
          </p>
          {card.credit?.interest ? (
            <small>{text.manual}</small>
          ) : (
            <details className="credit-rate">
              <summary>{text.rate + rubles(String(card.credit?.annual ?? 0), false) + text.annual.trim()}</summary>
              <p>{accountsRu.interestHint}</p>
            </details>
          )}
        </div>
      )}
      {!compact && !item.archived && item.role !== 'VIEWER' && (
        <button
          disabled={blocked}
          title={blocked ? ru.offlineUnavailable : undefined}
          className="secondary"
          onClick={openDialog}
        >
          {accountsRu.bankTitle}
        </button>
      )}
      {!compact && card.statements.length > 0 && (
        <details className="credit-history">
          <summary>
            {accountsRu.bankHistory} ({card.statements.length})
          </summary>
          {[...card.statements].reverse().map((s) => (
            <div key={s.at}>
              <strong>{label(s.date)}</strong>
              <Differences {...s} />
            </div>
          ))}
        </details>
      )}
      {(open || navigation) && (
        <Dialog
          className="account-settings"
          title={navigation ? 'Внести данные выписки' : accountsRu.bankTitle}
          description={card.name + ' · ' + label(today())}
          initialFocus=".account-back"
          size="md"
          close={() => {
            if (!busy) (navigation?.exit ?? close)();
          }}
        >
          <form className="credit-form" onSubmit={submit}>
            {navigation && (
              <button type="button" disabled={busy} className="plain account-back" onClick={navigation.back}>
                ← Настройки счёта
              </button>
            )}

            <div hidden={!!preview}>
              {scalarKeys.map((k) => (
                <label key={k}>
                  {accountsRu.bankFields[k]}, ₽
                  <MoneyInput name={k} required defaultValue={rubles(initial[k], false)} />
                </label>
              ))}
              {bills.map((b, i) => (
                <div className="credit-pair" key={i}>
                  <label>
                    {accountsRu.bankFields.due}
                    <input
                      name={'billDue' + i}
                      required
                      type="date"
                      value={b.due}
                      onChange={(e) => editBill(i, { due: e.target.value })}
                    />
                  </label>
                  <label>
                    {accountsRu.bankFields.grace}, ₽
                    <MoneyInput
                      name={'billGrace' + i}
                      required
                      value={b.grace}
                      onValueChange={(grace) => editBill(i, { grace })}
                    />
                  </label>
                  <label>
                    {accountsRu.bankFields.minimum}, ₽
                    <MoneyInput
                      name={'billMinimum' + i}
                      required
                      value={b.minimum}
                      onValueChange={(minimum) => editBill(i, { minimum })}
                    />
                  </label>
                  <button
                    className="plain icon-button"
                    type="button"
                    aria-label={accountsRu.deleteBill}
                    title={accountsRu.deleteBill}
                    onClick={() => {
                      navigation?.touch();
                      setBills(bills.filter((_, j) => j !== i));
                    }}
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  navigation?.touch();
                  setBills([...bills, { due: today(), grace: '0', minimum: '0' }]);
                }}
              >
                {accountsRu.addBill}
              </button>
              <label className="credit-check">
                <input type="checkbox" name="charged" />
                {accountsRu.bankPaid}
              </label>
            </div>
            {preview && (
              <>
                <p>{accountsRu.bankImpact}</p>
                <Differences {...preview} />
                <button type="button" className="plain" onClick={() => set(undefined)}>
                  {ru.back}
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="account-buttons">
              {navigation && !preview && (
                <button className="secondary" type="button" disabled={busy} onClick={navigation.cancel}>
                  Отмена
                </button>
              )}
              <button disabled={busy}>{preview ? accountsRu.bankApply : accountsRu.bankCompare}</button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
export function BalanceSpend({ item, card, report, reload }: Props & { reload: () => void }) {
  const [open, show] = useState(false),
    [preview, setPreview] = useState<CreditSpendResponse>(),
    [available, setAvailable] = useState(''),
    [date, setDate] = useState(today()),
    [kind, setKind] = useState('EXPENSE'),
    [categoryId, setCategoryId] = useState(''),
    [destination, setDestination] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const spendKinds = ['EXPENSE', 'FEE', 'INTEREST', 'TRANSFER', 'CORRECTION'] as const;
  const increaseKinds = ['CORRECTION', 'REFUND'] as const;
  const destinations = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      a.id !== card.id &&
      item.types.some((t) => t.id === a.typeId && !['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'].includes(t.base)),
  );
  const categories = item.categories.filter((c) => !c.archived);
  function openDialog() {
    setAvailable(rubles(report.available, false));
    setDate(today());
    setPreview(undefined);
    setKind('EXPENSE');
    setCategoryId('');
    setDestination(destinations[0]?.id ?? '');
    fail('');
    show(true);
  }
  function close() {
    show(false);
    setPreview(undefined);
    fail('');
  }
  async function compare(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      wait(true);
      fail('');
      const response = await portfolioClient.spendCredit(item.id, card.id, {
        date,
        available: kopecks(available),
        confirm: false,
      });
      setPreview(response);
      setKind(response.action === 'INCREASE' ? 'CORRECTION' : response.action === 'SPEND' ? 'EXPENSE' : 'EXPENSE');
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  async function confirm() {
    if (!preview || preview.action === 'NONE') return;
    try {
      wait(true);
      fail('');
      await portfolioClient.spendCredit(item.id, card.id, {
        date,
        available: kopecks(available),
        kind,
        ...(kind === 'EXPENSE' && categoryId ? { categoryId } : {}),
        ...(kind === 'TRANSFER' ? { destination } : {}),
        confirm: true,
        expected: preview.expected,
      });
      close();
      reload();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  if (item.archived || item.role === 'VIEWER') return null;
  const options = preview?.action === 'INCREASE' ? increaseKinds : spendKinds;
  const blocked = offlineBlocked('spendCredit', !!offlineRuntimeSnapshot());
  return (
    <>
      <button
        disabled={blocked}
        title={blocked ? ru.offlineUnavailable : undefined}
        className="secondary"
        onClick={openDialog}
      >
        {accountsRu.balanceSpendButton}
      </button>
      {open && (
        <Dialog close={close}>
          <form className="operation-form credit-form" onSubmit={compare}>
            <h2>{accountsRu.balanceSpendTitle}</h2>
            <strong>
              {card.name} · {label(date)}
            </strong>
            <div hidden={!!preview}>
              <label>
                {accountsRu.balanceSpendAvailable}
                <MoneyInput name="balanceAvailable" required value={available} onValueChange={setAvailable} />
              </label>
              <label>
                {ru.opDate}
                <DatePicker name="balanceDate" required value={date} onChange={setDate} ariaLabel={ru.opDate} />
              </label>
            </div>
            {preview && (
              <>
                <div className="plan-info">
                  <p>
                    {accountsRu.balanceSpendExpected} · {rubles(preview.expected)}
                  </p>
                  <p>
                    {accountsRu.balanceSpendActual} · {rubles(preview.actual)}
                  </p>
                  {preview.action === 'NONE' ? (
                    <p>{accountsRu.balanceSpendSame}</p>
                  ) : (
                    <>
                      <p>
                        {accountsRu.balanceSpendDifference} · {rubles(preview.difference)}
                      </p>
                      {preview.action === 'INCREASE' && <p role="status">{accountsRu.balanceSpendIncrease}</p>}
                      <label>
                        {accountsRu.balanceSpendKind}
                        <select value={kind} onChange={(e) => setKind(e.target.value)}>
                          {options.map((item) => (
                            <option key={item} value={item}>
                              {accountsRu.balanceSpendKinds[item]}
                            </option>
                          ))}
                        </select>
                      </label>
                      {preview.action === 'SPEND' && kind === 'EXPENSE' && (
                        <label>
                          {accountsRu.balanceSpendCategory}
                          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                            <option value="">{accountsRu.balanceSpendNoCategory}</option>
                            {categories.map((category) => (
                              <option key={category.id} value={category.id}>
                                {category.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {preview.action === 'SPEND' && kind === 'TRANSFER' && (
                        <label>
                          {accountsRu.balanceSpendDestination}
                          <select value={destination} onChange={(e) => setDestination(e.target.value)} required>
                            <option value="">{ru.noAccount}</option>
                            {destinations.map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                </div>
                <button type="button" className="plain" onClick={() => setPreview(undefined)}>
                  {ru.back}
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {preview ? (
              preview.action !== 'NONE' && (
                <button type="button" disabled={busy} onClick={() => void confirm()}>
                  {accountsRu.balanceSpendCreate}
                </button>
              )
            ) : (
              <button disabled={busy}>{accountsRu.bankCompare}</button>
            )}
          </form>
        </Dialog>
      )}
    </>
  );
}
export function AlertFields({ policy: t }: { policy: Policy | null }) {
  return (
    <details>
      <summary>{accountsRu.alertSettings}</summary>
      {Object.entries(ru.alertKinds).map(([v, title]) => (
        <div key={v}>
          <label className="credit-check">
            <input type="checkbox" name="alerts" value={v} defaultChecked={t?.alerts?.includes(v) ?? true} />
            {title}
          </label>
          {v === 'PAYMENT' && (
            <label>
              {accountsRu.alertDays}
              <input name="reminders" defaultValue={(t?.reminders ?? [7, 3, 1]).join(', ')} />
            </label>
          )}
          {v === 'GRACE' && (
            <label>
              {accountsRu.alertDays}
              <input name="graceDays" defaultValue={(t?.graceDays ?? [14, 7, 3, 1]).join(', ')} />
            </label>
          )}
        </div>
      ))}
    </details>
  );
}
export function warningLabels(card: Account, item: Portfolio, report: CreditReport) {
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
  const labels = [...alerts]
    .filter((k) => card.credit?.alerts?.includes(k) ?? true)
    .map((k) => ru.alertKinds[k as keyof typeof ru.alertKinds]);
  if (report.bills.some((bill) => bill.late)) labels.push(text.latePayment);
  if (
    report.bills.some((bill) => {
      const due = BigInt(bill.amount) - BigInt(bill.paid);
      const minimumDone = BigInt(bill.paid) >= BigInt(bill.minimum) && BigInt(bill.paid) > 0n;
      return due > 0n && minimumDone;
    })
  )
    labels.push(text.minimumDoneGraceLost);
  return [...new Set(labels)];
}
export function Warnings({ card, item, report }: Props) {
  const labels = warningLabels(card, item, report);
  return labels.length ? (
    <ul className="card-warnings" aria-live="polite">
      {labels.map((label, index) => (
        <li key={label + index}>
          <Icon name="warning" size={18} />
          <span>{label}</span>
        </li>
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
        {accountsRu.costTitle} · {rubles(String(sum('fee') + sum('interest')))}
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
        {accountsRu.costFees} · {rubles(String(sum('fee')))}
        <br />
        {accountsRu.costInterest} · {rubles(String(sum('interest')))}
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
      <h2>{accountsRu.cardsTitle}</h2>
      <div className="card-stats">
        {[
          [accountsRu.totalLimit, rubles(String(limit))],
          [accountsRu.cardDebt, rubles(String(debt))],
          [accountsRu.cardUsage, limit ? String((debt * 100n) / limit) + '%' : '—'],
          [accountsRu.cardAvailable, rubles(String(cards.reduce((sum, c) => sum + availableCredit(c), 0n)))],
          [accountsRu.nearest, bills.length ? label(bills[0]!.due) : '—'],
          [accountsRu.cardNext, rubles(String(next))],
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
