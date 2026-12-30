import { monthlyContribution, MAX_WORKING_MONTHS } from '@mintyflow/core';
import { ItemIcon } from './icon-picker';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Envelope, Portfolio } from './contracts';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { MonthPicker } from './date-picker';
import { addMonths, formatMonthTitle } from './period';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { SectionHeader, portfolioSections } from './account-shared';
import { Icon } from './ui';
import { today } from './timezone';
import './envelopes.css';

const text = accountsRu.envelopes;
function recommendation(value: string, start: string, end: string) {
  if (!start || end < start) return '';
  try {
    return rubles(String(monthlyContribution(BigInt(kopecks(value, false)), start, end)));
  } catch {
    return '';
  }
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
}

export function Envelopes({
  initialMonth = today().slice(0, 7),
  item,
  reload,
  open = true,
  onToggle,
}: {
  initialMonth?: string;
  item: Portfolio;
  reload: () => void;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
}) {
  const section = portfolioSections.envelopes;
  const categories = item.categories.filter((category) => !category.archived);
  const writable = item.role !== 'VIEWER' && !item.archived;
  const [editingId, setEditingId] = useState<string>();
  const [formOpen, setFormOpen] = useState(false);
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [target, setTarget] = useState(initialMonth);
  const [month, setMonth] = useState(initialMonth);
  const [draft, setDraft] = useState<Record<string, string>>();
  const [fund, setFund] = useState(false);
  const [deadline, setDeadline] = useState('');
  const available = categories.filter(
    (category) =>
      !item.envelopes.some(
        (row) => row.categoryId === category.id && row.deadline && row.month <= target && target <= row.deadline,
      ),
  );
  const canFill = (row: { categoryId: string }) => available.some((category) => category.id === row.categoryId);
  const previous = target
    ? item.envelopes.filter((row) => !row.deadline && row.month === addMonths(target, -1).slice(0, 7))
    : [];
  const template = item.envelopeTemplate ?? [];
  const batchAction = useRef('');
  function closeBatch() {
    setDraft(undefined);
    requestAnimationFrame(() => {
      document
        .getElementById(section)
        ?.querySelector<HTMLButtonElement>(`[data-batch="${batchAction.current}"]`)
        ?.focus();
    });
  }
  function fill(action: string, rows: readonly { categoryId: string; amount: string }[]) {
    setError('');
    setNotice('');
    batchAction.current = action;
    setDraft(Object.fromEntries(rows.map((row) => [row.categoryId, rubles(row.amount, false)])));
  }
  async function submitBatch(asTemplate: boolean) {
    setError('');
    setNotice('');
    let entries;
    try {
      entries = available.flatMap(({ id }) => {
        const value = draft?.[id]?.trim();
        if (!value) return [];
        const amount = kopecks(value, false);
        if (BigInt(amount) <= 0n) throw new Error();
        return [{ categoryId: id, amount }];
      });
      if (!entries.length) throw new Error();
    } catch {
      setError(text.invalidAmount);
      return;
    }
    setBusy(true);
    try {
      await portfolioClient.batchEnvelopes(item.id, { month: target, template: asTemplate, entries });
      setNotice(asTemplate ? text.templateSaved : text.batchSaved);
      closeBatch();
      reload();
    } catch (err) {
      setError(errorMessage(err, text.saveFailed));
    } finally {
      setBusy(false);
    }
  }
  const [rollover, setRollover] = useState<NonNullable<Envelope['rollover']>>('RETURN');
  const [cap, setCap] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const returnFocus = useRef<HTMLElement | null>(null);
  const categorySelect = useRef<HTMLSelectElement>(null);
  const envelopes = [...item.envelopes].sort(
    (a, b) => a.month.localeCompare(b.month) || a.createdAt.localeCompare(b.createdAt),
  );

  function rememberFocus() {
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
  }
  function restoreFocus() {
    const target = returnFocus.current;
    returnFocus.current = null;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else {
        const root = document.getElementById(section);
        (
          root?.querySelector<HTMLElement>('.envelopes-add') ?? document.getElementById(section + '-heading')
        )?.focus();
      }
    });
  }
  function resetForm() {
    setEditingId(undefined);
    setCategoryId(categories[0]?.id ?? '');
    setMonth(target);
    setFund(false);
    setDeadline('');
    setAmount('');
    setRollover('RETURN');
    setCap('');
  }
  function openNew() {
    rememberFocus();
    resetForm();
    setError('');
    setNotice('');
    setFormOpen(true);
  }
  function cancelEdit() {
    resetForm();
    setError('');
    setNotice('');
    setFormOpen(false);
    restoreFocus();
  }
  function startEdit(envelope: Envelope) {
    rememberFocus();
    setEditingId(envelope.id);
    setCategoryId(envelope.categoryId);
    setMonth(envelope.month);
    setFund(!!envelope.deadline);
    setDeadline(envelope.deadline ?? '');
    setAmount(rubles(envelope.amount, false));
    setRollover(envelope.rollover ?? 'RETURN');
    setCap(envelope.cap ? rubles(envelope.cap, false) : '');
    setError('');
    setNotice('');
    setFormOpen(true);
  }
  useEffect(() => {
    if (!formOpen) return;
    const select = categorySelect.current;
    if (select) {
      select.focus({ preventScroll: true });
      select.scrollIntoView({ block: 'nearest' });
    }
  }, [formOpen, editingId]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (fund && (!deadline || (month && deadline < month))) {
      setError(text.deadlineInvalid);
      return;
    }
    if (
      item.envelopes.some(
        (row) =>
          row.id !== editingId &&
          row.categoryId === categoryId &&
          row.month <= (fund ? deadline : month) &&
          (row.deadline ?? row.month) >= month &&
          (row.deadline || fund),
      )
    ) {
      setError(text.overlap);
      return;
    }
    let kopeksValue: string;
    let limit;

    try {
      kopeksValue = kopecks(amount, false);
      if (!fund && rollover === 'CAP') {
        limit = kopecks(cap, false);
        if (BigInt(limit) <= 0n) throw new Error();
      }
      if (BigInt(kopeksValue) <= 0n) throw new Error('amount');
    } catch {
      setError(text.invalidAmount);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await portfolioClient.saveEnvelope(item.id, {
        categoryId: editingId
          ? (item.envelopes.find((envelope) => envelope.id === editingId)?.categoryId ?? categoryId)
          : categoryId,
        month: editingId ? (item.envelopes.find((envelope) => envelope.id === editingId)?.month ?? month) : month,
        amount: kopeksValue,
        deadline: fund ? deadline : undefined,
        rollover: fund ? 'RETURN' : rollover,
        cap: limit,
      });
      setNotice(text.saved);
      resetForm();
      setFormOpen(false);
      restoreFocus();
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
      await portfolioClient.removeEnvelope(item.id, envelope.id);
      if (editingId === envelope.id) {
        resetForm();
        setFormOpen(false);
        requestAnimationFrame(() => document.getElementById(section + '-heading')?.focus());
      }
      reload();
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }
  const warning =
    !open && error ? (
      <p className="portfolio-section-warning" role="alert">
        <Icon name="warning" size={18} />
        <span>{error}</span>
      </p>
    ) : undefined;

  return (
    <section className="sheet envelopes" id={section} aria-labelledby={section + '-heading'}>
      <SectionHeader id={section} title={text.title} open={open} onToggle={onToggle} warning={warning} />
      <div id={section + '-content'} className="portfolio-section-body" hidden={!open}>
        <p>{text.reserveHint}</p>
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
        {writable && !formOpen && (
          <div className="envelopes-batch">
            <label>
              {text.targetMonth}
              <MonthPicker
                value={target}
                onChange={setTarget}
                disabled={busy || !!draft}
                ariaLabel={text.targetMonth}
              />
            </label>
            {draft ? (
              <>
                <p>{text.batchHint}</p>
                {available.map((category, index) => (
                  <label key={category.id}>
                    {category.name}
                    <MoneyInput
                      autoFocus={index === 0}
                      value={draft[category.id] ?? ''}
                      onValueChange={(value) => setDraft((old) => ({ ...old, [category.id]: value }))}
                    />
                  </label>
                ))}
                <button type="button" disabled={busy} onClick={() => void submitBatch(false)}>
                  {text.apply}
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => void submitBatch(true)}>
                  {text.saveTemplate}
                </button>
                <button type="button" className="plain" disabled={busy} onClick={closeBatch}>
                  {ru.cancel}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="secondary"
                  disabled={!previous.some(canFill) || busy}
                  data-batch="previous"
                  onClick={() => fill('previous', previous)}
                >
                  {text.previous}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!template.some(canFill) || !target || busy}
                  data-batch="template"
                  onClick={() => fill('template', template)}
                >
                  {text.template}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!available.length || !target || busy}
                  data-batch="envelopes"
                  onClick={() =>
                    fill(
                      'envelopes',
                      envelopes.filter((row) => row.month === target),
                    )
                  }
                >
                  {text.editMonth}
                </button>
              </>
            )}
          </div>
        )}
        {envelopes.length === 0 ? (
          <p>{text.empty}</p>
        ) : (
          <ul className="envelopes-list">
            {envelopes.map((envelope) => {
              const category = item.categories.find((entry) => entry.id === envelope.categoryId);
              return (
                <li tabIndex={-1} id={'envelope-' + envelope.id} key={envelope.id}>
                  <span>
                    <strong>
                      {category?.icon && <ItemIcon item={category} />} {category?.name ?? '—'}
                    </strong>
                    <small>{formatMonthTitle(envelope.month + '-01')}</small>
                  </span>
                  <span className="envelopes-value">
                    <strong>{rubles(envelope.amount)}</strong>
                    <small>
                      {envelope.deadline ? (
                        <>
                          {text.fund} · {formatMonthTitle(envelope.deadline + '-01')} · {text.contribution}{' '}
                          {rubles(
                            String(monthlyContribution(BigInt(envelope.amount), envelope.month, envelope.deadline)),
                          )}
                        </>
                      ) : (
                        text[envelope.rollover ?? 'RETURN']
                      )}
                      {envelope.cap ? ' · ' + rubles(envelope.cap) : ''}
                    </small>
                    {writable && !draft && (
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
                          className="plain icon-button"
                          type="button"
                          disabled={busy}
                          aria-label={text.remove}
                          title={text.remove}
                          onClick={() => void remove(envelope)}
                        >
                          <Icon name="close" size={18} />
                        </button>
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {writable &&
          !draft &&
          (formOpen ? (
            <form className="envelopes-form" onSubmit={(event) => void save(event)}>
              <div className="envelopes-form-head">
                <h3>{editingId ? text.editTitle : text.newTitle}</h3>
                <button className="plain" type="button" disabled={busy} onClick={cancelEdit}>
                  {ru.cancel}
                </button>
              </div>
              <label>
                {text.category}
                <select
                  ref={categorySelect}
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
                <MonthPicker
                  value={month}
                  onChange={setMonth}
                  disabled={Boolean(editingId)}
                  ariaLabel={text.month}
                />
              </label>
              <label>
                {fund ? text.fundAmount : text.amount}
                <MoneyInput
                  required
                  placeholder={text.amountPlaceholder}
                  value={amount}
                  onValueChange={setAmount}
                />
              </label>
              <label>
                <input type="checkbox" checked={fund} onChange={(event) => setFund(event.target.checked)} />
                {text.fund}
              </label>
              {fund ? (
                <>
                  <label>
                    {text.deadline}
                    <MonthPicker
                      value={deadline}
                      onChange={setDeadline}
                      min={month}
                      max={month ? addMonths(month, MAX_WORKING_MONTHS - 1).slice(0, 7) : undefined}
                      required
                      ariaLabel={text.deadline}
                    />
                  </label>
                  <p className="envelopes-recommendation">
                    {text.contribution} <strong>{recommendation(amount, month, deadline)}</strong>. {text.fundHint}
                  </p>
                </>
              ) : (
                <>
                  <label>
                    {text.rollover}
                    <select
                      value={rollover}
                      onChange={(event) => setRollover(event.target.value as typeof rollover)}
                    >
                      {(['RETURN', 'CARRY', 'CAP'] as const).map((rule) => (
                        <option key={rule} value={rule}>
                          {text[rule]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {rollover === 'CAP' && (
                    <label>
                      {text.cap}
                      <MoneyInput required value={cap} onValueChange={setCap} />
                    </label>
                  )}
                </>
              )}
              <div className="envelopes-form-actions">
                <button
                  type="submit"
                  disabled={busy || !categoryId || !month || (fund && (!deadline || deadline < month))}
                >
                  {text.save}
                </button>
              </div>
            </form>
          ) : (
            <button className="secondary envelopes-add" type="button" onClick={openNew}>
              {text.add}
            </button>
          ))}
      </div>
    </section>
  );
}
