import { useState, type FormEvent } from 'react';
import { abs, parseDateOnly, parseKopeks } from '@mintyflow/core';
import { Dialog, kopecks, rubles } from './finance';
import { demoForecast, end, family, purchase, start, type DemoEntry } from './demo-model';
import { demoText as t } from './demo-ru';
import { ru } from './ru';
import './demo.css';

export function DemoLauncher({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="secondary" disabled={disabled} onClick={() => setOpen(true)}>
        {t.open}
      </button>
      {open && (
        <Dialog close={() => setOpen(false)}>
          <Demo />
        </Dialog>
      )}
    </>
  );
}

function Demo() {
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
        <button className="plain" onClick={() => setEntries(family())}>
          {t.reset}
        </button>
      </div>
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
        <input
          name="amount"
          required
          inputMode="decimal"
          defaultValue={entry && rubles(String(entry.amount), false)}
        />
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
