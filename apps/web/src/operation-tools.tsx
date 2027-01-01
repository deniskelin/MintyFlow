import { FormSection } from './form-section';
import { accountLabel } from './account-shared';
import { manualHint } from '@mintyflow/core';
import type { ImportRule } from './contracts';
import { offlineRuntimeSnapshot } from './offline';
import { useEffect, useState, type FormEvent } from 'react';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import {
  confirmNegativeBalance,
  negativeFailure,
  negativeWritePayload,
  type NegativeConfirmationChallenge,
} from './negative-confirmation';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import type { Entry } from './journal';
import type { Portfolio } from './workspace';
import { formStrings } from './api';

export type Seed = Pick<
  Entry,
  'name' | 'kind' | 'accountId' | 'categoryId' | 'comment' | 'amount' | 'tags' | 'splits'
> & {
  from?: string | null | undefined;
  to?: string | null | undefined;
  fee?: string | null | undefined;
  interest?: string | null | undefined;
  feeAccount?: string | null | undefined;
};
export type Template = { id: string; name: string; data: Seed };
export function tags(text: string) {
  return text
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean);
}
export function splitValues(form: FormData, total: string) {
  const ids = formStrings(form, 'splitCategory');
  const amounts = formStrings(form, 'splitAmount');
  const parts = ids.map((categoryId, i) => ({ categoryId, amount: kopecks(amounts[i] ?? '') }));
  if (
    ids.length &&
    (new Set(ids).size !== ids.length ||
      parts.some((p) => p.amount === '0') ||
      parts.reduce((s, p) => s + BigInt(p.amount), 0n) !== BigInt(total))
  )
    throw new Error(operationsRu.splitError);
  return parts;
}
export function Classification({
  name,
  kind,
  accounts,
  accountId,
  setAccountId,
  item,
  seed,
  done,
  recurring = false,
  children,
}: {
  name: string;
  kind: string;
  accounts: Portfolio['accounts'];
  accountId: string;
  setAccountId: (value: string) => void;
  item: Portfolio;
  seed?: Seed | undefined;
  done: boolean;
  recurring?: boolean | undefined;
  children: React.ReactNode;
}) {
  const [categoryId, setCategory] = useState(seed?.categoryId ?? '');
  const [tagText, setTags] = useState(seed?.tags.join(', ') ?? '');
  const [rules, setRules] = useState<ImportRule[]>([]);
  useEffect(() => {
    if (offlineRuntimeSnapshot() || !navigator.onLine) return;
    let active = true;
    void portfolioClient
      .listImportRules(item.id)
      .then((result) => {
        if (active) setRules(result);
      })
      .catch(() => {
        /* История доступна и без правил. */
      });
    return () => {
      active = false;
    };
  }, [item.id]);
  const [count, resize] = useState(seed?.splits.length ?? 0);
  const categories = item.categories.filter((c) => !c.archived);
  const options = categories.map((c) => (
    <option key={c.id} value={c.id}>
      {c.name}
    </option>
  ));
  const single = recurring || count === 0;
  const hint = manualHint({
    portfolioId: item.id,
    kind,
    name,
    accountId,
    rows: item.rows,
    rules,
    accounts: new Set(accounts.map((a) => a.id)),
    categories: new Set(categories.map((c) => c.id)),
  });
  const account = !accountId && accounts.find((a) => a.id === hint?.accountId);
  const category = single && !categoryId && categories.find((c) => c.id === hint?.categoryId);
  const suggestedTags = !tagText.trim() && hint?.tags.join(', ');
  const summary = [account && account.name, category && category.name, suggestedTags].filter(Boolean).join(' · ');

  return (
    <>
      <label hidden={!single}>
        {operationsRu.opCategory}
        <select
          name="categoryId"
          value={categoryId}
          onChange={(e) => setCategory(e.target.value)}
          disabled={!single}
        >
          <option value="">{ru.noCategory}</option>
          {options}
        </select>
      </label>
      {count > 0 && (
        <div hidden={recurring}>
          {Array.from({ length: count }, (_, i) => (
            <div className="pin-row" key={i}>
              <label>
                {operationsRu.opCategory} {i + 1}
                <select
                  name="splitCategory"
                  required={!recurring}
                  disabled={recurring}
                  defaultValue={seed?.splits[i]?.categoryId ?? ''}
                >
                  <option value="">{ru.noCategory}</option>
                  {options}
                </select>
              </label>
              <label>
                {ru.opAmount}
                <MoneyInput
                  name="splitAmount"
                  required={!recurring}
                  disabled={recurring}
                  defaultValue={seed?.splits[i] ? rubles(seed.splits[i].amount, false) : ''}
                />
              </label>
            </div>
          ))}
          <button
            type="button"
            className="plain"
            disabled={recurring}
            onClick={() => resize(count === 2 ? 0 : count - 1)}
          >
            {count === 2 ? operationsRu.oneCategory : operationsRu.removeSplit}
          </button>
        </div>
      )}
      <FormSection
        title={[ru.formOptions, recurring ? operationsRu.repeat : done ? ru.performed : null]
          .filter(Boolean)
          .join(' · ')}
      >
        {!recurring && categories.length > Math.max(1, count) && count < 50 && (
          <button type="button" className="secondary" onClick={() => resize(Math.max(2, count + 1))}>
            {count ? operationsRu.addSplit : operationsRu.split}
          </button>
        )}
        <label>
          {operationsRu.tags}
          <input name="tags" value={tagText} onChange={(e) => setTags(e.target.value)} />
        </label>
        <div aria-live="polite" aria-atomic="true">
          {summary && (
            <button
              className="secondary"
              type="button"
              onClick={(event) => {
                if (account) setAccountId(account.id);
                if (category) setCategory(category.id);
                if (suggestedTags) setTags(suggestedTags);
                event.currentTarget.form?.querySelector<HTMLInputElement>('[name=tags]')?.focus();
              }}
            >
              {operationsRu.applyHint} · {summary}
            </button>
          )}
        </div>
        {children}
      </FormSection>
    </>
  );
}
export function Reuse({
  row,
  copy,
  saved,
  template = true,
}: {
  row: Entry;
  copy: () => void;
  saved: (date: string) => void;
  template?: boolean;
}) {
  const [name, change] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, report] = useState('');
  const [busy, working] = useState(false);
  async function store() {
    working(true);
    try {
      await portfolioClient.saveTemplate(row.portfolioId, row.id, { name });
      saved(row.date);
    } catch (e) {
      report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      working(false);
    }
  }
  return (
    <>
      <button className="plain" type="button" onClick={copy} disabled={busy}>
        {operationsRu.duplicateOp}
      </button>
      {template &&
        (saving ? (
          <>
            <label>
              {operationsRu.templateName}
              <input
                name="templateName"
                value={name}
                onChange={(e) => change(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault();
                }}
                maxLength={80}
              />
            </label>
            <button type="button" className="secondary" onClick={store} disabled={!name.trim() || busy}>
              {operationsRu.saveTemplate}
            </button>
            {error && <p role="alert">{error}</p>}
          </>
        ) : (
          <button className="plain" type="button" onClick={() => setSaving(true)}>
            {operationsRu.asTemplate}
          </button>
        ))}
    </>
  );
}

type Action = keyof typeof ru.batchActions;
export function Batch({
  item,
  rows,
  title,
  close,
  saved,
}: {
  item: Portfolio;
  rows: Entry[];
  title: (r: Entry) => string;
  close: () => void;
  saved: (date: string) => void;
}) {
  const [action, choose] = useState<Action>('SHIFT');
  const [selected, select] = useState<Entry[]>([]);
  const [busy, working] = useState(false);
  const [error, report] = useState('');
  const [negativeChallenge, setNegativeChallenge] = useState<NegativeConfirmationChallenge>();
  function clearError(value: string) {
    report(value);
    setNegativeChallenge(undefined);
  }
  const pending = rows.filter((r) => !r.actual);
  const accounts = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      !['BROKERAGE', 'RECEIVABLE', 'LOAN'].includes(item.types.find((t) => t.id === a.typeId)!.base),
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    working(true);
    try {
      const days = Number(data.days || 0);
      await portfolioClient.batchOperations(
        item.id,
        negativeWritePayload(
          {
            ...data,
            action,
            days,
            items: selected.map(({ id, date, paid, accountId }) => ({ id, date, paid, accountId })),
          },
          negativeChallenge ? confirmNegativeBalance(negativeChallenge) : undefined,
        ),
      );
      saved(new Date(Date.parse(selected[0]!.date) + days * 86400000).toISOString().slice(0, 10));
    } catch (e) {
      const failure = negativeFailure(e);
      if (failure) {
        report(failure.message);
        setNegativeChallenge(failure.challenge);
      } else {
        report(e instanceof TypeError ? ru.connectionError : (e as Error).message);
        setNegativeChallenge(undefined);
      }
      working(false);
    }
  }
  const invalid = selected.some(
    (r) =>
      (action === 'CONFIRM' && !r.accountId) ||
      (action === 'CATEGORY' && (r.group || r.sourceId || r.paid !== '0')) ||
      (action === 'ACCOUNT' && r.group && r.kind !== 'TRANSFER_OUT'),
  );
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form className="operation-form" onSubmit={submit} onChange={() => clearError('')}>
        <h2>{operationsRu.batchTitle}</h2>
        <label>
          {operationsRu.batchAction}
          <select name="action" value={action} onChange={(e) => choose(e.target.value as Action)}>
            {(Object.keys(ru.batchActions) as Action[]).map((k) => (
              <option key={k} value={k}>
                {ru.batchActions[k]}
              </option>
            ))}
          </select>
        </label>
        {action === 'SHIFT' && (
          <label>
            {operationsRu.shiftDays}
            <input name="days" type="number" min="-3650" max="3650" defaultValue={1} required />
          </label>
        )}
        {action === 'ACCOUNT' && (
          <label>
            {ru.opAccount}
            <select name="accountId" required>
              <option value="">{operationsRu.pickAccount}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a)}
                </option>
              ))}
            </select>
          </label>
        )}
        {action === 'CATEGORY' && (
          <label>
            {operationsRu.replaceSplit}
            <select name="categoryId" required>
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
        )}
        {action === 'TAG' && (
          <label>
            {operationsRu.tag}
            <input name="tag" required maxLength={48} />
          </label>
        )}
        <p>
          {action === 'CONFIRM'
            ? operationsRu.confirmPlans
            : action === 'CANCEL'
              ? operationsRu.keepActual
              : operationsRu.batchHint}
        </p>
        <div className="batch-list">
          {pending.map((r) => {
            const checked = selected.some((s) => s.id === r.id);
            return (
              <label className="toggle" key={r.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && selected.length >= 100}
                  onChange={() => select(checked ? selected.filter((s) => s.id !== r.id) : [...selected, r])}
                />
                <span>
                  {title(r)} · {rubles(r.delta)}
                  <small>
                    {r.date.split('-').reverse().join('.')} ·{' '}
                    {item.accounts.find((a) => a.id === r.accountId)?.name ?? ru.noAccount}
                  </small>
                </span>
              </label>
            );
          })}
        </div>
        {invalid && <p role="alert">{operationsRu.batchInvalid}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy || invalid || !selected.length}>
          {negativeChallenge ? operationsRu.allowNegative : operationsRu.batchApply + ' (' + selected.length + ')'}
        </button>
      </form>
    </Dialog>
  );
}
export function Templates({
  item,
  apply,
  close,
  reload,
}: {
  item: Portfolio;
  apply: (data: Seed) => void;
  close: () => void;
  reload: () => void;
}) {
  const [remove, ask] = useState('');
  const [error, report] = useState('');
  async function drop(id: string) {
    try {
      await portfolioClient.removeTemplate(item.id, id);
      reload();
      close();
    } catch {
      report(ru.connectionError);
    }
  }
  return (
    <Dialog close={close}>
      <h2>{operationsRu.templates}</h2>
      {item.templates.map((t) => (
        <div key={t.id} className="line">
          <button className="plain" onClick={() => apply(t.data)}>
            {t.name} · {rubles(t.data.amount)}
          </button>
          <button className="secondary" onClick={() => (remove === t.id ? drop(t.id) : ask(t.id))}>
            {remove === t.id ? ru.confirm : operationsRu.removeTemplate}
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
