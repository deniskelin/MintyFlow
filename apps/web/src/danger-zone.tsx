import { useEffect, useState, type FormEvent } from 'react';
import { formValues } from './api';
import { dangerOverviewSchema, type DangerOverview } from './contracts';
import { AccountRequestError, accountRequest } from './account-request';
import { ru } from './ru';
import { settingsRu } from './settings-ru';

type Action = 'reset' | 'delete-account';

function normalizePhrase(value: string) {
  return value.trim().toLocaleLowerCase('ru-RU');
}

function requestError(error: unknown, fallback: string) {
  if (error instanceof AccountRequestError) {
    if (error.status === 429) return ru.tooMany;
    if (error.status === 401) return ru.confirmError;
    if (error.status === 400) return error.message || settingsRu.dangerPhraseMismatch;
    if (error.status === 409) return error.message || settingsRu.dangerLastAdmin;
    if (error.message) return error.message;
  }
  return fallback;
}

function Summary({ overview }: { overview: DangerOverview }) {
  const { summary } = overview;
  return (
    <div className="danger-summary">
      <h2>{settingsRu.dangerSummaryTitle}</h2>
      <ul>
        <li>
          {settingsRu.dangerCountPortfolios}: {summary.portfolios} ({settingsRu.dangerCountActive} —{' '}
          {summary.active}, {settingsRu.dangerCountArchived} — {summary.archived}, {settingsRu.dangerCountTrashed} —{' '}
          {summary.trashed})
        </li>
        <li>
          {settingsRu.dangerCountAccounts}: {summary.accounts}
        </li>
        <li>
          {settingsRu.dangerCountOperations}: {summary.operations}
        </li>
      </ul>
    </div>
  );
}

export function DangerZone({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => Promise<void> | void }) {
  const [overview, setOverview] = useState<DangerOverview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<Action>();
  const [done, setDone] = useState<Action>();

  async function load() {
    setError('');
    try {
      setOverview(await accountRequest('danger', dangerOverviewSchema));
    } catch (e) {
      setError(requestError(e, settingsRu.dangerLoadFailed));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function select(next?: Action) {
    setError('');
    setAction(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !overview) return;
    const values = formValues(new FormData(event.currentTarget));
    const expected = action === 'reset' ? overview.phrases.reset : overview.phrases.deleteAccount;
    const phrase = values.phrase ?? '';
    if (normalizePhrase(phrase) !== normalizePhrase(expected)) return setError(settingsRu.dangerPhraseMismatch);
    const transfers = overview.shared.flatMap((item) => {
      const recipientId = values['transfer-' + item.id];
      return recipientId ? [{ portfolioId: item.id, recipientId }] : [];
    });
    const body = {
      phrase,
      transfers,
      ...(overview.requiresPassword ? { password: values.password ?? '' } : {}),
      ...(overview.totp ? { code: values.code ?? '' } : {}),
    };
    setBusy(true);
    setError('');
    try {
      if (action === 'reset') {
        await accountRequest('danger/reset', null, body);
        setDone('reset');
        setAction(undefined);
      } else {
        await accountRequest('danger/delete-account', null, body);
        await onDeleted();
      }
    } catch (e) {
      setError(requestError(e, ru.connectionError));
    } finally {
      setBusy(false);
    }
  }

  if (done === 'reset')
    return (
      <section className="security danger-zone">
        <h1>{settingsRu.dangerResetDoneTitle}</h1>
        <p role="status">{settingsRu.dangerResetDoneHint}</p>
        <button onClick={onClose}>{settingsRu.dangerResetDoneButton}</button>
      </section>
    );

  if (action && overview) {
    const phrase = action === 'reset' ? overview.phrases.reset : overview.phrases.deleteAccount;
    return (
      <form className="danger-confirm" key={action} onSubmit={submit}>
        <h1>{action === 'reset' ? settingsRu.dangerConfirmResetTitle : settingsRu.dangerConfirmDeleteTitle}</h1>
        <p>{action === 'reset' ? settingsRu.dangerConfirmResetWarning : settingsRu.dangerConfirmDeleteWarning}</p>
        <Summary overview={overview} />
        {overview.shared.length > 0 && (
          <div className="danger-shared">
            <h2>{settingsRu.dangerSharedTitle}</h2>
            <p>{settingsRu.dangerSharedHint}</p>
            {overview.shared.map((item) => (
              <div className="danger-shared-item" key={item.id}>
                <strong>{item.name}</strong>
                {item.archived && <span className="badge">{settingsRu.dangerArchivedLabel}</span>}
                <label>
                  {settingsRu.dangerSharedAction}
                  <select
                    name={'transfer-' + item.id}
                    defaultValue=""
                    aria-label={item.name + ' — ' + settingsRu.dangerSharedAction}
                  >
                    <option value="">{settingsRu.dangerDeletePortfolio}</option>
                    {item.members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {settingsRu.dangerTransferTo}
                        {member.email}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ))}
          </div>
        )}
        {overview.requiresPassword ? (
          <label>
            {ru.password}
            <input type="password" name="password" required autoComplete="current-password" />
          </label>
        ) : (
          <p className="danger-note">{settingsRu.dangerTelegramConfirm}</p>
        )}
        {overview.totp && (
          <label>
            {ru.factor}
            <input name="code" required autoComplete="one-time-code" />
          </label>
        )}
        <label>
          {settingsRu.dangerPhrase}: <code>{phrase}</code>
          <input name="phrase" required autoComplete="off" spellCheck={false} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="danger-button" disabled={busy}>
          {busy ? ru.wait : ru.confirm}
        </button>
        <button type="button" className="plain" disabled={busy} onClick={() => select()}>
          {ru.back}
        </button>
      </form>
    );
  }

  return (
    <section className="danger-zone">
      <h1>{settingsRu.dangerZone}</h1>
      <p>{settingsRu.dangerIntro}</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!overview && !error && <p role="status">{ru.checking}</p>}
      {!overview && error && (
        <button className="secondary" onClick={() => void load()}>
          {ru.retry}
        </button>
      )}
      {overview && (
        <>
          <div className="danger-card">
            <h2>{settingsRu.dangerReset}</h2>
            <p>{settingsRu.dangerResetHint}</p>
            <button className="danger-button" onClick={() => select('reset')}>
              {settingsRu.dangerReset}
            </button>
          </div>
          <div className="danger-card">
            <h2>{settingsRu.dangerDelete}</h2>
            <p>{settingsRu.dangerDeleteHint}</p>
            {overview.isLastAdmin && (
              <p className="danger-note error" role="note">
                {settingsRu.dangerLastAdmin}
              </p>
            )}
            <button
              className="danger-button"
              disabled={overview.isLastAdmin}
              onClick={() => select('delete-account')}
            >
              {settingsRu.dangerDelete}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
