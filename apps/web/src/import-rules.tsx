import { useEffect, useId, useState } from 'react';
import type { ImportRule } from './contracts';
import { accountLabel } from './account-shared';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import type { Portfolio } from './workspace';

type Draft = {
  id?: string | undefined;
  kind: 'INCOME' | 'EXPENSE';
  description: string;
  accountId: string;
  categoryId: string;
  tagsText: string;
  enabled: boolean;
};

function normalizeRule(value: string) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ').trim();
}

function parseTags(value: string) {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

// Два фрагмента одного вида и совместимых счетов могут встретиться в одной строке.
function overlaps(left: ImportRule, right: ImportRule) {
  if (left.kind !== right.kind) return false;
  if (left.accountId && right.accountId && left.accountId !== right.accountId) return false;
  return true;
}

const message = (error: unknown) => (error instanceof Error && error.message ? error.message : ru.connectionError);

export function ImportRulesPanel({
  p,
  busy,
  wait,
}: {
  p: Portfolio;
  busy: boolean;
  wait: (value: boolean) => void;
}) {
  const formId = useId();
  const [rules, setRules] = useState<ImportRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRules([]);
    setDraft(undefined);
    setNotice('');
    void portfolioClient
      .listImportRules(p.id)
      .then((rows) => {
        if (active) setRules(rows);
      })
      .catch((cause: unknown) => {
        if (active) setError(message(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [p.id]);

  const accountName = (id: string | null) => {
    const account = id ? p.accounts.find((item) => item.id === id) : undefined;
    return account ? accountLabel(account) : id ? ru.noAccount : operationsRu.rulesAccountAny;
  };
  const categoryName = (id: string | null) => {
    if (!id) return operationsRu.rulesNoCategoryShort;
    const category = p.categories.find((item) => item.id === id);
    if (!category) return operationsRu.rulesUnavailableCategory;
    return category.name + (category.archived ? ` (${operationsRu.rulesArchivedCategory})` : '');
  };

  function startCreate() {
    setNotice('');
    setError('');
    setDraft({
      kind: 'EXPENSE',
      description: '',
      accountId: '',
      categoryId: '',
      tagsText: '',
      enabled: true,
    });
  }
  function startEdit(rule: ImportRule) {
    setNotice('');
    setError('');
    setDraft({
      id: rule.id,
      kind: rule.kind,
      description: rule.description,
      accountId: rule.accountId ?? '',
      categoryId: rule.categoryId ?? '',
      tagsText: rule.tags.join(', '),
      enabled: rule.enabled,
    });
  }
  async function save() {
    if (!draft) return;
    const description = draft.description.normalize().trim().replace(/\s+/gu, ' ');
    const tags = parseTags(draft.tagsText);
    if (!normalizeRule(description) || (!draft.categoryId && !tags.length)) {
      setError(operationsRu.rulesInvalid);
      return;
    }
    wait(true);
    setError('');
    setNotice('');
    try {
      const saved = await portfolioClient.saveImportRule(p.id, draft.id, {
        kind: draft.kind,
        description,
        accountId: draft.accountId || null,
        categoryId: draft.categoryId || null,
        tags,
        enabled: draft.enabled,
      });
      setRules((current) => {
        const next = draft.id ? current.map((item) => (item.id === saved.id ? saved : item)) : [...current, saved];
        return [...next].sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
      });
      setDraft(undefined);
      setNotice(operationsRu.rulesSaved);
    } catch (cause) {
      setError(message(cause));
    } finally {
      wait(false);
    }
  }
  async function toggle(rule: ImportRule) {
    wait(true);
    setError('');
    setNotice('');
    try {
      const saved = await portfolioClient.saveImportRule(p.id, rule.id, {
        kind: rule.kind,
        accountId: rule.accountId,
        description: rule.description,
        categoryId: rule.categoryId,
        tags: rule.tags,
        enabled: !rule.enabled,
      });
      setRules((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    } catch (cause) {
      setError(message(cause));
    } finally {
      wait(false);
    }
  }
  async function move(index: number, delta: number) {
    const target = index + delta;
    const current = rules[index];
    const other = rules[target];
    if (!current || !other) return;
    const ids = rules.map((item) => item.id);
    ids[index] = other.id;
    ids[target] = current.id;
    wait(true);
    setError('');
    setNotice('');
    try {
      setRules(await portfolioClient.orderImportRules(p.id, ids));
    } catch (cause) {
      setError(message(cause));
    } finally {
      wait(false);
    }
  }
  async function remove(rule: ImportRule) {
    wait(true);
    setError('');
    setNotice('');
    try {
      await portfolioClient.removeImportRule(p.id, rule.id);
      setRules((current) => current.filter((item) => item.id !== rule.id));
      if (draft?.id === rule.id) setDraft(undefined);
      setNotice(operationsRu.rulesDeleted);
    } catch (cause) {
      setError(message(cause));
    } finally {
      wait(false);
    }
  }

  return (
    <div className="rules-panel">
      <small>{operationsRu.rulesHint}</small>
      {loading ? (
        <p role="status">{ru.wait}</p>
      ) : rules.length === 0 && !draft ? (
        <p className="rules-empty">{operationsRu.rulesEmpty}</p>
      ) : (
        <ol className="rules-list">
          {rules.map((rule, index) => {
            const earlier = rules.slice(0, index).find((item) => overlaps(item, rule));
            return (
              <li className={`rule-item${rule.enabled ? '' : ' is-disabled'}`} key={rule.id}>
                <div className="rule-head">
                  <span className="import-count">{index + 1}</span>
                  <strong>{rule.description}</strong>
                  <span className="import-badge">{ru.opTypes[rule.kind]}</span>
                  {!rule.enabled && <span className="import-badge">{operationsRu.rulesDisabled}</span>}
                </div>
                <dl className="rule-details">
                  <div>
                    <dt>{operationsRu.rulesAccount}</dt>
                    <dd>{accountName(rule.accountId)}</dd>
                  </div>
                  <div>
                    <dt>{operationsRu.rulesCategory}</dt>
                    <dd>{categoryName(rule.categoryId)}</dd>
                  </div>
                  <div>
                    <dt>{operationsRu.rulesTags}</dt>
                    <dd>{rule.tags.length ? rule.tags.join(', ') : operationsRu.rulesNoTags}</dd>
                  </div>
                </dl>
                {rule.categoryId &&
                  (() => {
                    const category = p.categories.find((item) => item.id === rule.categoryId);
                    return !category || category.archived ? (
                      <small>{operationsRu.rulesUnavailableCategory}</small>
                    ) : null;
                  })()}
                {earlier && (
                  <p className="import-warning" role="note">
                    {operationsRu.rulesOverlap}: «{earlier.description}» — {operationsRu.rulesOverlapFirst} «
                    {earlier.description}»
                  </p>
                )}
                <div className="rule-actions">
                  <button
                    type="button"
                    className="plain"
                    disabled={busy || index === 0}
                    aria-label={`${operationsRu.rulesMoveUp}: ${rule.description}`}
                    onClick={() => void move(index, -1)}
                  >
                    {operationsRu.rulesUp}
                  </button>
                  <button
                    type="button"
                    className="plain"
                    disabled={busy || index === rules.length - 1}
                    aria-label={`${operationsRu.rulesMoveDown}: ${rule.description}`}
                    onClick={() => void move(index, 1)}
                  >
                    {operationsRu.rulesDown}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    aria-label={`${rule.enabled ? operationsRu.rulesDisable : operationsRu.rulesEnable}: ${rule.description}`}
                    onClick={() => void toggle(rule)}
                  >
                    {rule.enabled ? operationsRu.rulesDisable : operationsRu.rulesEnable}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    aria-label={`${operationsRu.rulesEditLabel}: ${rule.description}`}
                    onClick={() => startEdit(rule)}
                  >
                    {operationsRu.rulesEdit}
                  </button>
                  <button
                    type="button"
                    className="plain"
                    disabled={busy}
                    aria-label={`${operationsRu.rulesDeleteLabel}: ${rule.description}`}
                    onClick={() => void remove(rule)}
                  >
                    {operationsRu.rulesDelete}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {!draft && (
        <button type="button" className="secondary" disabled={busy || loading} onClick={startCreate}>
          {operationsRu.rulesCreate}
        </button>
      )}
      {draft && (
        <form
          className="rule-form"
          aria-labelledby={`${formId}-title`}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h3 id={`${formId}-title`}>{draft.id ? operationsRu.rulesEdit : operationsRu.rulesCreate}</h3>
          <label>
            {operationsRu.rulesKind}
            <select
              value={draft.kind}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value as 'INCOME' | 'EXPENSE' })}
            >
              <option value="EXPENSE">{ru.opTypes.EXPENSE}</option>
              <option value="INCOME">{ru.opTypes.INCOME}</option>
            </select>
          </label>
          <label>
            {operationsRu.rulesDescription}
            <input
              value={draft.description}
              required
              maxLength={120}
              placeholder={operationsRu.rulesDescriptionPlaceholder}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </label>
          <label>
            {operationsRu.rulesAccount}
            <select
              value={draft.accountId}
              onChange={(event) => setDraft({ ...draft, accountId: event.target.value })}
            >
              <option value="">{operationsRu.rulesAnyAccount}</option>
              {p.accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {accountLabel(account)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {operationsRu.rulesCategory}
            <select
              value={draft.categoryId}
              onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}
            >
              <option value="">{operationsRu.rulesNoCategory}</option>
              {p.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                  {category.archived ? ` (${operationsRu.rulesArchivedCategory})` : ''}
                </option>
              ))}
            </select>
          </label>
          <label>
            {operationsRu.rulesTags}
            <input
              value={draft.tagsText}
              placeholder={operationsRu.fileTagsPlaceholder}
              onChange={(event) => setDraft({ ...draft, tagsText: event.target.value })}
            />
          </label>
          <small>{operationsRu.rulesTagsHint}</small>
          <label className="toggle">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
            />
            {operationsRu.rulesEnabled}
          </label>
          <small>{operationsRu.rulesActionHint}</small>
          <div className="file-actions">
            <button type="submit" disabled={busy}>
              {operationsRu.rulesSave}
            </button>
            <button type="button" className="plain" disabled={busy} onClick={() => setDraft(undefined)}>
              {operationsRu.rulesCancel}
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
