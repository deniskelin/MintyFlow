import { ChannelRules } from './channel-connections-rules';
import Connections from './channel-connections';
import { History, Weekly, Sound } from './notification-options';
import { NotificationDraftContext } from './notification-draft';
import { editSchedule, scheduleDiff } from './notification-plan';
import {
  notificationScheduleSchema,
  type NotificationSchedule,
  type NotificationSettings,
  type Portfolio,
} from './contracts';
import { lazy, Suspense, useContext, useEffect, useState } from 'react';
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

const Plan = lazy(() => import('./notification-plan-editor'));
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
  const [schedule, setSchedule] = useState<NotificationSchedule>(resume?.schedule ?? {});
  const dirty = draft.length > 0 || Object.keys(schedule).length > 0;
  const [conflict, setConflict] = useState(false);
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
      context.cache.current = dirty
        ? { userId: context.userId, portfolioId, draft, schedule, version: data.version, conflict }
        : null;
  }, [context, data, draft, portfolioId, schedule, dirty, conflict]);
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);
  useEffect(() => {
    let live = true;
    void getPreferences(resume?.portfolioId ?? '')
      .then((result) => {
        if (live) {
          setData(result);
          if (resume && (resume.conflict || resume.version !== result.version)) setConflict(true);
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
      if (dirty && action === 'switch' && (conflict || data?.version !== next.version)) {
        setConflict(true);
        return;
      }
      if (dirty && action === 'review') {
        setDraft(update(next.preferences, [], draft));
        setSchedule(scheduleDiff(next.schedule, schedule));
        setMessage(t.review);
      }
      setConflict(false);
      setData(next);
      setPortfolioId(id);
    } catch (e) {
      if (e instanceof NotificationError && e.status === 409) setConflict(true);
      else setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!data || !dirty || busy || offline || conflict || invalid) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const next = await patchPreferences({
        version: data.version,
        changes: draft,
        ...(Object.keys(schedule).length && { schedule }),
      });
      setDraft([]);
      setSchedule({});
      setConflict(false);
      setData(next);
      setRevision((n) => n + 1);
      setMessage(t.saved);
      window.dispatchEvent(new Event('notification-change'));
      // PATCH рассчитывает итог для единственного портфеля из изменений, иначе для аккаунта.
      const ids = new Set(draft.flatMap((p) => (p.scope.portfolioId ? [p.scope.portfolioId] : [])));
      setPortfolioId(ids.size === 1 ? ([...ids][0] ?? '') : '');
    } catch (e) {
      if (e instanceof NotificationError && e.status === 409) setConflict(true);
      else setError(failure(e));
    } finally {
      setBusy(false);
    }
  }
  function get(scope: Scope) {
    return { ...read(data?.preferences ?? [], scope), ...read(draft, scope) };
  }
  function apply(rows: Preference[], edits: NotificationSchedule = {}) {
    setMessage('');
    setError('');
    if (!data) return;
    const updated = update(data.preferences, draft, rows);
    setDraft(updated);
    setSchedule(editSchedule(data.schedule, schedule, edits, updated.length > 0));
    setPreview(undefined);
  }
  const editor = { get, change: (scope: Scope, values: Values) => apply([{ scope, values }]) };
  const telegram = data?.channels.find((c) => c.channel === 'telegram');
  const general = get({});
  const base = portfolioId ? { portfolioId } : {};
  const reset = data && portfolioId ? resetPortfolio(data.preferences, draft, portfolioId) : [];
  const missing = portfolioId && !portfolios.some((p) => p.id === portfolioId);
  const invalidSchedule =
    Object.keys(schedule).length > 0 &&
    (!notificationScheduleSchema.safeParse(schedule).success ||
      (!!schedule.vacation && Date.parse(schedule.vacation.until) <= Date.now()));
  const invalid =
    invalidSchedule ||
    draft.length > 100 ||
    [general, ...(data?.channels.map(({ channel }) => get({ channel })) ?? [])].some(({ quiet, weekly }) =>
      [quiet, ...(weekly ?? [])].some((q) => q && q.start === q.end),
    );
  return (
    <>
      {offline && <p role="alert">{ru.offlineUnavailable}</p>}
      {data && <Connections offline={offline} changed={() => void load(portfolioId)} />}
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
            <Suspense fallback={<p role="status">{ru.wait}</p>}>
              <Plan
                key={revision}
                data={data}
                portfolios={portfolios}
                schedule={{ ...data.schedule, ...schedule }}
                get={get}
                apply={apply}
              />
            </Suspense>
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
            {invalidSchedule && <p role="alert">{t.plan.invalid}</p>}
            {draft.length > 100 && <p role="alert">{t.plan.limit}</p>}
            <button disabled={busy || offline || !!missing || invalid || !dirty || conflict}>{ru.save}</button>
            <button
              type="button"
              className="secondary"
              disabled={!dirty || busy}
              onClick={() => {
                setDraft([]);
                setSchedule({});
                setRevision((n) => n + 1);
                setError('');
                setMessage('');
                if (conflict) {
                  setConflict(false);
                  void load(portfolioId, 'discard');
                }
              }}
            >
              {ru.cancel}
            </button>
            <span role="status">{busy ? ru.wait : message || (dirty ? t.pending : '')}</span>
            {(error || conflict) && (
              <p role="alert" className="error">
                {error || t.conflict}{' '}
                {conflict && (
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
    </>
  );
}
