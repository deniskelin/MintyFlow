import { useState, type FormEvent } from 'react';
import { abs, parseDateOnly, parseKopeks } from '@mintyflow/core';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { prepaymentRu as pay } from './loan-prepayment-ru';
import {
  compareMortgage,
  mortgage,
  demoForecast,
  end,
  family,
  purchase,
  start,
  type DemoEntry,
} from './demo-model';
import { demoText as t } from './demo-ru';
import { ru } from './ru';
import './demo.css';

export function DemoLauncher({
  disabled,
  label,
  className = 'secondary',
}: {
  disabled: boolean;
  label?: string | undefined;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label ?? t.open}
      </button>
      {open && (
        <Dialog close={() => setOpen(false)}>
          <Demo />
        </Dialog>
      )}
    </>
  );
}

function MortgageComparison({
  entries,
  amount,
  setAmount,
}: {
  entries: DemoEntry[];
  amount: string;
  setAmount: (value: string) => void;
}) {
  if (!entries.includes(mortgage)) return <p>{t.restore}</p>;
  let comparison: ReturnType<typeof compareMortgage>;
  try {
    comparison = compareMortgage(entries, parseKopeks(kopecks(amount)));
  } catch {
    // Incomplete amount while typing.
  }
  const low = comparison?.lowest;
  return (
    <section aria-label={pay.title}>
      <p>{t.terms}</p>
      <label>
        {t.extra}
        <MoneyInput autoComplete="off" value={amount} onValueChange={setAmount} />
      </label>
      {comparison && low ? (
        <>
          <p>
            {pay.total}
            {rubles(String(comparison.total))}
          </p>
          <strong aria-live="polite" className={low.free < 0n ? 'error' : 'success'}>
            {low.free < 0n ? t.gap : t.minimum} {rubles(String(abs(low.free)))} · {low.date.slice(8)}.12
          </strong>
          {(['before', 'term', 'payment'] as const).map((key) => {
            const option = comparison[key];
            return (
              <p key={key}>
                <strong>{pay[key]}</strong>
                <br />
                {pay.regular} · {rubles(String(option.next))}
                <br />
                {pay.count} · {option.count}
                <br />
                {pay.cost} · {rubles(String(option.cost))}
                <br />
                {key !== 'before' && (
                  <>
                    {pay.saving} · {rubles(String(option.saving))}
                  </>
                )}
              </p>
            );
          })}
        </>
      ) : (
        <p role="alert">{t.range}</p>
      )}
    </section>
  );
}

const defaultExtra = '50000';
function Demo() {
  const [amount, setAmount] = useState(defaultExtra);
  const [compare, setCompare] = useState(false);
  const [entries, setEntries] = useState(family);
  const [editing, setEditing] = useState<number | null>(null);
  if (editing !== null)
    return (
      <EntryForm
        entry={entries[editing]}
        cancel={() => setEditing(null)}
        save={(entry) => {
          const next = [...entries];
          next[editing] = entry;
          setEntries(next);
          setEditing(null);
        }}
      />
    );
  const { opening, rows, lowest, closing } = demoForecast(entries);
  const gap = lowest.free < 0n;
  return (
    <section className="demo">
      <h1>{t.title}</h1>
      <p>{t.hint}</p>
      <small>{t.context}</small>
      <p>
        {t.opening} · {rubles(String(opening))}
      </p>
      <div role="status" className={gap ? 'error' : 'success'}>
        <strong>
          {gap ? t.gap : t.minimum} {rubles(String(abs(lowest.free)))} · {lowest.date.slice(8)}.12
        </strong>
        <div>
          {t.closing} · {rubles(String(closing))}
        </div>
      </div>
      <button onClick={() => setEntries([...entries, purchase])}>{t.buy}</button>
      <div className="demo-actions">
        <button className="secondary" onClick={() => setEditing(entries.length)}>
          {t.add}
        </button>
        <button
          className="plain"
          onClick={() => {
            setEntries(family());
            setCompare(false);
            setAmount(defaultExtra);
          }}
        >
          {t.reset}
        </button>
      </div>
      <button className="secondary" aria-expanded={compare} onClick={() => setCompare(!compare)}>
        {pay.title}
      </button>
      {compare && <MortgageComparison entries={entries} amount={amount} setAmount={setAmount} />}
      {rows.map((row) => {
        const index = Number(row.id);
        const entry = entries[index]!;
        return (
          <article key={row.id} aria-label={entry.name}>
            <strong>
              {row.date.slice(8)}.12 · {entry.name}
            </strong>
            <div>
              {row.delta > 0n ? '+' : ''}
              {rubles(String(row.delta))} → {rubles(String(row.free))}
            </div>
            <div className="demo-actions">
              <button className="plain" onClick={() => setEditing(index)}>
                {t.edit}
              </button>
              <button className="plain" onClick={() => setEntries(entries.filter((_, i) => i !== index))}>
                {t.remove}
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}

function EntryForm({
  entry,
  save,
  cancel,
}: {
  entry: DemoEntry | undefined;
  save: (entry: DemoEntry) => void;
  cancel: () => void;
}) {
  const [invalid, setInvalid] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (key: string) => {
      const value = data.get(key);
      return typeof value === 'string' ? value.trim() : '';
    };
    const name = field('name');
    let amount;
    try {
      amount = parseKopeks(kopecks(field('amount')));
    } catch {
      return setInvalid(true);
    }
    if (!name || amount <= 0n) return setInvalid(true);
    save({
      name,
      amount,
      kind: data.get('kind') === 'INCOME' ? 'INCOME' : 'EXPENSE',
      due: parseDateOnly(field('due')),
    });
  }
  return (
    <form className="demo" autoComplete="off" onSubmit={submit}>
      <h1>{entry ? t.edit : t.add}</h1>
      <label>
        {t.name}
        <input name="name" required maxLength={80} defaultValue={entry?.name} />
      </label>
      <label>
        {t.kind}
        <select name="kind" defaultValue={entry?.kind}>
          <option value="EXPENSE">{t.expense}</option>
          <option value="INCOME">{t.income}</option>
        </select>
      </label>
      <label>
        {t.date}
        <input name="due" required type="date" min={start} max={end} defaultValue={entry?.due ?? start} />
      </label>
      <label>
        {t.amount}
        <MoneyInput name="amount" required defaultValue={entry && rubles(String(entry.amount), false)} />
      </label>
      {invalid && (
        <p className="error" role="alert">
          {t.invalid}
        </p>
      )}
      <div className="demo-actions">
        <button>{ru.save}</button>
        <button type="button" className="plain" onClick={cancel}>
          {ru.cancel}
        </button>
      </div>
    </form>
  );
}
