import { ChannelRules } from './channel-connections-rules';
import type { Portfolio } from './contracts';
import { History, Weekly, Sound } from './notification-options';
import { NotificationDraftContext } from './notification-draft';
import { lazy, Suspense, useContext, useEffect, useState } from 'react';
import type { NotificationSettings } from './contracts';
import { Dialog } from './finance';
import { useAppRouter } from './routing/app-router';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import {
  fields,
  read,
  update,
  resetPortfolio,
  getPreferences,
  patchPreferences,
  testTelegram,
  NotificationError,
  type Preference,
  type Scope,
  type Values,
} from './notification-preferences';
import { NotificationMatrix } from './notification-matrix';
import { Privacy, Schedule } from './notification-schedule';
import './notification-settings.css';

const Connections = lazy(() => import('./channel-connections'));
const t = settingsRu.notifications;
function failure(error: unknown) {
  if (error instanceof NotificationError) {
    switch (error.status) {
      case 400:
        return t.invalid;
      case 404:
        return t.denied;
      case 409:
        return t.conflict;
      case 429:
        return t.limit;
    }
  }
  return ru.connectionError;
}
function TestButton({ disabled }: { disabled: boolean }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    setStatus('');
    try {
      const result = await testTelegram();
      setStatus(t.statuses[result.status]);
    } catch (error) {
      setStatus(error instanceof NotificationError && error.status === 429 ? t.limit : t.statuses.failed);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="secondary" disabled={disabled || busy} onClick={() => void send()}>
        {t.test}
      </button>
      <small>{t.testHint}</small>
      <span role="status">{status}</span>
    </>
  );
}
function ChangeList({ rows }: { rows: Preference[] }) {
  return (
    <ul>
      {rows.map(({ scope, values }, i) => (
        <li key={i}>
          {[
            scope.type && t.types[scope.type],
            scope.category && t.categories[scope.category],
            scope.channel && t.channels[scope.channel],
          ]
            .filter(Boolean)
            .join(' · ') || t.general}
          {' — '}
          {fields(values)
            .map(
              (field) =>
                ({ ...t.fields, ...t.financial, reminders: t.financial.time })[field] +
                ' → ' +
                (values[field] == null
                  ? t.inherit
                  : field === 'mode' && values.mode
                    ? t[values.mode]
                    : JSON.stringify(values[field])),
            )
            .join(', ')}
        </li>
      ))}
    </ul>
  );
}
export function NotificationPanel({ portfolios }: { portfolios: Portfolio[] }) {
  const { setDirty, navigate } = useAppRouter();
  const context = useContext(NotificationDraftContext);
  const [resume] = useState(() =>
    context && context.cache.current?.userId === context.userId ? context.cache.current : null,
  );
  const [data, setData] = useState<NotificationSettings>();
  const [portfolioId, setPortfolioId] = useState(resume?.portfolioId ?? '');
  const [draft, setDraft] = useState<Preference[]>(resume?.draft ?? []);
  const [preview, setPreview] = useState<Preference[]>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [offline, setOffline] = useState(!navigator.onLine);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  useEffect(() => {
    if (context && data)
      context.cache.current = draft.length
        ? { userId: context.userId, portfolioId, draft, version: data.version }
        : null;
  }, [context, data, draft, portfolioId]);
  useEffect(() => {
    setDirty(draft.length > 0);
    return () => setDirty(false);
  }, [draft.length, setDirty]);
  useEffect(() => {
    let live = true;
    void getPreferences(resume?.portfolioId ?? '')
      .then((result) => {
        if (live) {
          setData(result);
          if (resume && resume.version !== result.version) setError(t.conflict);
        }
      })
      .catch((e) => {
        if (live) setError(failure(e));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, []);
  async function load(id: string, action: 'switch' | 'discard' | 'review' = 'switch') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const next = await getPreferences(id);
      if (draft.length && action === 'switch' && data?.version !== next.version) {
        setError(t.conflict);
        return;
      }
      if (draft.length && action === 'review') {
        setDraft(update(next.preferences, [], draft));
        setMessage(t.review);
      }
      setData(next);
      setPortfolioId(id);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!data || !draft.length || busy || offline) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const next = await patchPreferences({ version: data.version, changes: draft });
      setDraft([]);
      setData(next);
      setRevision((n) => n + 1);
      setMessage(t.saved);
      window.dispatchEvent(new Event('notification-change'));
      // PATCH рассчитывает итог для единственного портфеля из изменений, иначе для аккаунта.
      const ids = new Set(draft.flatMap((p) => (p.scope.portfolioId ? [p.scope.portfolioId] : [])));
      setPortfolioId(ids.size === 1 ? ([...ids][0] ?? '') : '');
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  function get(scope: Scope) {
    return { ...read(data?.preferences ?? [], scope), ...read(draft, scope) };
  }
  function apply(rows: Preference[]) {
    setMessage('');
    if (error !== t.conflict) setError('');
    setDraft(update(data?.preferences ?? [], draft, rows));
    setPreview(undefined);
  }
  const editor = { get, change: (scope: Scope, values: Values) => apply([{ scope, values }]) };
  const telegram = data?.channels.find((c) => c.channel === 'telegram');
  const general = get({});
  const base = portfolioId ? { portfolioId } : {};
  const reset = data && portfolioId ? resetPortfolio(data.preferences, draft, portfolioId) : [];
  const missing = portfolioId && !portfolios.some((p) => p.id === portfolioId);
  const invalid = [
    general.quiet,
    get({ channel: 'email' }).quiet,
    get({ channel: 'push' }).quiet,
    get({ channel: 'telegram' }).quiet,
    ...[general, get({ channel: 'telegram' }), get({ channel: 'toast' })].flatMap((v) => v.weekly ?? []),
  ].some((q) => q && q.start === q.end);
  return (
    <section className="notify">
      <h2 className="settings-section-title">{t.title}</h2>
      {offline && <p role="alert">{ru.offlineUnavailable}</p>}
      {data && (
        <Suspense fallback={<p role="status">{ru.wait}</p>}>
          <Connections offline={offline} changed={() => void load(portfolioId)} />
        </Suspense>
      )}
      {data && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy || offline}>
            <legend>{t.general}</legend>
            <p>{t.intro}</p>
            <div className="notify-row">
              {data.channels.map(({ channel, available, connected, enabled }) => {
                const scope = { channel };
                const values = get(scope);
                return (
                  <label key={channel}>
                    <input
                      type="checkbox"
                      checked={values.mode !== 'off' && (values.enabled ?? enabled)}
                      onChange={(e) =>
                        editor.change(scope, {
                          enabled: e.target.checked,
                          ...(values.mode === 'off' && e.target.checked && { mode: null }),
                        })
                      }
                    />
                    {t.channels[channel]}
                    {!available ? ' · ' + t.reasons.unavailable : !connected ? ' · ' + t.reasons.unverified : ''}
                  </label>
                );
              })}
              <label>
                {t.counter}
                <select
                  value={general.counter ?? 'all'}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === 'all' || value === 'important' || value === 'off')
                      editor.change({}, { counter: value });
                  }}
                >
                  {Object.entries(t.counters).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!data.channels.some((c) => (c.channel === 'email' || c.channel === 'push') && c.available) && (
              <p>{t.future}</p>
            )}
            <div className="notify-row">
              <button type="button" className="secondary" onClick={() => navigate('/settings/telegram')}>
                {t.connect}
              </button>
              <TestButton disabled={!telegram?.available || !telegram.connected} />
            </div>
            <Schedule key={revision} editor={editor} timezone={data.timezone} />
            <Weekly editor={editor} />
            <Privacy editor={editor} />
            <ChannelRules editor={editor} />
            <label>
              {t.historyDays}
              <select
                value={general.historyDays ?? 90}
                onChange={(e) =>
                  editor.change(
                    {},
                    { historyDays: e.target.value === '30' ? 30 : e.target.value === '365' ? 365 : 90 },
                  )
                }
              >
                {[30, 90, 365].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <small>{t.keep}</small>
            <div className="notify-row">
              <label>
                {t.scope}
                <select value={portfolioId} onChange={(e) => void load(e.target.value)}>
                  <option value="">{t.global}</option>
                  {portfolios.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {portfolioId && !missing && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={get(base).enabled !== false && get(base).mode !== 'off'}
                      onChange={(e) =>
                        editor.change(base, { enabled: e.target.checked ? null : false, mode: null })
                      }
                    />
                    {t.portfolio}
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!reset.length}
                    onClick={() => setPreview(reset)}
                  >
                    {t.reset}
                  </button>
                </>
              )}
              {!missing && (
                <label>
                  {t.assigned}
                  <select
                    value={String(get(base).onlyAssigned ?? '')}
                    onChange={(e) =>
                      editor.change(base, {
                        onlyAssigned: e.target.value === '' ? null : e.target.value === 'true',
                      })
                    }
                  >
                    <option value="">{t.inherit}</option>
                    <option value="true">{t.enabled}</option>
                    <option value="false">{t.disabled}</option>
                  </select>
                </label>
              )}
            </div>
            {missing ? (
              <p role="alert">{t.denied}</p>
            ) : (
              <NotificationMatrix
                portfolio={portfolios.find((p) => p.id === portfolioId)}
                data={data}
                portfolioId={portfolioId}
                editor={editor}
                preview={setPreview}
              />
            )}
          </fieldset>
          <div className="notify-actions notify-row">
            <button disabled={busy || offline || !!missing || invalid || !draft.length || error === t.conflict}>
              {ru.save}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!draft.length || busy}
              onClick={() => {
                setDraft([]);
                setRevision((n) => n + 1);
                setError('');
                setMessage('');
                if (error === t.conflict) void load(portfolioId, 'discard');
              }}
            >
              {ru.cancel}
            </button>
            <span role="status">{busy ? ru.wait : message || (draft.length ? t.pending : '')}</span>
            {error && (
              <p role="alert" className="error">
                {error}{' '}
                {error === t.conflict && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={offline || busy}
                    onClick={() => void load(portfolioId, 'review')}
                  >
                    {t.reload}
                  </button>
                )}
              </p>
            )}
          </div>
        </form>
      )}
      {data && (
        <>
          <History disabled={offline || busy} timezone={data.timezone} />
          {context && <Sound userId={context.userId} />}
        </>
      )}
      {!data &&
        (busy ? (
          <p role="status">{ru.wait}</p>
        ) : (
          <p role="alert">
            {error}{' '}
            <button disabled={offline} onClick={() => void load('')}>
              {ru.retry}
            </button>
          </p>
        ))}
      {preview && (
        <Dialog
          title={t.preview}
          close={() => setPreview(undefined)}
          initialFocus=".settings-dialog-actions .secondary"
        >
          <p>{portfolios.find((p) => p.id === portfolioId)?.name ?? t.global}</p>
          <ChangeList rows={preview} />
          <div className="settings-dialog-actions">
            <button className="secondary" onClick={() => setPreview(undefined)}>
              {ru.cancel}
            </button>
            <button disabled={offline} onClick={() => apply(preview)}>
              {ru.pickerApply}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
