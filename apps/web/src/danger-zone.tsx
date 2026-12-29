import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { formValues } from './api';
import { dangerOverviewSchema, type DangerOverview } from './contracts';
import { AccountRequestError, accountRequest } from './account-request';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { useAppRouter } from './routing/app-router';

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
      <h3 className="settings-subtitle">{settingsRu.dangerSummaryTitle}</h3>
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

export function DangerZone({
  onClose,
  onDeleted,
  openToken = 0,
  onBlockingChange,
}: {
  onClose: () => void;
  onDeleted: () => Promise<void> | void;
  openToken?: number | undefined;
  onBlockingChange?: ((blocking: boolean) => void) | undefined;
}) {
  const { setDirty } = useAppRouter();
  const contentId = useId();
  const [expanded, setExpanded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [overview, setOverview] = useState<DangerOverview>();
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<Action>();
  const [done, setDone] = useState<Action>();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const focusRetryAfterError = useRef(false);
  const focusFormError = useRef(false);
  const phraseRef = useRef<HTMLInputElement>(null);
  const triggerAction = useRef<Action>('reset');
  const resetButtonRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const pendingFocus = useRef(false);
  const requestSequence = useRef(0);

  const blocking = Boolean(action || done || busy);
  const dirty = Boolean(action || done);

  useEffect(() => {
    if (openToken <= 0) return;
    setExpanded(true);
    setReloadKey((value) => value + 1);
    pendingFocus.current = true;
  }, [openToken]);

  useEffect(() => {
    if (!expanded || !pendingFocus.current) return;
    pendingFocus.current = false;
    const toggle = toggleRef.current;
    toggle?.scrollIntoView({ block: 'center' });
    toggle?.focus({ preventScroll: true });
  }, [expanded]);

  useEffect(() => {
    onBlockingChange?.(blocking);
  }, [blocking, onBlockingChange]);

  useEffect(() => {
    setDirty(dirty);
    return () => {
      setDirty(false);
    };
  }, [dirty, setDirty]);

  useEffect(() => {
    if (!expanded) return undefined;
    const sequence = ++requestSequence.current;
    setOverview(undefined);
    setLoadError('');
    setFormError('');
    void accountRequest('danger', dangerOverviewSchema).then(
      (next) => {
        if (sequence === requestSequence.current) {
          focusRetryAfterError.current = false;
          setOverview(next);
        }
      },
      (error: unknown) => {
        if (sequence === requestSequence.current) setLoadError(requestError(error, settingsRu.dangerLoadFailed));
      },
    );
    return () => {
      requestSequence.current += 1;
    };
  }, [expanded, reloadKey]);

  useEffect(() => {
    if (action || done) headingRef.current?.focus({ preventScroll: true });
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      const target = triggerAction.current === 'delete-account' ? deleteButtonRef.current : resetButtonRef.current;
      target?.focus({ preventScroll: true });
    }
  }, [action, done]);

  useEffect(() => {
    if (loadError && focusRetryAfterError.current) {
      focusRetryAfterError.current = false;
      retryButtonRef.current?.focus({ preventScroll: true });
    }
  }, [loadError]);

  useEffect(() => {
    if (formError && focusFormError.current) {
      focusFormError.current = false;
      errorRef.current?.focus({ preventScroll: true });
    }
  }, [formError]);

  function select(next?: Action) {
    setFormError('');
    focusFormError.current = false;
    if (next) {
      restoreFocus.current = true;
      triggerAction.current = next;
    }
    setAction(next);
  }

  function toggle() {
    if (blocking) return;
    setExpanded((value) => !value);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !overview) return;
    const values = formValues(new FormData(event.currentTarget));
    const expected = action === 'reset' ? overview.phrases.reset : overview.phrases.deleteAccount;
    const phrase = values.phrase ?? '';
    if (normalizePhrase(phrase) !== normalizePhrase(expected)) {
      focusFormError.current = false;
      setFormError(settingsRu.dangerPhraseMismatch);
      phraseRef.current?.focus();
      return;
    }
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
    setFormError('');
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
      focusFormError.current = true;
      setFormError(requestError(e, ru.connectionError));
    } finally {
      setBusy(false);
    }
  }

  function finishReset() {
    setDirty(false);
    onClose();
  }

  let body;
  if (done === 'reset') {
    body = (
      <section className="danger-result">
        <h2 className="settings-section-title" tabIndex={-1} ref={headingRef}>
          {settingsRu.dangerResetDoneTitle}
        </h2>
        <p role="status">{settingsRu.dangerResetDoneHint}</p>
        <button type="button" onClick={finishReset}>
          {settingsRu.dangerResetDoneButton}
        </button>
      </section>
    );
  } else if (action && overview) {
    const phrase = action === 'reset' ? overview.phrases.reset : overview.phrases.deleteAccount;
    body = (
      <form
        className="danger-confirm"
        key={action}
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || busy) return;
          event.preventDefault();
          select();
        }}
      >
        <h2 className="settings-section-title" tabIndex={-1} ref={headingRef}>
          {action === 'reset' ? settingsRu.dangerConfirmResetTitle : settingsRu.dangerConfirmDeleteTitle}
        </h2>
        <p>{action === 'reset' ? settingsRu.dangerConfirmResetWarning : settingsRu.dangerConfirmDeleteWarning}</p>
        <Summary overview={overview} />
        {overview.shared.length > 0 && (
          <div className="danger-shared">
            <h3 className="settings-subtitle">{settingsRu.dangerSharedTitle}</h3>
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
          <input ref={phraseRef} name="phrase" required autoComplete="off" spellCheck={false} />
        </label>
        {formError && (
          <p className="error" role="alert" tabIndex={-1} ref={errorRef}>
            {formError}
          </p>
        )}
        <div className="danger-confirm-actions">
          <button className="danger-button" disabled={busy}>
            {busy ? ru.wait : ru.confirm}
          </button>
          <button type="button" className="plain" disabled={busy} onClick={() => select()}>
            {ru.back}
          </button>
        </div>
      </form>
    );
  } else {
    body = (
      <>
        {loadError && (
          <p className="error" role="alert">
            {loadError}
          </p>
        )}
        {!overview && !loadError && <p role="status">{ru.checking}</p>}
        {!overview && loadError && (
          <button
            className="secondary"
            type="button"
            ref={retryButtonRef}
            onClick={() => {
              focusRetryAfterError.current = true;
              setReloadKey((value) => value + 1);
            }}
          >
            {ru.retry}
          </button>
        )}
        {overview && (
          <>
            <div className="danger-card">
              <h3 className="settings-subtitle">{settingsRu.dangerReset}</h3>
              <p>{settingsRu.dangerResetHint}</p>
              <button
                className="danger-button"
                type="button"
                ref={resetButtonRef}
                onClick={(event) => {
                  event.currentTarget.blur();
                  select('reset');
                }}
              >
                {settingsRu.dangerReset}
              </button>
            </div>
            <div className="danger-card">
              <h3 className="settings-subtitle">{settingsRu.dangerDelete}</h3>
              <p>{settingsRu.dangerDeleteHint}</p>
              {overview.isLastAdmin && (
                <p id="danger-last-admin-reason" className="danger-note error" role="note">
                  {settingsRu.dangerLastAdmin}
                </p>
              )}
              <button
                className="danger-button"
                type="button"
                ref={deleteButtonRef}
                disabled={overview.isLastAdmin}
                aria-describedby={overview.isLastAdmin ? 'danger-last-admin-reason' : undefined}
                onClick={(event) => {
                  event.currentTarget.blur();
                  select('delete-account');
                }}
              >
                {settingsRu.dangerDelete}
              </button>
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <section className="danger-zone settings-danger-zone" aria-labelledby={contentId + '-title'}>
      <h2 className="settings-section-title danger-heading">
        <button
          ref={toggleRef}
          type="button"
          className="danger-toggle"
          id={contentId + '-title'}
          aria-expanded={expanded}
          aria-controls={contentId}
          aria-disabled={blocking || undefined}
          onClick={toggle}
        >
          <span>{settingsRu.dangerZone}</span>
          <ChevronDown aria-hidden="true" size={20} className="danger-toggle-icon" />
        </button>
      </h2>
      <p className="danger-intro">{settingsRu.dangerIntro}</p>
      <div id={contentId} hidden={!expanded} className="danger-content">
        {expanded && body}
      </div>
    </section>
  );
}
