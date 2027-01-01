import { FormSection } from './form-section';
import { useEffect, useState, type FormEvent } from 'react';
import { accountLabel, today } from './account-shared';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import type { Portfolio } from './workspace';
import './series.css';
import { DatePicker } from './date-picker';
import type { Occurrence, Series as ContractSeries, SubscriptionList, SubscriptionSuggestion } from './contracts';
import { formValues } from './api';

type Unit = keyof typeof operationsRu.units;
export type ScheduleRule = {
  start: string;
  unit: Unit;
  interval?: number | undefined;
  days?: number[] | undefined;
  weekdays?: number[] | undefined;
  ordinal?: number | undefined;
  weekday?: number | undefined;
  offset?: number | undefined;
  months?: number[] | undefined;
  dates?: string[] | undefined;
  count?: number | undefined;
  until?: string | undefined;
  missing?: 'SKIP' | 'LAST' | 'CARRY' | undefined;
  weekend?: 'KEEP' | 'NEXT' | 'PREVIOUS' | 'NEAREST' | undefined;
  calendar?: 'WEEK' | 'RU' | undefined;
};
export type DateRow = Occurrence;
export type SeriesTarget = { id: string; slot?: string | undefined };
export type Series = ContractSeries;
type Plan = ContractSeries['versions'][number]['plan'];
type Props = {
  item: Portfolio;
  month: string;
  writable: boolean;
  close: () => void;
  reload: () => void;
  target?: SeriesTarget | undefined;
};
export const dottedDate = (s: string) => s.split('-').reverse().join('.');
const label = dottedDate;
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([v, t]) => (
    <option key={v} value={v}>
      {t}
    </option>
  ));
const weekdayOf = (date: string) => {
  const parsed = new Date(date + 'T00:00:00Z');
  return date.length === 10 && !Number.isNaN(parsed.getTime()) ? parsed.getUTCDay() || 7 : 1;
};
const plural = (value: number, forms: readonly string[]) => {
  const abs = Math.abs(value) % 100;
  const last = abs % 10;
  return forms[abs > 10 && abs < 20 ? 2 : last === 1 ? 0 : last >= 2 && last <= 4 ? 1 : 2];
};
const list = (items: string[], conjunction = operationsRu.scheduleDesc.and) =>
  items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' ' + conjunction + ' ' + items.at(-1);
export function defaultSchedule(start: string): ScheduleRule {
  return {
    start,
    unit: 'MONTH',
    interval: 1,
    days: [Number(start.slice(-2)) || 1],
    weekdays: [weekdayOf(start)],
    ordinal: 1,
    weekday: 1,
    offset: 0,
    missing: 'LAST',
    weekend: 'KEEP',
    calendar: 'WEEK',
  };
}
export function describeSchedule(s: ScheduleRule): string {
  const t = operationsRu.scheduleDesc;
  const interval = s.interval ?? 1;
  const days = s.days?.length ? [...s.days].sort((a, b) => a - b) : [Number(s.start.slice(-2)) || 1];
  const weekdays = s.weekdays?.length ? [...s.weekdays].sort((a, b) => a - b) : [weekdayOf(s.start)];
  const months = s.months ?? [];
  const ordinalF = (n: number) => t.intervalF[n] ?? `${n}${t.ordinalFeminineSuffix}`;
  const ordinalGen = (n: number) => t.intervalGen[n] ?? `${n}${t.ordinalGenitiveSuffix}`;
  const daysPhrase = (items: number[]) => `${list(items.map((d) => `${d}-го`))} ${t.dayNumber}`;
  const monthList = list(months.map((m) => t.monthsPrepositional[m - 1] ?? ''));
  const everyMonths = `${t.every} ${interval} ${plural(interval, t.monthWord)}`;
  const monthPeriod = months.length
    ? interval === 1
      ? `${t.in} ${monthList}`
      : `${t.in} ${monthList}, ${everyMonths}`
    : interval === 1
      ? t.eachMonth
      : `${t.eachMonthOrdinal} ${ordinalGen(interval)} ${t.monthWord[1]}`;
  let text: string;
  if (s.unit === 'DAY') {
    text = `${t.prefix} ${interval === 1 ? t.daily : `${t.every} ${interval} ${plural(interval, t.dayWord)}`}`;
  } else if (s.unit === 'WEEK') {
    const names = weekdays.map((d) => t.weekdaysDative[d - 1] ?? '');
    if (interval === 1) text = `${t.prefix} ${t.byWeekdays} ${list(names)}`;
    else if (weekdays.length === 1)
      text = `${t.prefix} ${t.everyWeekday} ${ordinalF(interval)} ${t.weekdaysAccusative[weekdays[0]! - 1] ?? ''}`;
    else
      text = `${t.prefix} ${t.byWeekdays} ${list(names)} ${t.everyWeekday} ${ordinalF(interval)} ${t.weekWord[0]}`;
  } else if (s.unit === 'MONTH') {
    text = `${t.prefix} ${daysPhrase(days)} ${monthPeriod}`;
  } else if (s.unit === 'NTH') {
    const weekday = s.weekday ?? 1;
    const ordinalIndex = s.ordinal === -1 ? 5 : Math.min(Math.max((s.ordinal ?? 1) - 1, 0), 4);
    const gender = (['m', 'm', 'f', 'm', 'f', 'f', 'n'] as const)[weekday - 1] ?? 'm';
    const ordinal = t.ordinalsAcc[gender][ordinalIndex];
    const prep = (s.ordinal ?? 1) === 2 ? t.on : t.in;
    text = `${t.prefix} ${prep} ${ordinal} ${t.weekdaysAccusative[weekday - 1] ?? ''} ${monthPeriod}`;
  } else if (s.unit === 'END') {
    const offset = s.offset ?? 0;
    const monthNames = list(months.map((m) => t.monthsGenitive[m - 1] ?? ''));
    const monthSuffix = months.length
      ? interval === 1
        ? monthNames
        : `${monthNames}, ${everyMonths}`
      : interval === 1
        ? t.eachMonth
        : `${t.eachMonthOrdinal} ${ordinalGen(interval)} ${t.monthWord[1]}`;
    text =
      offset === 0
        ? `${t.prefix} ${t.lastDay} ${monthSuffix}`
        : `${t.prefix} ${t.before} ${offset} ${plural(offset, t.dayWord)} ${t.beforeEnd} ${monthSuffix}`;
  } else if (s.unit === 'YEAR') {
    const month = Number(s.start.slice(5, 7)) || 1;
    const datePhrase =
      days.length === 1
        ? `${days[0]} ${t.monthsGenitive[month - 1] ?? ''}`
        : `${list(days.map((d) => `${d}-го`))} ${t.monthsGenitive[month - 1] ?? ''}`;
    text =
      interval === 1
        ? `${t.prefix} ${t.yearly} ${datePhrase}`
        : `${t.prefix} ${t.onceIn} ${interval} ${plural(interval, t.yearWord)} ${datePhrase}`;
  } else {
    const dates = (s.dates ?? []).map(label);
    const shown =
      dates.length > 3 ? `${dates.slice(0, 3).join(', ')} ${t.more} ${dates.length - 3}` : dates.join(', ');
    text = `${t.prefix} ${t.selectedDates} ${shown}`;
  }
  if (s.count !== undefined) text += `, ${t.total} ${s.count} ${plural(s.count, t.timesWord)}`;
  else if (s.until) text += `, ${t.until} ${label(s.until)}`;
  if (s.weekend && s.weekend !== 'KEEP') text += ` ${t.shift[s.weekend]}`;
  return text;
}
export function scheduleError(schedule: ScheduleRule): string | undefined {
  if (schedule.unit === 'WEEK' && !(schedule.weekdays ?? []).length) return operationsRu.pickWeekday;
  if (schedule.unit === 'DATES' && !(schedule.dates ?? []).length) return operationsRu.emptyDates;
  return undefined;
}
export function CalendarNotice({
  item,
  reload,
  compact = false,
}: {
  item: Portfolio;
  reload: () => void;
  compact?: boolean;
}) {
  const { changes, offer, loaded, available } = item.calendar;
  const offerText = available ? ru.calendarApplyOffer : ru.calendarOffer;
  const actionText = available ? operationsRu.calendarApply : operationsRu.calendarLoad;
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  async function apply(action: string) {
    wait(true);
    fail('');
    try {
      await portfolioClient.applyCalendar(item.id, action);
      reload();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  if (compact) {
    if (loaded) {
      return (
        <p className="calendar-compact calendar-compact-status" role="status">
          {operationsRu.calendarApplied}
        </p>
      );
    }
    return (
      <div className="calendar-compact" role="status">
        <span>{offerText}</span>
        <button type="button" disabled={busy} onClick={() => apply('LOAD')}>
          {actionText}
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  }
  if (!offer && !changes.length) return null;
  return (
    <section className="calendar-notice" role="status">
      {changes.length ? (
        <>
          <strong>{operationsRu.calendarChanged}</strong>
          <ul>
            {changes.map((c, i) => (
              <li key={i}>
                {c.name} · {label(c.before)} → {label(c.after)}
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} onClick={() => apply('SEEN')}>
            {operationsRu.calendarRead}
          </button>
        </>
      ) : (
        <>
          <span>{offerText}</span>
          <div>
            <button type="button" disabled={busy} className="plain" onClick={() => apply('DISMISS')}>
              {operationsRu.calendarDismiss}
            </button>
            <button type="button" disabled={busy} onClick={() => apply('LOAD')}>
              {actionText}
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export function Regular(props: Props) {
  const { item, month, writable, close, target } = props;
  const [selected, select] = useState<Series | undefined>(() =>
    target ? item.series.find((s) => s.id === target.id) : undefined,
  );
  const rows = item.rows.filter((r) => r.seriesId && r.date.startsWith(month) && !r.cancelled);
  const total = (key: 'income' | 'expense') => rubles(String(rows.reduce((sum, r) => sum + BigInt(r[key]), 0n)));
  return (
    <Dialog close={close}>
      <section className="operation-form series">
        {selected ? (
          <Manage {...props} series={selected} />
        ) : (
          <>
            <h2>{operationsRu.regular}</h2>
            <div className="plan-info">
              <strong>{label(month)}</strong>
              <div>
                {ru.opTypes.INCOME} · {total('income')}
              </div>
              <div>
                {ru.opTypes.EXPENSE} · {total('expense')}
              </div>
            </div>
            {writable && <CalendarNotice item={item} reload={props.reload} compact />}
            <Subscriptions item={item} writable={writable} reload={props.reload} />
            {!item.series.length && <p>{operationsRu.emptySeries}</p>}
            {item.series.map((s) => {
              const next = item.rows
                .filter((r) => r.seriesId === s.id && !r.actual && !r.cancelled && r.date >= today())
                .sort((a, b) => a.date.localeCompare(b.date))[0];
              const plan = s.versions[0]!.plan;
              return (
                <article key={s.id}>
                  <strong>
                    {plan.name} · {rubles(next?.amount ?? plan.amount)}
                  </strong>
                  <div>{describeSchedule(s.schedule)}</div>
                  <small>
                    {next
                      ? operationsRu.nextSeries +
                        ' · ' +
                        label(next.date) +
                        (next.provisional ? ' · ' + ru.provisional : '')
                      : operationsRu.noNext}
                  </small>
                  {s.pauses.map((p) => (
                    <small key={p.from}>
                      {operationsRu.pausedSeries} · {label(p.from)}
                      {p.until ? ' — ' + label(p.until) : '…'}
                    </small>
                  ))}
                  {writable && (
                    <button className="secondary" onClick={() => select(s)}>
                      {operationsRu.manageSeries}
                    </button>
                  )}
                </article>
              );
            })}
          </>
        )}
      </section>
    </Dialog>
  );
}
function Subscriptions({ item, writable, reload }: { item: Portfolio; writable: boolean; reload: () => void }) {
  const t = operationsRu.subscriptions;
  const [data, setData] = useState<SubscriptionList>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let active = true;
    portfolioClient
      .listSubscriptions(item.id)
      .then((result) => {
        if (active) {
          setData(result);
          setError('');
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof TypeError ? ru.connectionError : (err as Error).message);
      });
    return () => {
      active = false;
    };
  }, [item.id]);
  async function act(key: string, action: 'accept' | 'dismiss' | 'restore') {
    if (busy) return;
    setBusy(key + action);
    setError('');
    setNotice('');
    try {
      if (action === 'accept') {
        const result = await portfolioClient.acceptSubscription(item.id, key);
        setNotice(t.accepted[result.action]);
      } else if (action === 'dismiss') {
        await portfolioClient.dismissSubscription(item.id, key);
        setNotice(t.dismissedNotice);
      } else {
        await portfolioClient.restoreSubscription(item.id, key);
        setNotice(t.restored);
      }
      setData(await portfolioClient.listSubscriptions(item.id));
      reload();
    } catch (err) {
      setError(err instanceof TypeError ? ru.connectionError : (err as Error).message);
    } finally {
      setBusy('');
    }
  }
  return (
    <section className="subscriptions" aria-labelledby="possible-subscriptions">
      <h3 id="possible-subscriptions">{t.title}</h3>
      <p className="series-description">{t.hint}</p>
      {notice && (
        <p role="status" className="subscription-notice">
          {notice}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">{ru.wait}</p>}
      {data && !data.suggestions.length && <p>{t.empty}</p>}
      {data?.suggestions.map((suggestion) => (
        <SubscriptionCard key={suggestion.key} suggestion={suggestion} writable={writable} busy={busy} act={act} />
      ))}
      {data && data.dismissed.length > 0 && (
        <details className="subscription-dismissed">
          <summary>
            {t.dismissedTitle} · {data.dismissed.length}
          </summary>
          <ul>
            {data.dismissed.map((suggestion) => (
              <li key={suggestion.key}>
                <span>
                  <strong>{suggestion.name}</strong> · {rubles(suggestion.currentPrice)} ·{' '}
                  {label(suggestion.nextDate)}
                </span>
                {writable && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy !== ''}
                    aria-label={`${t.restore}: ${suggestion.name}`}
                    onClick={() => void act(suggestion.key, 'restore')}
                  >
                    {t.restore}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function SubscriptionCard({
  suggestion: s,
  writable,
  busy,
  act,
}: {
  suggestion: SubscriptionSuggestion;
  writable: boolean;
  busy: string;
  act: (key: string, action: 'accept' | 'dismiss' | 'restore') => Promise<void>;
}) {
  const t = operationsRu.subscriptions;
  const change = BigInt(s.priceChange);
  const hint = s.action === 'CREATE' ? t.createHint : s.action === 'UPDATE' ? t.existingHint : t.linkHint;
  return (
    <article className="subscription-card">
      <header>
        <strong>{s.name}</strong>
        <small>
          {s.accountName}
          {s.categoryName ? ' · ' + s.categoryName : ''}
        </small>
      </header>
      <dl className="subscription-facts">
        <div>
          <dt>{t.nextDate}</dt>
          <dd>{label(s.nextDate)}</dd>
        </div>
        <div>
          <dt>{t.price}</dt>
          <dd>
            {rubles(s.previousPrice)} → {rubles(s.currentPrice)}
            {change !== 0n && (
              <span className={change > 0n ? 'subscription-up' : 'subscription-down'}>
                {' '}
                {change > 0n ? '+' : '−'}
                {rubles(String(change > 0n ? change : -change))}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>{t.yearly}</dt>
          <dd>{rubles(s.yearlyEstimate)}</dd>
        </div>
        <div>
          <dt>{t.confidence}</dt>
          <dd>{s.confidence}%</dd>
        </div>
      </dl>
      <p className="subscription-reasons">{s.reasons.map((reason) => t.reasons[reason]).join(' · ')}</p>
      <p className="subscription-hint">{hint}</p>
      {s.existingSeriesPaused && <p className="subscription-paused">{t.paused}</p>}
      <details className="subscription-source">
        <summary>
          {t.source} · {s.sources.length}
        </summary>
        <ul>
          {s.sources.map((source) => (
            <li key={source.paymentId}>
              <span>
                {label(source.date)} · {source.name || '—'} · {s.accountName} · {rubles(source.amount)}
              </span>
              <small>{source.operationId}</small>
            </li>
          ))}
        </ul>
      </details>
      {writable && (
        <div className="subscription-actions">
          <button
            type="button"
            disabled={busy !== ''}
            aria-busy={busy === s.key + 'accept'}
            onClick={() => void act(s.key, 'accept')}
          >
            {t.actions[s.action]}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy !== ''}
            aria-busy={busy === s.key + 'dismiss'}
            onClick={() => void act(s.key, 'dismiss')}
          >
            {t.dismiss}
          </button>
        </div>
      )}
    </article>
  );
}

function Manage({ item, series: s, close, reload, target }: Props & { series: Series }) {
  const initial =
    s.operations.find((o) => o.slot === target?.slot) ??
    s.operations.find((o) => o.due >= today() && !o.cancelled) ??
    s.operations[0];
  const [slot, pick] = useState(initial?.slot ?? ''),
    [action, act] = useState(initial ? 'EDIT' : 'PAUSE'),
    [scope, choose] = useState(initial ? 'ONE' : 'ALL'),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const entry = s.operations.find((o) => o.slot === slot);
  const base = s.versions.filter((v) => v.from <= (scope === 'ALL' ? '' : slot)).at(-1)!.plan;
  const pause = action === 'PAUSE' || action === 'RESUME';
  const single = scope === 'ONE' || action === 'RESET';
  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const values = formValues(form);
    try {
      wait(true);
      fail('');
      await portfolioClient.changeSeries(item.id, s.id, {
        ...values,
        amount: action === 'EDIT' ? kopecks(values.amount ?? '') : undefined,
        revision: s.revision,
        action,
        slot,
        scope: single ? 'ONE' : scope,
        replace: form.has('replace'),
      });
      close();
      reload();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <form onSubmit={apply}>
      <h2>{base.name}</h2>
      <p className="series-description">{describeSchedule(s.schedule)}</p>
      <p>{operationsRu.seriesProtection}</p>
      <label>
        {operationsRu.seriesAction}
        <select name="action" value={action} onChange={(e) => act(e.target.value)}>
          {Object.entries(ru.seriesActions)
            .filter(([a]) => (a === 'RESUME' ? s.pauses.length : a !== 'RESET' || initial))
            .map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
        </select>
      </label>
      {pause ? (
        <>
          <label>
            {operationsRu.pauseFrom}
            <DatePicker name="from" defaultValue={today()} required ariaLabel={operationsRu.pauseFrom} />
          </label>
          {action === 'PAUSE' && (
            <label>
              {operationsRu.pauseUntil}
              <DatePicker name="until" clearable ariaLabel={operationsRu.pauseUntil} />
            </label>
          )}
        </>
      ) : (
        <>
          {action !== 'RESET' && (
            <label>
              {ru.seriesScope}
              <select name="scope" value={scope} onChange={(e) => choose(e.target.value)}>
                {options(initial ? ru.seriesScopes : { ALL: ru.seriesScopes.ALL })}
              </select>
            </label>
          )}
          {(single || scope === 'FUTURE') && (
            <label>
              {ru.seriesSlot}
              <select name="slot" value={slot} onChange={(e) => pick(e.target.value)}>
                {s.operations.map((o) => (
                  <option value={o.slot} key={o.slot}>
                    {label(o.slot)}
                    {o.slot !== o.due ? ' → ' + label(o.due) : ''}
                    {o.cancelled
                      ? ' · ' + operationsRu.skippedSeries
                      : o.exception
                        ? ' · ' + operationsRu.exceptionSeries
                        : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {action === 'EDIT' && (
            <div key={scope + slot}>
              {single && (
                <label>
                  {ru.opDate}
                  <DatePicker name="date" defaultValue={entry?.due} required ariaLabel={ru.opDate} />
                </label>
              )}
              <Details item={item} plan={single ? { ...base, ...entry } : base} />
            </div>
          )}
          {!single && (
            <label className="series-check">
              <input type="checkbox" name="replace" />
              {operationsRu.replaceSeries}
            </label>
          )}
          {action === 'TRASH' && <p>{operationsRu.trashSeries}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>{operationsRu.applySeries}</button>
    </form>
  );
}
function Details({ item, plan }: { item: Portfolio; plan?: Plan }) {
  return (
    <>
      <label>
        {ru.opAmount}
        <MoneyInput required name="amount" defaultValue={plan && rubles(plan.amount, false)} />
      </label>
      <label>
        {ru.opAccount}
        <select name="accountId" defaultValue={plan?.accountId ?? ''}>
          <option value="">{ru.noAccount}</option>
          {item.accounts
            .filter(
              (a) =>
                !a.archivedOn &&
                !item.types.some((t) => t.id === a.typeId && ['BROKERAGE', 'RECEIVABLE', 'LOAN'].includes(t.base)),
            )
            .map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
        </select>
      </label>
      <label>
        {operationsRu.opCategory}
        <select name="categoryId" defaultValue={plan?.categoryId ?? ''}>
          <option value="">{ru.noCategory}</option>
          {item.categories
            .filter((c) => !c.archived)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        {ru.opComment}
        <input name="comment" maxLength={2000} defaultValue={plan?.comment} />
      </label>
      {plan?.kind === 'EXPENSE' && (item.payers?.length ?? 0) > 0 && (
        <label>
          {operationsRu.payerLabel}
          <select name="payerId" defaultValue={plan?.payerId ?? ''}>
            <option value="">{operationsRu.payerUnassigned}</option>
            {item.payers!.map((payer) => (
              <option key={payer.id} value={payer.id}>
                {payer.name}
              </option>
            ))}
          </select>
          <small>{operationsRu.payerHint}</small>
        </label>
      )}
    </>
  );
}
export function ScheduleFields({ start, onChange }: { start: string; onChange: (schedule: ScheduleRule) => void }) {
  const [unit, setUnit] = useState<Unit>('MONTH');
  const [end, stop] = useState<'NEVER' | 'COUNT' | 'UNTIL'>('NEVER');
  const [interval, setInterval] = useState('1');
  const [days, setDays] = useState('');
  const [months, setMonths] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>(() => [weekdayOf(start)]);
  const [weekdaysTouched, touchWeekdays] = useState(false);
  const [ordinal, setOrdinal] = useState('1');
  const [weekday, setWeekday] = useState('1');
  const [offset, setOffset] = useState('0');
  const [dates, setDates] = useState('');
  const [count, setCount] = useState('');
  const [until, setUntil] = useState('');
  const [missing, setMissing] = useState<'SKIP' | 'LAST' | 'CARRY'>('LAST');
  const [weekend, setWeekend] = useState<'KEEP' | 'NEXT' | 'PREVIOUS' | 'NEAREST'>('KEEP');
  const [calendar, setCalendar] = useState<'WEEK' | 'RU'>('WEEK');
  useEffect(() => {
    if (!weekdaysTouched) setWeekdays([weekdayOf(start)]);
  }, [start, weekdaysTouched]);
  const parseNumbers = (value: string, max: number) =>
    [...new Set(value.split(',').map((part) => Number(part.trim())))]
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= max)
      .sort((a, b) => a - b);
  const parsedDays = parseNumbers(days, 31);
  const parsedMonths = parseNumbers(months, 12);
  const parsedInterval = Math.min(Math.max(Math.trunc(Number(interval)) || 1, 1), 365);
  const parsedOffset = Math.min(Math.max(Math.trunc(Number(offset)) || 0, 0), 27);
  const parsedOrdinal = Number(ordinal) === -1 ? -1 : Math.min(Math.max(Math.trunc(Number(ordinal)) || 1, 1), 5);
  const parsedWeekday = Math.min(Math.max(Math.trunc(Number(weekday)) || 1, 1), 7);
  const parsedCount =
    end === 'COUNT' && Number(count) >= 1 ? Math.min(Math.trunc(Number(count)), 100000) : undefined;
  const schedule: ScheduleRule = {
    start,
    unit,
    interval: parsedInterval,
    days:
      unit === 'MONTH' || unit === 'YEAR' ? (parsedDays.length ? parsedDays : [Number(start.slice(-2)) || 1]) : [1],
    weekdays: unit === 'WEEK' ? weekdays : [weekdayOf(start)],
    ordinal: parsedOrdinal,
    weekday: parsedWeekday,
    offset: parsedOffset,
    ...(parsedMonths.length ? { months: parsedMonths } : {}),
    ...(unit === 'DATES'
      ? {
          dates: dates
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean),
        }
      : {}),
    missing,
    weekend,
    calendar,
    ...(end === 'UNTIL' && until ? { until } : {}),
    ...(parsedCount !== undefined ? { count: parsedCount } : {}),
  };
  const scheduleKey = JSON.stringify(schedule);
  useEffect(() => {
    onChange(schedule);
  }, [scheduleKey, onChange]);
  return (
    <>
      <label>
        {operationsRu.repeatSchedule}
        <select
          name="unit"
          value={unit}
          onChange={(e) => {
            const next = e.target.value as Unit;
            setUnit(next);
            setMissing(next === 'NTH' ? 'SKIP' : 'LAST');
          }}
        >
          {options(operationsRu.units)}
        </select>
      </label>
      {unit === 'DATES' && (
        <label>
          {operationsRu.datesList}
          <input name="dates" required value={dates} onChange={(e) => setDates(e.target.value)} />
        </label>
      )}
      {unit === 'WEEK' && (
        <fieldset>
          <legend>{operationsRu.weekDays}</legend>
          {ru.weekdayNames.map((day, i) => (
            <label key={day}>
              <input
                type="checkbox"
                name="weekdays"
                value={i + 1}
                checked={weekdays.includes(i + 1)}
                onChange={(e) => {
                  touchWeekdays(true);
                  setWeekdays((previous) =>
                    e.target.checked
                      ? [...previous, i + 1].sort((a, b) => a - b)
                      : previous.filter((value) => value !== i + 1),
                  );
                }}
              />
              {day}
            </label>
          ))}
        </fieldset>
      )}
      {unit === 'NTH' && (
        <div className="series-pair">
          <label>
            {operationsRu.ordinal}
            <select name="ordinal" value={ordinal} onChange={(e) => setOrdinal(e.target.value)}>
              {operationsRu.ordinals.map((d, i) => (
                <option key={d} value={i === 5 ? -1 : i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            {operationsRu.weekDays}
            <select name="weekday" value={weekday} onChange={(e) => setWeekday(e.target.value)}>
              {ru.weekdayNames.map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {unit === 'END' && (
        <label>
          {operationsRu.offset}
          <input
            type="number"
            name="offset"
            min="0"
            max="27"
            value={offset}
            onChange={(e) => setOffset(e.target.value)}
          />
        </label>
      )}
      <FormSection key={unit} title={operationsRu.moreSeries}>
        {unit !== 'DATES' && (
          <label>
            {operationsRu.interval}
            <input
              name="interval"
              type="number"
              min="1"
              max="365"
              value={interval}
              onChange={(e) => setInterval(e.target.value)}
            />
          </label>
        )}
        {['MONTH', 'YEAR'].includes(unit) && (
          <label>
            {operationsRu.monthDays}
            <input
              name="days"
              placeholder={start.slice(-2)}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </label>
        )}
        {['MONTH', 'NTH', 'END'].includes(unit) && (
          <label>
            {operationsRu.monthsSeries}
            <input name="months" placeholder="3, 6, 9" value={months} onChange={(e) => setMonths(e.target.value)} />
          </label>
        )}
        {['MONTH', 'YEAR', 'NTH'].includes(unit) && (
          <label>
            {operationsRu.missingDay}
            <select
              name="missing"
              value={missing}
              onChange={(e) => setMissing(e.target.value as 'SKIP' | 'LAST' | 'CARRY')}
            >
              {options(
                unit === 'NTH'
                  ? { SKIP: operationsRu.missingRules.SKIP, LAST: operationsRu.missingRules.LAST }
                  : operationsRu.missingRules,
              )}
            </select>
          </label>
        )}
        <label>
          {operationsRu.restDays}
          <select
            name="weekend"
            value={weekend}
            onChange={(e) => setWeekend(e.target.value as 'KEEP' | 'NEXT' | 'PREVIOUS' | 'NEAREST')}
          >
            {options(operationsRu.shiftRules)}
          </select>
        </label>
        <label>
          {operationsRu.calendarRule}
          <select name="calendar" value={calendar} onChange={(e) => setCalendar(e.target.value as 'WEEK' | 'RU')}>
            {options(operationsRu.workRules)}
          </select>
        </label>
      </FormSection>
      <label>
        {operationsRu.endRule}
        <select value={end} onChange={(e) => stop(e.target.value as 'NEVER' | 'COUNT' | 'UNTIL')}>
          {options(operationsRu.stopRules)}
        </select>
      </label>
      {end === 'UNTIL' && (
        <label>
          {operationsRu.stopRules.UNTIL}
          <DatePicker
            name="until"
            required
            min={start}
            value={until}
            onChange={(next) => next && setUntil(next)}
            ariaLabel={operationsRu.stopRules.UNTIL}
          />
        </label>
      )}
      {end === 'COUNT' && (
        <label>
          {operationsRu.stopRules.COUNT}
          <input
            name="count"
            required
            type="number"
            min="1"
            max="100000"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
      )}
    </>
  );
}
