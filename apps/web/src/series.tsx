import { useState, type FormEvent } from 'react';
import { today } from './accounts';
import { Dialog, finance, kopecks, rubles } from './finance';
import { ru } from './ru';
import type { Portfolio } from './workspace';
import './series.css';

type Unit = keyof typeof ru.units;
type Plan = {
  name: string;
  kind: 'INCOME' | 'EXPENSE';
  amount: string;
  categoryId: string | null;
  accountId: string | null;
  comment: string;
};
export type Series = {
  id: string;
  revision: number;
  schedule: {
    start: string;
    unit: Unit;
    interval: number;
    days: number[];
    weekdays: number[];
    ordinal: number;
    weekday: number;
    offset: number;
  };
  versions: { from: string; plan: Plan }[];
};
type DateRow = { slot: string; scheduled: string; date: string; provisional: boolean };
type Props = { item: Portfolio; month: string; writable: boolean; close: () => void; reload: () => void };
const label = (s: string) => s.split('-').reverse().join('.');
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([v, t]) => (
    <option key={v} value={v}>
      {t}
    </option>
  ));
function describe(s: Series['schedule']) {
  const extra =
    s.unit === 'MONTH' || s.unit === 'YEAR'
      ? s.days.join(', ')
      : s.unit === 'WEEK'
        ? s.weekdays.map((d) => ru.weekdayNames[d - 1]).join(', ')
        : s.unit === 'NTH'
          ? ru.ordinals[s.ordinal === -1 ? 5 : s.ordinal - 1] + ' ' + ru.weekdayNames[s.weekday - 1]
          : s.unit === 'END'
            ? '−' + s.offset
            : '';
  return [ru.units[s.unit], extra, s.interval > 1 ? ru.interval + ' ' + s.interval : '']
    .filter(Boolean)
    .join(' · ');
}
export function Regular(props: Props) {
  const { item, month, writable, close } = props;
  const [adding, add] = useState(false);
  const rows = item.rows.filter((r) => r.seriesId && r.date.startsWith(month) && !r.cancelled);
  const total = (key: 'income' | 'expense') => rubles(String(rows.reduce((sum, r) => sum + BigInt(r[key]), 0n)));
  return (
    <Dialog close={close}>
      <section className="operation-form series">
        {adding ? (
          <Create {...props} />
        ) : (
          <>
            <h2>{ru.regular}</h2>
            <div className="plan-info">
              <strong>{label(month)}</strong>
              <div>
                {ru.opTypes.INCOME} · {total('income')}
              </div>
              <div>
                {ru.opTypes.EXPENSE} · {total('expense')}
              </div>
            </div>
            {writable && <button onClick={() => add(true)}>{ru.newSeries}</button>}
            {!item.series.length && <p>{ru.emptySeries}</p>}
            {item.series.map((s) => {
              const next = item.rows
                .filter((r) => r.seriesId === s.id && !r.actual && !r.cancelled && r.date >= today())
                .sort((a, b) => a.date.localeCompare(b.date))[0];
              const plan = s.versions[0].plan;
              return (
                <article key={s.id}>
                  <strong>
                    {plan.name} · {rubles(next?.amount ?? plan.amount)}
                  </strong>
                  <div>{describe(s.schedule)}</div>
                  <small>
                    {next
                      ? ru.nextSeries + ' · ' + label(next.date) + (next.provisional ? ' · ' + ru.provisional : '')
                      : ru.noNext}
                  </small>
                </article>
              );
            })}
          </>
        )}
      </section>
    </Dialog>
  );
}
function Details({ item, plan }: { item: Portfolio; plan?: Plan }) {
  return (
    <>
      <label>
        {ru.opAmount}
        <input required name="amount" inputMode="decimal" defaultValue={plan && rubles(plan.amount, false)} />
      </label>
      <label>
        {ru.opAccount}
        <select name="accountId" defaultValue={plan?.accountId ?? ''}>
          <option value="">{ru.noAccount}</option>
          {item.accounts
            .filter(
              (a) =>
                !a.archivedOn &&
                !item.types.some((t) => t.id === a.typeId && ['BROKERAGE', 'LOAN'].includes(t.base)),
            )
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        {ru.opCategory}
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
    </>
  );
}
function Rule() {
  const [unit, set] = useState<Unit>('MONTH');
  const [end, stop] = useState('NEVER');
  const [start, begin] = useState(today());
  return (
    <>
      <label>
        {ru.startSeries}
        <input type="date" name="start" required value={start} onChange={(e) => begin(e.target.value)} />
      </label>
      <label>
        {ru.repeat}
        <select name="unit" value={unit} onChange={(e) => set(e.target.value as Unit)}>
          {options(ru.units)}
        </select>
      </label>
      {unit === 'DATES' && (
        <label>
          {ru.datesList}
          <input name="dates" required />
        </label>
      )}
      {unit === 'WEEK' && (
        <fieldset key={start}>
          <legend>{ru.weekDays}</legend>
          {ru.weekdayNames.map((day, i) => (
            <label key={day}>
              <input
                type="checkbox"
                name="weekdays"
                value={i + 1}
                defaultChecked={new Date(start).getUTCDay() === (i + 1) % 7}
              />
              {day}
            </label>
          ))}
        </fieldset>
      )}
      {unit === 'NTH' && (
        <div className="series-pair">
          <label>
            {ru.ordinal}
            <select name="ordinal">
              {ru.ordinals.map((d, i) => (
                <option key={d} value={i === 5 ? -1 : i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ru.weekDays}
            <select name="weekday">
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
          {ru.offset}
          <input type="number" name="offset" min="0" max="27" defaultValue="0" />
        </label>
      )}
      <details key={unit}>
        <summary>{ru.moreSeries}</summary>
        {unit !== 'DATES' && (
          <label>
            {ru.interval}
            <input name="interval" type="number" min="1" max="365" defaultValue="1" />
          </label>
        )}
        {['MONTH', 'YEAR'].includes(unit) && (
          <label>
            {ru.monthDays}
            <input name="days" placeholder={start.slice(-2)} />
          </label>
        )}
        {['MONTH', 'NTH', 'END'].includes(unit) && (
          <label>
            {ru.monthsSeries}
            <input name="months" placeholder="3, 6, 9" />
          </label>
        )}
        {['MONTH', 'YEAR', 'NTH'].includes(unit) && (
          <label>
            {ru.missingDay}
            <select name="missing" defaultValue={unit === 'NTH' ? 'SKIP' : 'LAST'}>
              {options(
                unit === 'NTH' ? { SKIP: ru.missingRules.SKIP, LAST: ru.missingRules.LAST } : ru.missingRules,
              )}
            </select>
          </label>
        )}
        <label>
          {ru.restDays}
          <select name="weekend">{options(ru.shiftRules)}</select>
        </label>
        <label>
          {ru.calendarRule}
          <select name="calendar">{options(ru.workRules)}</select>
        </label>
      </details>
      <label>
        {ru.endRule}
        <select value={end} onChange={(e) => stop(e.target.value)}>
          {options(ru.stopRules)}
        </select>
      </label>
      {end === 'UNTIL' && (
        <label>
          {ru.stopRules.UNTIL}
          <input name="until" required type="date" min={start} />
        </label>
      )}
      {end === 'COUNT' && (
        <label>
          {ru.stopRules.COUNT}
          <input name="count" required type="number" min="1" max="100000" />
        </label>
      )}
    </>
  );
}
function Create({ item, close, reload }: Props) {
  const [rows, show] = useState<DateRow[]>(),
    [all, expand] = useState(false),
    [value, set] = useState('0'),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const v = Object.fromEntries(form) as Record<string, string>;
    const path = '/' + item.id + '/series';
    try {
      wait(true);
      fail('');
      const amount = kopecks(v.amount);
      if (amount === '0') throw new Error(ru.invalidMoney);
      const schedule = {
        unit: v.unit,
        start: v.start,
        until: v.until,
        missing: v.missing,
        weekend: v.weekend,
        calendar: v.calendar,
        weekdays: v.unit === 'WEEK' ? form.getAll('weekdays').map(Number) : undefined,
        dates: v.dates?.split(',').map((d) => d.trim()),
        ...Object.fromEntries(
          ['interval', 'ordinal', 'weekday', 'offset', 'count'].filter((k) => v[k]).map((k) => [k, Number(v[k])]),
        ),
        ...Object.fromEntries(['days', 'months'].filter((k) => v[k]).map((k) => [k, v[k].split(',').map(Number)])),
      };
      const body = { ...v, amount, schedule };
      if (!rows) {
        const dates = await finance(path + '/preview', body);
        if (!dates.length) throw new Error(ru.emptyDates);
        set(amount);
        show(dates);
        expand(false);
      } else {
        await finance(path, body);
        close();
        reload();
      }
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  const visible = rows?.slice(0, all ? undefined : 5);
  return (
    <form onSubmit={submit}>
      <h2>{ru.newSeries}</h2>
      <div hidden={!!rows}>
        <label>
          {ru.opTitle}
          <input name="name" required maxLength={80} />
        </label>
        <label>
          {ru.opKind}
          <select name="kind" defaultValue="EXPENSE">
            {options(ru.opTypes)}
          </select>
        </label>
        <Details item={item} />
        <Rule />
      </div>
      {rows && visible && (
        <>
          <strong>{all ? ru.allDates : ru.firstDates}</strong>
          <ol>
            {visible.map((r) => (
              <li key={r.slot}>
                {r.slot !== r.date && label(r.slot) + ' → '}
                {label(r.date)}
                <small>
                  {[
                    r.slot !== r.scheduled && ru.missingMoved,
                    r.date !== r.scheduled && ru.dayMoved,
                    r.provisional && ru.provisional,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            ))}
          </ol>
          <p>
            {ru.sumDates} · <strong>{rubles(String(BigInt(value) * BigInt(visible.length)))}</strong>
          </p>
          {rows.length > 5 && (
            <button type="button" className="plain" onClick={() => expand(!all)}>
              {all ? ru.firstDates : ru.allDates}
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              show(undefined);
              fail('');
            }}
          >
            {ru.back}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>{rows ? ru.saveSeries : ru.previewSeries}</button>
    </form>
  );
}
