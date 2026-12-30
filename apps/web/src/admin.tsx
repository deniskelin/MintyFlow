import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { followLink } from './routing/follow-link';
import { useAppRouter } from './routing/app-router';
import { Dialog } from './finance';
import { formValues, type ResponseSchema } from './api';
import {
  adminDemoCleanupResponseSchema,
  adminDemoPageSchema,
  adminResetPasswordResponseSchema,
  adminTestTelegramResponseSchema,
  adminUserDetailResponseSchema,
  adminRegistrationSchema,
  type AdminDemoPage,
  type AdminRegistration,
  adminUsersPageSchema,
  type AdminPortfolioStatus,
  type AdminResetPasswordResponse,
  type AdminUserDetailResponse,
  type AdminUserRow,
  type AdminUsersPage,
  type BotState,
  type UserStatus,
} from './contracts';
import { Journal } from './journal/Journal';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import './admin.css';

export { Journal };

type FilterState = {
  query: string;
  status: string;
  role: string;
  telegram: string;
  botState: string;
};

export function errorMessage(payload: unknown, fallback: string) {
  if (payload && typeof payload === 'object' && 'message' in payload) {
    const value = payload.message;
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string').join(' ');
  }
  return fallback;
}

async function adminRequest<T>(path: string, schema: ResponseSchema<T>, data?: object): Promise<T>;
async function adminRequest(path: string, schema: null, data?: object): Promise<undefined>;
async function adminRequest<T>(
  path: string,
  schema: ResponseSchema<T> | null,
  data?: object,
): Promise<T | undefined> {
  const response = await fetch('/api/admin' + path, {
    method: data ? 'POST' : 'GET',
    ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    throw new Error(errorMessage(payload, ru.connectionError));
  }
  if (response.status === 204) return undefined;
  const payload: unknown = await response.json();
  return schema ? schema.parse(payload) : undefined;
}

function dateTime(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
}

function shortId(value: string) {
  return value.slice(0, 8);
}

const botStateEntries = Object.entries(settingsRu.auditUi.botStates);
const botStates = Object.fromEntries(botStateEntries);

function Copy({ value, label }: { value: string; label?: string | undefined }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="plain admin-copy"
      aria-label={label ?? ru.adminPanel.copyId}
      onClick={() => {
        void navigator.clipboard
          .writeText(value)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => undefined);
      }}
    >
      {copied ? ru.adminPanel.copied : <code>{value}</code>}
    </button>
  );
}

function StatusBadge({ status }: { status: UserStatus }) {
  return (
    <span className={'admin-badge admin-status-' + status.toLowerCase()}>
      {status === 'ACTIVE' ? ru.adminPanel.active : ru.adminPanel.blocked}
    </span>
  );
}

function BotBadge({ state }: { state: BotState }) {
  return <span className={'admin-badge admin-bot-' + state.toLowerCase()}>{botStates[state] ?? state}</span>;
}

type AdminAuth = { requiresPassword: boolean; totp: boolean };

function Confirm({
  title,
  hint,
  confirmLabel,
  busy,
  danger,
  credentials,
  onCancel,
  onConfirm,
  children,
}: {
  title: string;
  hint?: string | undefined;
  confirmLabel?: string | undefined;
  busy?: boolean | undefined;
  danger?: boolean | undefined;
  credentials?: AdminAuth | undefined;
  onCancel: () => void;
  onConfirm: (values: Record<string, string>) => void;
  children?: ReactNode | undefined;
}) {
  return (
    <Dialog close={() => !busy && onCancel()}>
      <form
        className="admin-confirm"
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm(formValues(new FormData(event.currentTarget)));
        }}
      >
        <h1>{title}</h1>
        {hint && <p>{hint}</p>}
        {children}
        {credentials?.requiresPassword && (
          <label>
            {ru.password}
            <input type="password" name="password" required autoComplete="current-password" />
          </label>
        )}
        {credentials?.totp && (
          <label>
            {ru.factor}
            <input name="code" required autoComplete="one-time-code" />
          </label>
        )}
        <button className={danger ? 'danger' : undefined} disabled={busy}>
          {busy ? ru.wait : (confirmLabel ?? ru.adminPanel.confirm)}
        </button>
        <button type="button" className="plain" disabled={busy} onClick={onCancel}>
          {ru.adminPanel.cancel}
        </button>
      </form>
    </Dialog>
  );
}

export function ActivityLog({ userId, reloadKey }: { userId: string; reloadKey?: number | undefined }) {
  return (
    <section id="settings-journal" className="admin-panel settings-journal">
      <Journal
        userId={userId}
        title={ru.adminPanel.journalTitle}
        hint={ru.adminPanel.personalJournalHint}
        reloadKey={reloadKey}
      />
    </section>
  );
}

export function AdminPanel({
  section,
  currentUserId,
  navigate,
}: {
  section: keyof typeof settingsRu.adminSections;
  currentUserId: string;
  navigate: (href: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="admin-page">
      <h1 ref={heading} tabIndex={-1}>
        {ru.adminPanel.title}
      </h1>
      <nav className="admin-nav" aria-label={ru.adminPanel.title}>
        {(['users', 'demo', 'settings', 'journal'] as const).map((key) => {
          const href = key === 'users' ? '/admin' : '/admin/' + key;
          return (
            <a
              key={key}
              href={href}
              aria-current={section === key ? 'page' : undefined}
              onClick={(event) => followLink(event, href, navigate)}
            >
              {settingsRu.adminSections[key]}
            </a>
          );
        })}
      </nav>
      {section === 'users' ? (
        <AdminDirectory currentUserId={currentUserId} />
      ) : section === 'demo' ? (
        <AdminDemo />
      ) : section === 'settings' ? (
        <AdminRegistrationSettings />
      ) : (
        <section className="admin-panel">
          <Journal admin="global" userId={currentUserId} />
        </section>
      )}
    </section>
  );
}

function formatBytes(value: number) {
  const units = ru.demoUi.sizeUnits;
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(amount)} ${units[index]}`;
}

function AdminDemo() {
  const [data, setData] = useState<AdminDemoPage>();
  const [auth, setAuth] = useState<AdminAuth>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState({ status: 'ACTIVE', fixture: '', source: 'ALL', q: '', page: 1 });
  const [action, setAction] = useState<
    { kind: 'terminate'; id: string; label: string } | { kind: 'cleanup' } | undefined
  >();

  async function load(next = filters) {
    setError('');
    const params = new URLSearchParams();
    params.set('page', String(next.page));
    params.set('limit', '50');
    if (next.status) params.set('status', next.status);
    if (next.fixture) params.set('fixture', next.fixture);
    if (next.source) params.set('source', next.source);
    if (next.q.trim()) params.set('q', next.q.trim());
    try {
      setData(await adminRequest('/demo-sessions?' + params.toString(), adminDemoPageSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    }
  }

  useEffect(() => {
    void adminRequest('/registration', adminRegistrationSchema)
      .then(setAuth)
      .catch(() => undefined);
    void load(filters);
  }, []);

  async function confirm(credentials: Record<string, string>) {
    if (!action || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (action.kind === 'cleanup')
        await adminRequest('/demo-sessions/cleanup', adminDemoCleanupResponseSchema, credentials);
      else await adminRequest('/demo-sessions/' + action.id + '/terminate', null, credentials);
      setAction(undefined);
      setMessage(ru.demoUi.done);
      await load(filters);
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  const apply = (page = 1) => {
    const next = { ...filters, page };
    setFilters(next);
    void load(next);
  };

  return (
    <section className="admin-panel admin-demo">
      <h2 className="settings-section-title">{ru.demoUi.sessions}</h2>
      {data?.limits.enabled === false && <p className="error">{ru.demoUi.disabled}</p>}
      <form
        className="admin-filters"
        onSubmit={(event) => {
          event.preventDefault();
          apply(1);
        }}
      >
        <label className="admin-search">
          {ru.adminPanel.search}
          <input
            value={filters.q}
            maxLength={100}
            placeholder={ru.demoUi.searchPlaceholder}
            onChange={(event) => setFilters((previous) => ({ ...previous, q: event.target.value }))}
          />
        </label>
        <label>
          {ru.demoUi.filterStatus}
          <select
            value={filters.status}
            onChange={(event) => setFilters((previous) => ({ ...previous, status: event.target.value }))}
          >
            <option value="ACTIVE">{ru.demoUi.active}</option>
            <option value="EXPIRED">{ru.demoUi.expiredFilter}</option>
            <option value="ALL">{ru.demoUi.all}</option>
          </select>
        </label>
        <label>
          {ru.demoUi.filterType}
          <select
            value={filters.fixture}
            onChange={(event) => setFilters((previous) => ({ ...previous, fixture: event.target.value }))}
          >
            <option value="">{ru.demoUi.all}</option>
            {['family', 'deficit', 'credit', 'large', 'empty'].map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ru.demoUi.filterSource}
          <select
            value={filters.source}
            onChange={(event) => setFilters((previous) => ({ ...previous, source: event.target.value }))}
          >
            <option value="ALL">{ru.demoUi.all}</option>
            <option value="ACCOUNT">{ru.demoUi.accountSource}</option>
            <option value="ANONYMOUS">{ru.demoUi.anonymousSource}</option>
          </select>
        </label>
        <div className="admin-filter-buttons">
          <button>{ru.demoUi.apply}</button>
          <button
            type="button"
            className="plain"
            onClick={() => {
              const next = { status: 'ACTIVE', fixture: '', source: 'ALL', q: '', page: 1 };
              setFilters(next);
              void load(next);
            }}
          >
            {ru.adminPanel.reset}
          </button>
          <button
            type="button"
            className="plain"
            onClick={() => {
              setAction({ kind: 'cleanup' });
            }}
            disabled={!data || data.summary.expired === 0}
          >
            {ru.demoUi.cleanup}
          </button>
        </div>
      </form>
      {data && (
        <>
          <div className="admin-grid">
            <div className="tg-card">
              <dl className="admin-dl">
                <dt>{ru.demoUi.summaryActive}</dt>
                <dd>
                  {data.summary.active} / {data.limits.maxActive}
                </dd>
                <dt>{ru.demoUi.summaryExpired}</dt>
                <dd>{data.summary.expired}</dd>
              </dl>
            </div>
            <div className="tg-card">
              <dl className="admin-dl">
                <dt>{ru.demoUi.summaryBytes}</dt>
                <dd>
                  {formatBytes(data.summary.totalBytesApprox)} / {formatBytes(data.limits.maxTotalStoredBytes)}
                </dd>
                <dt>{ru.demoUi.summaryLimit}</dt>
                <dd>{formatBytes(data.limits.maxStoredBytes)}</dd>
              </dl>
            </div>
          </div>
          {message && (
            <p role="status" className="success">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!data.items.length ? (
            <p className="tg-hint">{ru.demoUi.empty}</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>{ru.demoUi.type}</th>
                    <th>{ru.demoUi.owner}</th>
                    <th>{ru.demoUi.status}</th>
                    <th>{ru.demoUi.createdAt}</th>
                    <th>{ru.demoUi.expiresAt}</th>
                    <th>{ru.demoUi.size}</th>
                    <th>{ru.demoUi.entities}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => {
                    const owner = item.source?.email ?? item.source?.id ?? ru.demoUi.anonymous;
                    return (
                      <tr key={item.id}>
                        <td>
                          {item.fixture}
                          <div className="admin-subline">
                            <Copy value={item.id} />
                          </div>
                        </td>
                        <td>
                          {owner}
                          <div className="admin-subline">
                            <Copy value={item.demoUserId} />
                          </div>
                        </td>
                        <td>
                          <span className={'admin-badge admin-status-' + item.status.toLowerCase()}>
                            {item.status === 'ACTIVE' ? ru.adminPanel.active : ru.demoUi.expiredFilter}
                          </span>
                        </td>
                        <td>{dateTime(item.createdAt)}</td>
                        <td>{dateTime(item.expiresAt)}</td>
                        <td>{formatBytes(item.approximateBytes)}</td>
                        <td>
                          {item.counts.total}
                          <div className="admin-subline">
                            {item.counts.portfolios} портф. · {item.counts.operations} опер. ·{' '}
                            {item.counts.accounts} счет.
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="plain"
                            onClick={() => setAction({ kind: 'terminate', id: item.id, label: item.fixture })}
                          >
                            {ru.demoUi.terminate}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {data.items.length > 0 && (
            <div className="admin-cards">
              {data.items.map((item) => {
                const owner = item.source?.email ?? item.source?.id ?? ru.demoUi.anonymous;
                return (
                  <article key={item.id} className="tg-card admin-user-card">
                    <div className="admin-card-head">
                      <strong>{item.fixture}</strong>
                      <span className={'admin-badge admin-status-' + item.status.toLowerCase()}>
                        {item.status === 'ACTIVE' ? ru.adminPanel.active : ru.demoUi.expiredFilter}
                      </span>
                    </div>
                    <div className="admin-subline">{owner}</div>
                    <dl className="admin-dl">
                      <dt>{ru.demoUi.createdAt}</dt>
                      <dd>{dateTime(item.createdAt)}</dd>
                      <dt>{ru.demoUi.expiresAt}</dt>
                      <dd>{dateTime(item.expiresAt)}</dd>
                      <dt>{ru.demoUi.size}</dt>
                      <dd>{formatBytes(item.approximateBytes)}</dd>
                      <dt>{ru.demoUi.entities}</dt>
                      <dd>
                        {item.counts.total} · {item.counts.portfolios} портф. · {item.counts.operations} опер. ·{' '}
                        {item.counts.accounts} счет.
                      </dd>
                    </dl>
                    <button
                      type="button"
                      className="plain"
                      onClick={() => setAction({ kind: 'terminate', id: item.id, label: item.fixture })}
                    >
                      {ru.demoUi.terminate}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
          <div className="admin-pager">
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => {
                const next = { ...filters, page: data.page - 1 };
                setFilters(next);
                void load(next);
              }}
            >
              {ru.demoUi.prev}
            </button>
            <span>
              {ru.demoUi.page} {data.page} {ru.demoUi.of} {data.totalPages}
            </span>
            <button
              type="button"
              disabled={data.page >= data.totalPages}
              onClick={() => {
                const next = { ...filters, page: data.page + 1 };
                setFilters(next);
                void load(next);
              }}
            >
              {ru.demoUi.next}
            </button>
          </div>
        </>
      )}
      {!data && !error && <p role="status">{ru.wait}</p>}
      {error && !data && (
        <button type="button" onClick={() => void load(filters)}>
          {ru.demoUi.retry}
        </button>
      )}
      {action && (
        <Confirm
          title={action.kind === 'cleanup' ? ru.demoUi.cleanupTitle : ru.demoUi.terminateTitle}
          hint={action.kind === 'cleanup' ? ru.demoUi.cleanupHint : ru.demoUi.terminateHint}
          confirmLabel={ru.demoUi.confirm}
          danger
          busy={busy}
          credentials={auth}
          onCancel={() => setAction(undefined)}
          onConfirm={(values) => void confirm(values)}
        />
      )}
    </section>
  );
}

function AdminRegistrationSettings() {
  const [data, setData] = useState<AdminRegistration>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [registrationConfirm, setRegistrationConfirm] = useState<boolean>();

  useEffect(() => {
    void adminRequest('/registration', adminRegistrationSchema)
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : ru.connectionError));
  }, []);
  async function toggleRegistration(open: boolean, credentials: Record<string, string>) {
    setBusy(true);
    setError('');
    try {
      await adminRequest('/registration', null, { open, ...credentials });
      setRegistrationConfirm(undefined);
      setMessage(ru.adminPanel.saved);
      setData((previous) => previous && { ...previous, registrationOpen: open });
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-panel">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {data && (
        <div className="tg-card admin-registration">
          <strong>
            {data.registrationOpen ? ru.adminPanel.registrationOpen : ru.adminPanel.registrationClosed}
          </strong>
          <p className="tg-hint">{ru.adminPanel.registrationHint}</p>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => setRegistrationConfirm(!data.registrationOpen)}
          >
            {data.registrationOpen ? ru.adminPanel.closeRegistration : ru.adminPanel.openRegistration}
          </button>
        </div>
      )}

      {registrationConfirm !== undefined && data && (
        <Confirm
          title={
            registrationConfirm ? ru.adminPanel.confirmOpenRegistration : ru.adminPanel.confirmCloseRegistration
          }
          hint={
            registrationConfirm
              ? ru.adminPanel.confirmOpenRegistrationHint
              : ru.adminPanel.confirmCloseRegistrationHint
          }
          busy={busy}
          credentials={{ requiresPassword: data.requiresPassword, totp: data.totp }}
          onCancel={() => setRegistrationConfirm(undefined)}
          onConfirm={(values) => void toggleRegistration(registrationConfirm, values)}
        />
      )}
    </section>
  );
}

function AdminDirectory({ currentUserId }: { currentUserId?: string | undefined }) {
  const router = useAppRouter();
  const selected = router.query.user ?? undefined;
  const previousSelected = useRef<string | undefined>(undefined);
  const openerRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef(0);

  useEffect(() => {
    const previous = previousSelected.current;
    previousSelected.current = selected;
    if (selected) {
      if (!previous) window.scrollTo(0, 0);
      return undefined;
    }
    if (!previous) return undefined;
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, scrollRef.current);
      const opener = openerRef.current;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected]);

  function open(id: string) {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    scrollRef.current = window.scrollY;
    router.navigate('/admin?user=' + encodeURIComponent(id));
  }

  function back() {
    router.navigate('/admin');
  }

  return (
    <>
      <div hidden={!!selected}>
        <AdminUsers select={open} />
      </div>
      {selected && <AdminUser id={selected} currentUserId={currentUserId} back={back} />}
    </>
  );
}

function AdminUsers({ select }: { select: (id: string) => void }) {
  const [filters, setFilters] = useState<FilterState>({
    query: '',
    status: 'ALL',
    role: 'ALL',
    telegram: 'ALL',
    botState: 'ALL',
  });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminUsersPage>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(targetPage = page, targetFilters = filters) {
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: '50' });
      for (const [key, value] of Object.entries(targetFilters)) {
        if (value && value !== 'ALL') params.set(key, value);
      }
      setData(await adminRequest('/users?' + params.toString(), adminUsersPageSchema));
      setPage(targetPage);
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load(1, filters);
  }, []);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = formValues(new FormData(event.currentTarget));
    const next: FilterState = {
      query: (values.query ?? '').trim(),
      status: values.status ?? 'ALL',
      role: values.role ?? 'ALL',
      telegram: values.telegram ?? 'ALL',
      botState: values.botState ?? 'ALL',
    };
    setFilters(next);
    void load(1, next);
  }

  function reset() {
    const next: FilterState = { query: '', status: 'ALL', role: 'ALL', telegram: 'ALL', botState: 'ALL' };
    setFilters(next);
    void load(1, next);
  }

  function selectUser(userId: string) {
    if (!data) return;
    select(userId);
  }

  const userLabel = (user: AdminUserRow) =>
    user.email ??
    (user.telegram?.username
      ? '@' + user.telegram.username
      : user.telegram
        ? 'Telegram ' + user.telegram.telegramId
        : ru.telegramAccount);

  return (
    <section className="admin-panel">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form className="admin-filters" onSubmit={apply}>
        <label className="admin-search">
          {ru.adminPanel.search}
          <input
            name="query"
            type="search"
            value={filters.query}
            placeholder={ru.adminPanel.searchPlaceholder}
            maxLength={100}
            onChange={(event) => setFilters({ ...filters, query: event.currentTarget.value })}
          />
        </label>
        <label>
          {ru.adminPanel.status}
          <select
            name="status"
            value={filters.status}
            onChange={(event) => setFilters({ ...filters, status: event.currentTarget.value })}
          >
            <option value="ALL">{ru.adminPanel.all}</option>
            <option value="ACTIVE">{ru.adminPanel.active}</option>
            <option value="BLOCKED">{ru.adminPanel.blocked}</option>
          </select>
        </label>
        <label>
          {ru.adminPanel.role}
          <select
            name="role"
            value={filters.role}
            onChange={(event) => setFilters({ ...filters, role: event.currentTarget.value })}
          >
            <option value="ALL">{ru.adminPanel.all}</option>
            <option value="ADMIN">{ru.adminPanel.admin}</option>
            <option value="USER">{ru.adminPanel.user}</option>
          </select>
        </label>
        <label>
          {ru.adminPanel.telegram}
          <select
            name="telegram"
            value={filters.telegram}
            onChange={(event) => setFilters({ ...filters, telegram: event.currentTarget.value })}
          >
            <option value="ALL">{ru.adminPanel.all}</option>
            <option value="LINKED">{ru.adminPanel.linked}</option>
            <option value="UNLINKED">{ru.adminPanel.unlinked}</option>
          </select>
        </label>
        <label>
          {ru.adminPanel.botState}
          <select
            name="botState"
            value={filters.botState}
            onChange={(event) => setFilters({ ...filters, botState: event.currentTarget.value })}
          >
            <option value="ALL">{ru.adminPanel.all}</option>
            {botStateEntries.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="admin-filter-buttons">
          <button className="secondary" disabled={busy}>
            {ru.adminPanel.apply}
          </button>
          <button type="button" className="plain" disabled={busy} onClick={reset}>
            {ru.adminPanel.reset}
          </button>
        </div>
      </form>

      {busy && !data && <p role="status">{ru.wait}</p>}
      {data && !data.users.length && <p className="tg-hint">{ru.adminPanel.empty}</p>}
      {data && data.users.length > 0 && (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>{ru.adminPanel.users}</th>
                  <th>{ru.adminPanel.status}</th>
                  <th>{ru.adminPanel.telegram}</th>
                  <th>{ru.adminPanel.portfolios}</th>
                  <th>{ru.adminPanel.lastActivity}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <strong>{userLabel(user)}</strong>
                      {user.isAdmin && (
                        <span className="admin-badge admin-badge-admin">{ru.adminPanel.adminBadge}</span>
                      )}
                      <div className="admin-subline">
                        <Copy value={user.id} />
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={user.status} />
                    </td>
                    <td>
                      {user.telegram ? (
                        <div className="admin-tg-cell">
                          <span>
                            {user.telegram.username ? '@' + user.telegram.username : user.telegram.telegramId}
                          </span>
                          <BotBadge state={user.telegram.botState} />
                        </div>
                      ) : (
                        <span className="tg-hint">{ru.adminPanel.unlinked}</span>
                      )}
                    </td>
                    <td>{user.portfolios}</td>
                    <td>{dateTime(user.lastActivityAt)}</td>
                    <td>
                      <button className="secondary" onClick={() => selectUser(user.id)}>
                        {ru.adminPanel.open}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="admin-cards">
            {data.users.map((user) => (
              <article key={user.id} className="tg-card admin-user-card">
                <div className="admin-card-head">
                  <strong>{userLabel(user)}</strong>
                  <StatusBadge status={user.status} />
                </div>
                {user.isAdmin && <span className="admin-badge admin-badge-admin">{ru.adminPanel.adminBadge}</span>}
                <div className="admin-subline">
                  ID: <Copy value={user.id} />
                </div>
                <dl className="admin-dl">
                  <div>
                    <dt>{ru.adminPanel.telegram}</dt>
                    <dd>
                      {user.telegram
                        ? `${user.telegram.username ? '@' + user.telegram.username : user.telegram.telegramId} · ${settingsRu.auditUi.botStates[user.telegram.botState]}`
                        : ru.adminPanel.unlinked}
                    </dd>
                  </div>
                  <div>
                    <dt>{ru.adminPanel.portfolios}</dt>
                    <dd>{user.portfolios}</dd>
                  </div>
                  <div>
                    <dt>{ru.adminPanel.lastActivity}</dt>
                    <dd>{dateTime(user.lastActivityAt)}</dd>
                  </div>
                </dl>
                <button className="secondary" onClick={() => selectUser(user.id)}>
                  {ru.adminPanel.open}
                </button>
              </article>
            ))}
          </div>
          <div className="admin-pager">
            <button
              type="button"
              className="secondary"
              disabled={busy || data.page <= 1}
              onClick={() => void load(data.page - 1)}
            >
              {ru.adminPanel.prev}
            </button>
            <span>
              {ru.adminPanel.page} {data.page} {ru.adminPanel.of} {data.totalPages}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={busy || data.page >= data.totalPages}
              onClick={() => void load(data.page + 1)}
            >
              {ru.adminPanel.next}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type Action = 'block' | 'unblock' | 'revoke' | 'reset' | 'unlink' | 'test' | 'makeAdmin' | 'removeAdmin';

function AdminUser({
  id,
  currentUserId,
  back,
}: {
  id: string;
  currentUserId?: string | undefined;
  back: () => void;
}) {
  const [detail, setDetail] = useState<AdminUserDetailResponse>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<Action>();
  const [reason, setReason] = useState('');
  const [resetCode, setResetCode] = useState<AdminResetPasswordResponse>();
  const [journalVersion, setJournalVersion] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const loaded = !!detail;

  useEffect(() => {
    if (loaded) headingRef.current?.focus({ preventScroll: true });
  }, [id, loaded]);

  async function load() {
    setError('');
    try {
      setDetail(await adminRequest('/users/' + id, adminUserDetailResponseSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    }
  }
  useEffect(() => {
    void load();
  }, [id]);

  async function run(next: Action, credentials: Record<string, string>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (next === 'block') await adminRequest('/users/' + id + '/block', null, { reason, ...credentials });
      else if (next === 'unblock') await adminRequest('/users/' + id + '/unblock', null, credentials);
      else if (next === 'revoke') await adminRequest('/users/' + id + '/revoke-sessions', null, credentials);
      else if (next === 'reset') {
        const result = await adminRequest(
          '/users/' + id + '/reset-password',
          adminResetPasswordResponseSchema,
          credentials,
        );
        setResetCode(result);
      } else if (next === 'unlink') await adminRequest('/users/' + id + '/unlink-telegram', null, credentials);
      else if (next === 'test')
        await adminRequest('/users/' + id + '/test-telegram', adminTestTelegramResponseSchema, credentials);
      else if (next === 'makeAdmin')
        await adminRequest('/users/' + id + '/admin', null, { admin: true, ...credentials });
      else if (next === 'removeAdmin')
        await adminRequest('/users/' + id + '/admin', null, { admin: false, ...credentials });
      if (next !== 'reset') setMessage(ru.adminPanel.done);
      setAction(undefined);
      setReason('');
      await load();
      setJournalVersion((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
  }

  if (!detail)
    return (
      <section className="admin-panel">
        <button type="button" className="plain admin-back" onClick={back}>
          <span className="admin-back-icon" aria-hidden="true">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 12H5" />
              <path d="m12 19-7-7 7-7" />
            </svg>
          </span>
          <span>{ru.adminPanel.back}</span>
        </button>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : (
          <p role="status">{ru.wait}</p>
        )}
      </section>
    );

  const { user, telegram, portfolios } = detail;
  const auth: AdminAuth = { requiresPassword: user.hasPassword, totp: user.totpEnabled };
  const label =
    user.email ??
    (telegram?.username
      ? '@' + telegram.username
      : telegram
        ? 'Telegram ' + telegram.telegramId
        : ru.telegramAccount);
  const self = user.id === currentUserId;
  const portfolioStatus = (status: AdminPortfolioStatus) => settingsRu.auditUi.portfolioStatuses[status];

  return (
    <section className="admin-panel">
      <div className="admin-header">
        <div className="admin-user-heading">
          <button type="button" className="plain admin-back" onClick={back}>
            <span className="admin-back-icon" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M19 12H5" />
                <path d="m12 19-7-7 7-7" />
              </svg>
            </span>
            <span>{ru.adminPanel.back}</span>
          </button>
          <h2 className="settings-section-title admin-user-title" tabIndex={-1} ref={headingRef}>
            {label}
          </h2>
          <div className="admin-subline">
            ID: <Copy value={user.id} />
          </div>
        </div>
        <StatusBadge status={user.status} />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="success" role="status">
          {message}
        </p>
      )}
      {user.blockReason && (
        <div className="admin-block-reason">
          <strong>{ru.adminPanel.blockReason}:</strong> {user.blockReason}
        </div>
      )}
      <div className="admin-grid">
        <div className="tg-card">
          <h3 className="settings-subtitle">{ru.adminPanel.account}</h3>
          <dl className="admin-dl">
            <div>
              <dt>{ru.adminPanel.createdAt}</dt>
              <dd>{dateTime(user.createdAt)}</dd>
            </div>
            <div>
              <dt>{ru.adminPanel.timezone}</dt>
              <dd>{user.timezone}</dd>
            </div>
            <div>
              <dt>{ru.adminPanel.role}</dt>
              <dd>{user.isAdmin ? ru.adminPanel.adminBadge : ru.adminPanel.user}</dd>
            </div>
            <div>
              <dt>{ru.adminPanel.methods}</dt>
              <dd>
                {[
                  user.hasPassword ? ru.adminPanel.passwordSet : ru.adminPanel.passwordNotSet,
                  user.totpEnabled ? ru.adminPanel.totpEnabled : ru.adminPanel.totpDisabled,
                  `${ru.adminPanel.passkeys}: ${user.passkeys}`,
                  `${ru.adminPanel.recoveryCodes}: ${user.recoveryCodes}`,
                ].join(' · ')}
              </dd>
            </div>
            <div>
              <dt>{ru.adminPanel.sessions}</dt>
              <dd>
                {user.sessions} · {ru.adminPanel.trustedDevices}: {user.trustedDevices}
              </dd>
            </div>
            {user.passwordResetExpiresAt && (
              <div>
                <dt>{ru.adminPanel.resetCodeActive}</dt>
                <dd>{dateTime(user.passwordResetExpiresAt)}</dd>
              </div>
            )}
          </dl>
        </div>
        <div className="tg-card">
          <h3 className="settings-subtitle">{ru.adminPanel.telegramTitle}</h3>
          {telegram ? (
            <>
              <dl className="admin-dl">
                <div>
                  <dt>Telegram ID</dt>
                  <dd>
                    <Copy value={telegram.telegramId} />
                  </dd>
                </div>
                <div>
                  <dt>Username</dt>
                  <dd>{telegram.username ? '@' + telegram.username : '—'}</dd>
                </div>
                <div>
                  <dt>Chat ID</dt>
                  <dd>{telegram.chatId}</dd>
                </div>
                <div>
                  <dt>{ru.adminPanel.lastSeen}</dt>
                  <dd>{dateTime(telegram.lastSeenAt)}</dd>
                </div>
                <div>
                  <dt>{ru.adminPanel.botState}</dt>
                  <dd>
                    <BotBadge state={telegram.botState} />
                  </dd>
                </div>
                <div>
                  <dt>{ru.adminPanel.lastBotCheck}</dt>
                  <dd>{dateTime(telegram.lastBotCheckAt)}</dd>
                </div>
                {telegram.lastBotError && (
                  <div>
                    <dt>{ru.adminPanel.lastBotError}</dt>
                    <dd className="admin-error-text">{telegram.lastBotError}</dd>
                  </div>
                )}
                <div>
                  <dt>{settingsRu.telegramEnabled}</dt>
                  <dd>
                    {user.telegramNotificationsEnabled
                      ? ru.adminPanel.notificationsEnabled
                      : ru.adminPanel.notificationsDisabled}
                  </dd>
                </div>
              </dl>
              <div className="admin-actions-row">
                <button
                  className="secondary"
                  disabled={busy || user.status === 'BLOCKED'}
                  onClick={() => setAction('test')}
                >
                  {ru.adminPanel.testTelegram}
                </button>
                <button
                  className="plain error"
                  disabled={busy || !user.hasPassword}
                  onClick={() => setAction('unlink')}
                >
                  {ru.adminPanel.unlinkTelegram}
                </button>
              </div>
            </>
          ) : (
            <p className="tg-hint">{ru.adminPanel.telegramNotLinked}</p>
          )}
        </div>
      </div>

      <div className="tg-card">
        <h3 className="settings-subtitle">{ru.adminPanel.portfoliosTitle}</h3>
        {!portfolios.length ? (
          <p className="tg-hint">{ru.adminPanel.empty}</p>
        ) : (
          <>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>{ru.adminPanel.portfolioName}</th>
                    <th>{ru.adminPanel.owner}</th>
                    <th>{ru.adminPanel.portfolioRole}</th>
                    <th>{ru.adminPanel.portfolioStatus}</th>
                    <th>{ru.adminPanel.members}</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolios.map((portfolio) => (
                    <tr key={portfolio.id}>
                      <td>
                        <Copy value={portfolio.id} />
                      </td>
                      <td>{portfolio.name}</td>
                      <td>{portfolio.owner.email ?? <Copy value={portfolio.owner.id} />}</td>
                      <td>{ru.roles[portfolio.role]}</td>
                      <td>{portfolioStatus(portfolio.status)}</td>
                      <td>{portfolio.members}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="admin-cards">
              {portfolios.map((portfolio) => (
                <article key={portfolio.id} className="admin-user-card">
                  <div className="admin-card-head">
                    <strong>{portfolio.name}</strong>
                    <span className="admin-badge">{portfolioStatus(portfolio.status)}</span>
                  </div>
                  <div className="admin-subline">
                    ID: <Copy value={portfolio.id} />
                  </div>
                  <p className="tg-hint">
                    {ru.adminPanel.owner}: {portfolio.owner.email ?? shortId(portfolio.owner.id)} ·{' '}
                    {ru.roles[portfolio.role]} · {ru.adminPanel.members}: {portfolio.members}
                  </p>
                </article>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="tg-card">
        <h3 className="settings-subtitle">{ru.adminPanel.actionsTitle}</h3>
        <div className="admin-actions-row">
          {user.status === 'ACTIVE' ? (
            <button
              className="danger"
              disabled={busy || self}
              aria-describedby={self ? 'admin-self-hint' : undefined}
              onClick={() => setAction('block')}
            >
              {ru.adminPanel.block}
            </button>
          ) : (
            <button className="secondary" disabled={busy} onClick={() => setAction('unblock')}>
              {ru.adminPanel.unblock}
            </button>
          )}
          <button className="secondary" disabled={busy} onClick={() => setAction('revoke')}>
            {ru.adminPanel.revokeSessions}
          </button>
          <button
            className="secondary"
            disabled={busy || !user.email || user.status === 'BLOCKED'}
            onClick={() => setAction('reset')}
          >
            {ru.adminPanel.resetPassword}
          </button>
          {user.isAdmin ? (
            <button
              className="secondary"
              disabled={busy || self}
              aria-describedby={self ? 'admin-self-hint' : undefined}
              onClick={() => setAction('removeAdmin')}
            >
              {ru.adminPanel.removeAdmin}
            </button>
          ) : (
            <button
              className="secondary"
              disabled={busy || user.status === 'BLOCKED'}
              onClick={() => setAction('makeAdmin')}
            >
              {ru.adminPanel.makeAdmin}
            </button>
          )}
        </div>
        {self && (
          <p id="admin-self-hint" className="tg-hint" role="note">
            {ru.adminPanel.selfAdminHint}
          </p>
        )}
      </div>

      <div className="tg-card">
        <Journal
          key={journalVersion}
          userId={id}
          admin
          portfolios={portfolios}
          title={ru.adminPanel.journalTitle}
          hint={ru.adminPanel.adminActionsHint}
        />
      </div>

      {action && action !== 'reset' && action !== 'block' && (
        <Confirm
          title={
            action === 'unblock'
              ? ru.adminPanel.confirmUnblock
              : action === 'revoke'
                ? ru.adminPanel.confirmRevokeSessions
                : action === 'unlink'
                  ? ru.adminPanel.confirmUnlinkTelegram
                  : action === 'makeAdmin'
                    ? ru.adminPanel.confirmMakeAdmin
                    : action === 'removeAdmin'
                      ? ru.adminPanel.confirmRemoveAdmin
                      : ru.adminPanel.testTelegram
          }
          hint={
            action === 'unblock'
              ? ru.adminPanel.confirmUnblockHint
              : action === 'revoke'
                ? ru.adminPanel.confirmRevokeSessionsHint
                : action === 'unlink'
                  ? ru.adminPanel.confirmUnlinkTelegramHint
                  : action === 'makeAdmin'
                    ? ru.adminPanel.confirmMakeAdminHint
                    : action === 'removeAdmin'
                      ? ru.adminPanel.confirmRemoveAdminHint
                      : undefined
          }
          busy={busy}
          danger={action === 'unlink' || action === 'removeAdmin'}
          credentials={auth}
          onCancel={() => setAction(undefined)}
          onConfirm={(values) => void run(action, values)}
        />
      )}
      {action === 'block' && (
        <Confirm
          title={ru.adminPanel.confirmBlock}
          hint={ru.adminPanel.confirmBlockHint}
          confirmLabel={ru.adminPanel.block}
          busy={busy}
          danger
          credentials={auth}
          onCancel={() => setAction(undefined)}
          onConfirm={(values) => void run('block', values)}
        >
          <label>
            {ru.adminPanel.blockReason}
            <textarea
              required
              minLength={1}
              maxLength={500}
              rows={3}
              value={reason}
              placeholder={ru.adminPanel.blockReasonPlaceholder}
              onChange={(event) => setReason(event.currentTarget.value)}
            />
          </label>
          <small>{ru.adminPanel.blockReasonHint}</small>
        </Confirm>
      )}
      {action === 'reset' && (
        <Confirm
          title={ru.adminPanel.confirmResetPassword}
          hint={ru.adminPanel.confirmResetPasswordHint}
          confirmLabel={ru.adminPanel.resetPassword}
          busy={busy}
          credentials={auth}
          onCancel={() => setAction(undefined)}
          onConfirm={(values) => void run('reset', values)}
        />
      )}
      {resetCode && (
        <Dialog close={() => setResetCode(undefined)}>
          <div className="admin-confirm">
            <h1>{ru.adminPanel.resetCodeTitle}</h1>
            <p className="tg-hint">{ru.adminPanel.resetCodeHint}</p>
            <code className="secret">{resetCode.token}</code>
            <p className="tg-hint">
              {ru.adminPanel.resetCodeActive}: {dateTime(resetCode.expiresAt)}
            </p>
            <Copy value={resetCode.token} label={ru.adminPanel.copy} />
            <button onClick={() => setResetCode(undefined)}>{ru.close}</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
