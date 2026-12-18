import { useState, type FormEvent } from 'react';
import { envelopeSchema, type Envelope, type Portfolio } from './contracts';
import { finance, kopecks, rubles } from './finance';
import { formatMonthTitle } from './period';
import { ru } from './ru';
import { today } from './timezone';
import './envelopes.css';

const text = ru.envelopes;

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
}

export function Envelopes({ item, reload }: { item: Portfolio; reload: () => void }) {
  const categories = item.categories.filter((category) => !category.archived);
  const writable = item.role !== 'VIEWER' && !item.archived;
  const [editingId, setEditingId] = useState<string>();
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [month, setMonth] = useState(today().slice(0, 7));
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const showForm = formOpen || Boolean(editingId);
  const envelopes = [...item.envelopes].sort(
    (a, b) => a.month.localeCompare(b.month) || a.createdAt.localeCompare(b.createdAt),
  );

  function resetForm(keepOpen = false) {
    setEditingId(undefined);
    setCategoryId(categories[0]?.id ?? '');
    setMonth(today().slice(0, 7));
    setAmount('');
    setFormOpen(keepOpen);
  }
  function startEdit(envelope: Envelope) {
    setEditingId(envelope.id);
    setCategoryId(envelope.categoryId);
    setMonth(envelope.month);
    setAmount(rubles(envelope.amount, false));
    setError('');
    setNotice('');
    setFormOpen(true);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let kopeksValue: string;
    try {
      kopeksValue = kopecks(amount, false);
      if (BigInt(kopeksValue) <= 0n) throw new Error('amount');
    } catch {
      setError(text.invalidAmount);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await finance('/' + item.id + '/envelopes', envelopeSchema, {
        categoryId: editingId
          ? (item.envelopes.find((envelope) => envelope.id === editingId)?.categoryId ?? categoryId)
          : categoryId,
        month: editingId ? (item.envelopes.find((envelope) => envelope.id === editingId)?.month ?? month) : month,
        amount: kopeksValue,
      });
      setNotice(text.saved);
      resetForm();
      reload();
    } catch (e) {
      setError(errorMessage(e, text.saveFailed));
    } finally {
      setBusy(false);
    }
  }
  async function remove(envelope: Envelope) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await finance('/' + item.id + '/envelopes/' + envelope.id + '/remove', null, {});
      if (editingId === envelope.id) resetForm();
      reload();
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sheet envelopes">
      <div className="section-head">
        <h2>{text.title}</h2>
        {writable && (
          <button
            type="button"
            className="secondary"
            aria-expanded={showForm}
            aria-controls="envelope-form"
            disabled={!categories.length}
            onClick={() => {
              setError('');
              setNotice('');
              if (showForm) resetForm();
              else resetForm(true);
            }}
          >
            {showForm ? ru.cancel : text.add}
          </button>
        )}
      </div>
      <p className="section-hint">{text.hint}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="envelopes-notice">
          {notice}
        </p>
      )}
      {envelopes.length === 0 ? (
        <p className="section-empty">{text.empty}</p>
      ) : (
        <ul className="envelopes-list">
          {envelopes.map((envelope) => {
            const category = item.categories.find((entry) => entry.id === envelope.categoryId);
            return (
              <li key={envelope.id}>
                <span>
                  <strong>{category?.name ?? '—'}</strong>
                  <small>{formatMonthTitle(envelope.month + '-01')}</small>
                </span>
                <span className="envelopes-value">
                  <strong>{rubles(envelope.amount)}</strong>
                  {writable && (
                    <span className="envelopes-actions">
                      <button
                        className="plain"
                        type="button"
                        disabled={busy}
                        aria-label={
                          text.edit +
                          ': ' +
                          (category?.name ?? '') +
                          ', ' +
                          formatMonthTitle(envelope.month + '-01')
                        }
                        onClick={() => startEdit(envelope)}
                      >
                        {text.edit}
                      </button>
                      <button
                        className="plain"
                        type="button"
                        disabled={busy}
                        aria-label={text.remove}
                        title={text.remove}
                        onClick={() => void remove(envelope)}
                      >
                        ×
                      </button>
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {writable && showForm && (
        <form id="envelope-form" className="envelopes-form" onSubmit={(event) => void save(event)}>
          <label>
            {text.category}
            <select
              value={categoryId}
              disabled={Boolean(editingId)}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {text.month}
            <input
              type="month"
              value={month}
              disabled={Boolean(editingId)}
              onChange={(event) => setMonth(event.target.value)}
            />
          </label>
          <label>
            {text.amount}
            <input
              inputMode="decimal"
              required
              placeholder={text.amountPlaceholder}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <div className="envelopes-form-actions">
            <button type="submit" disabled={busy || !categoryId || !month}>
              {text.save}
            </button>
            <button className="secondary" type="button" disabled={busy} onClick={() => resetForm()}>
              {ru.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
