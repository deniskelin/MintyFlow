import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Dialog } from './finance';
import { formValues, type ResponseSchema } from './api';
import {
  adminResetPasswordResponseSchema,
  adminTestTelegramResponseSchema,
  adminUserDetailResponseSchema,
  adminUsersPageSchema,
  auditOwnResponseSchema,
  auditPageSchema,
  type AdminPortfolioStatus,
  type AdminResetPasswordResponse,
  type AdminUserDetailResponse,
  type AdminUserRow,
  type AdminUsersPage,
  type AuditEvent,
  type AuditOwnResponse,
  type AuditPage,
  type BotState,
  type UserStatus,
} from './contracts';
import { PeriodPicker } from './date-picker';
import { AuditFilterPanel } from './audit-filters';
import {
  activeAuditFilterCount,
  allTimeRange,
  auditDeviceLabel,
  auditQuery,
  clampedAuditPage,
  clearAuditSelection,
  defaultAuditFilters,
  hasAuditFilters,
  periodFromPicker,
  type AuditFilterState,
} from './audit-journal';
import { today } from './timezone';
import { ru } from './ru';
import './admin.css';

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

async function auditRequest<T>(path: string, schema: ResponseSchema<T>, params: URLSearchParams): Promise<T> {
  const response = await fetch(path + '?' + params.toString(), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(ru.connectionError);
  const payload: unknown = await response.json();
  return schema.parse(payload);
}

function dateTime(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
}

function shortId(value: string) {
  return value.slice(0, 8);
}

function labelFrom(entries: [string, string][], value: string) {
  const entry = entries.find(([key]) => key === value);
  return entry ? entry[1] : value;
}

const actionEntries = Object.entries(ru.auditUi.actions);
const categoryEntries = Object.entries(ru.auditUi.categories);
const botStateEntries = Object.entries(ru.auditUi.botStates);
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

function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" strokeLinecap="round" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M4 6h16M7 12h10M10 18h4" strokeLinecap="round" />
    </svg>
  );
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

export function Journal({
  userId,
  admin,
  portfolios: providedPortfolios,
  title,
  hint,
  reloadKey,
}: {
  userId: string;
  admin?: boolean;
  portfolios?: { id: string; name: string }[];
  title?: string;
  hint?: string;
  reloadKey?: number | undefined;
}) {
  const [filters, setFilters] = useState<AuditFilterState>(defaultAuditFilters);
  const [data, setData] = useState<AuditOwnResponse | AuditPage>();
  const [portfolios, setPortfolios] = useState<{ id: string; name: string; archived: boolean }[]>(
    (providedPortfolios ?? []).map((item) => ({ ...item, archived: false })),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const [draft, setDraft] = useState<AuditFilterState>(defaultAuditFilters);
  const [previewTotal, setPreviewTotal] = useState<number>();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const requestRef = useRef(0);
  const previewRef = useRef(0);
  const searchTimer = useRef<number | undefined>(undefined);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const seenReloadKey = useRef(reloadKey);

  useEffect(() => {
    if (providedPortfolios) setPortfolios(providedPortfolios.map((item) => ({ ...item, archived: false })));
  }, [providedPortfolios]);

  useEffect(() => () => window.clearTimeout(searchTimer.current), []);

  async function fetchAudit(targetPage: number, targetFilters: AuditFilterState, limit?: number) {
    const params = auditQuery(targetFilters, targetPage, limit);
    if (admin) return auditRequest('/api/admin/users/' + userId + '/audit', auditPageSchema, params);
    return auditRequest('/api/audit', auditOwnResponseSchema, params);
  }

  async function load(targetPage = data?.page ?? 1, targetFilters = filters) {
    const request = ++requestRef.current;
    setBusy(true);
    setError('');
    try {
      let result = await fetchAudit(targetPage, targetFilters);
      if (request !== requestRef.current) return;
      const page = clampedAuditPage(targetPage, result.totalPages);
      if (page !== targetPage) {
        result = await fetchAudit(page, targetFilters);
        if (request !== requestRef.current) return;
      }
      setData(result);
      if (!admin) setPortfolios((result as AuditOwnResponse).portfolios);
    } catch (e) {
      if (request !== requestRef.current) return;
      setError(
        e instanceof TypeError
          ? ru.connectionError
          : e instanceof Error && e.message
            ? e.message
            : ru.connectionError,
      );
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  }

  useEffect(() => {
    void load(1, filters);
  }, [userId, admin]);

  useEffect(() => {
    if (seenReloadKey.current === reloadKey) return;
    seenReloadKey.current = reloadKey;
    void load(data?.page ?? 1, filters);
  }, [reloadKey]);

  const previewKey = panelOpen ? JSON.stringify({ ...draft, q: filters.q, period: filters.period }) : '';
  useEffect(() => {
    if (!panelOpen) return;
    const previewFilters = { ...draft, q: filters.q, period: filters.period };
    const ticket = ++previewRef.current;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await fetchAudit(1, previewFilters, 1);
          if (ticket !== previewRef.current) return;
          setPreviewTotal(result.total);
        } catch {
          if (ticket !== previewRef.current) return;
          setPreviewTotal(data?.total ?? 0);
        }
      })();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [panelOpen, previewKey]);

  function updateFilters(next: AuditFilterState) {
    window.clearTimeout(searchTimer.current);
    setFilters(next);
    void load(1, next);
  }

  function resetFilters() {
    window.clearTimeout(searchTimer.current);
    const next = { ...defaultAuditFilters };
    setFilters(next);
    setSearchText('');
    setDraft(next);
    setPanelOpen(false);
    setExpanded(new Set());
    void load(1, next);
  }

  function changeSearch(value: string) {
    setSearchText(value);
    const next = { ...filtersRef.current, q: value };
    setFilters(next);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      void load(1, { ...filtersRef.current, q: value.trim() });
    }, 300);
  }

  function openFilters() {
    setDraft(filters);
    setPreviewTotal(data?.total);
    setPanelOpen(true);
  }

  function closeFilters() {
    previewRef.current += 1;
    setPanelOpen(false);
  }

  function applyDraft() {
    const next = { ...draft, q: filters.q, period: filters.period };
    setPanelOpen(false);
    updateFilters(next);
  }

  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allTime = allTimeRange(data?.availableRange, today());
  const periodValue = filters.period ?? allTime;
  const devices = data?.devices ?? [];
  const deviceLabels = {
    forgotten: ru.auditUi.deviceForgotten,
    none: ru.adminPanel.noDevice,
    other: ru.auditUi.deviceOther,
  };

  const actorLabel = (event: AuditEvent) => {
    if (!event.actorId) return ru.adminPanel.actorSystem;
    if (event.actorId === userId) return ru.adminPanel.actorSelf;
    return ru.adminPanel.actorAdmin;
  };
  const actionLabel = (event: AuditEvent) => labelFrom(actionEntries, event.action);
  const categoryLabel = (category: string) => labelFrom(categoryEntries, category);
  const resultLabel = (result: string) => labelFrom(Object.entries(ru.auditUi.results), result);
  const portfolioName = (id: string) => portfolios.find((portfolio) => portfolio.id === id)?.name ?? shortId(id);
  const deviceNameFor = (value: string) => {
    if (value === 'none') return ru.adminPanel.noDevice;
    if (value === 'forgotten') return ru.adminPanel.allForgottenDevices;
    const device = devices.find((item) => item.id === value);
    return device ? auditDeviceLabel(device, deviceLabels) : shortId(value);
  };
  const filterCount = activeAuditFilterCount(filters);
  const hasActive = hasAuditFilters(filters);
  const chips: { key: string; text: string; remove: () => void }[] = [
    ...filters.categories.map((value) => ({
      key: 'category:' + value,
      text: ru.adminPanel.category + ': ' + categoryLabel(value),
      remove: () => updateFilters({ ...filters, categories: filters.categories.filter((item) => item !== value) }),
    })),
    ...filters.portfolios.map((value) => ({
      key: 'portfolio:' + value,
      text: ru.adminPanel.portfolioFilter + ': ' + portfolioName(value),
      remove: () => updateFilters({ ...filters, portfolios: filters.portfolios.filter((item) => item !== value) }),
    })),
    ...filters.devices.map((value) => ({
      key: 'device:' + value,
      text: ru.adminPanel.deviceFilter + ': ' + deviceNameFor(value),
      remove: () => updateFilters({ ...filters, devices: filters.devices.filter((item) => item !== value) }),
    })),
    ...filters.results.map((value) => ({
      key: 'result:' + value,
      text: ru.adminPanel.resultFilter + ': ' + resultLabel(value),
      remove: () => updateFilters({ ...filters, results: filters.results.filter((item) => item !== value) }),
    })),
  ];

  return (
    <div className="admin-journal" aria-busy={busy}>
      {title && <h2>{title}</h2>}
      {hint && <p className="tg-hint">{hint}</p>}
      <div className="journal-toolbar" role="search" aria-label={ru.adminPanel.filters}>
        <div className="journal-toolbar-row">
          <PeriodPicker
            editable
            value={periodValue}
            onApply={(next) => updateFilters({ ...filters, period: periodFromPicker(next, data?.availableRange) })}
            onReset={() => updateFilters({ ...filters, period: null })}
            canReset={filters.period !== null}
            ariaLabel={ru.period}
            placeholder={ru.presetAllTime}
            allowAllTime
            allTime={allTime}
            allTimeSelected={filters.period === null}
          />
          <label className="journal-search">
            <SearchIcon />
            <span className="visually-hidden">{ru.adminPanel.searchJournal}</span>
            <input
              type="search"
              value={searchText}
              placeholder={ru.adminPanel.searchJournalPlaceholder}
              maxLength={200}
              onChange={(event) => changeSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                window.clearTimeout(searchTimer.current);
                const next = { ...filtersRef.current, q: searchText.trim() };
                setFilters(next);
                void load(1, next);
              }}
            />
          </label>
          <button
            ref={filterButtonRef}
            type="button"
            className="secondary journal-filters-button"
            aria-expanded={panelOpen}
            aria-haspopup="dialog"
            onClick={() => (panelOpen ? closeFilters() : openFilters())}
          >
            <FilterIcon />
            <span>{ru.adminPanel.filtersButton}</span>
            {filterCount > 0 && <span className="journal-filter-count">{filterCount}</span>}
          </button>
          <button
            type="button"
            className="secondary journal-refresh"
            disabled={busy}
            aria-busy={busy}
            aria-label={busy ? ru.adminPanel.refreshing : ru.adminPanel.refresh}
            onClick={() => void load(data?.page ?? 1, filters)}
          >
            {busy && <span className="journal-spinner" aria-hidden="true" />}
            <span>{ru.adminPanel.refresh}</span>
          </button>
        </div>
        {hasActive && (
          <div className="journal-active-filters">
            {chips.map((chip) => (
              <span key={chip.key} className="journal-chip">
                {chip.text}
                <button
                  type="button"
                  aria-label={ru.adminPanel.removeFilter + ': ' + chip.text}
                  onClick={chip.remove}
                >
                  ×
                </button>
              </span>
            ))}
            <button type="button" className="plain journal-reset-all" onClick={resetFilters}>
              {ru.adminPanel.resetFilters}
            </button>
          </div>
        )}
      </div>
      <AuditFilterPanel
        open={panelOpen}
        anchorRef={filterButtonRef}
        filters={draft}
        onChange={setDraft}
        onApply={applyDraft}
        onReset={() => setDraft((current) => clearAuditSelection(current))}
        onClose={closeFilters}
        portfolios={portfolios}
        devices={devices}
        previewTotal={previewTotal}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {busy && !data && <p role="status">{ru.adminPanel.journalLoading}</p>}
      {busy && data && (
        <p className="visually-hidden" role="status">
          {ru.adminPanel.refreshing}
        </p>
      )}
      {data && (
        <>
          {!data.events.length ? (
            <div className="journal-empty">
              <p>{hasActive ? ru.adminPanel.journalEmptyFiltered : ru.adminPanel.journalEmpty}</p>
              {hasActive && (
                <button type="button" className="secondary" onClick={resetFilters}>
                  {ru.adminPanel.resetFilters}
                </button>
              )}
            </div>
          ) : (
            <div className="journal-table">
              <div className="journal-row journal-table-head" aria-hidden="true">
                <span />
                <span>{ru.adminPanel.dateHeading}</span>
                <span>{ru.adminPanel.actionHeading}</span>
                <span>{ru.adminPanel.category}</span>
                <span>{ru.adminPanel.deviceFilter}</span>
                <span>{ru.adminPanel.actor}</span>
                <span>{ru.adminPanel.resultHeading}</span>
              </div>
              <ol className="admin-events">
                {data.events.map((event) => {
                  const isExpanded = expanded.has(event.id);
                  const metaSummary = [
                    event.entityId ? ru.adminPanel.entity + ': ' + event.entityId : '',
                    event.portfolioIds.length > 0
                      ? ru.adminPanel.portfoliosIds + ': ' + event.portfolioIds.map(shortId).join(', ')
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <li key={event.id} className={'admin-event' + (isExpanded ? ' expanded' : '')}>
                      <button
                        type="button"
                        className="journal-row journal-event-main"
                        aria-expanded={isExpanded}
                        onClick={() => toggleExpanded(event.id)}
                      >
                        <span className="journal-chevron" aria-hidden="true">
                          {isExpanded ? '⌄' : '›'}
                        </span>
                        <time dateTime={event.createdAt}>{dateTime(event.createdAt)}</time>
                        <span className="journal-action-cell">
                          <strong>{actionLabel(event)}</strong>
                          {metaSummary && <small>{metaSummary}</small>}
                        </span>
                        <span className="journal-category-cell">{categoryLabel(event.category)}</span>
                        <span className="journal-device-cell">{auditDeviceLabel(event.device, deviceLabels)}</span>
                        <span className="journal-actor-cell">{actorLabel(event)}</span>
                        <span className="journal-result-cell">
                          <span className={'admin-badge admin-result-' + event.result.toLowerCase()}>
                            {ru.auditUi.results[event.result]}
                          </span>
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="journal-event-details">
                          <dl className="admin-dl">
                            <div>
                              <dt>{ru.adminPanel.actor}</dt>
                              <dd>{actorLabel(event)}</dd>
                            </div>
                            <div>
                              <dt>{ru.adminPanel.category}</dt>
                              <dd>{categoryLabel(event.category)}</dd>
                            </div>
                            <div>
                              <dt>{ru.adminPanel.deviceFilter}</dt>
                              <dd>{auditDeviceLabel(event.device, deviceLabels)}</dd>
                            </div>
                            {event.entityId && (
                              <div>
                                <dt>{ru.adminPanel.entity}</dt>
                                <dd>{event.entityId}</dd>
                              </div>
                            )}
                            {event.portfolioIds.length > 0 && (
                              <div>
                                <dt>{ru.adminPanel.portfoliosIds}</dt>
                                <dd>{event.portfolioIds.map(shortId).join(', ')}</dd>
                              </div>
                            )}
                            {event.ip && (
                              <div>
                                <dt>{ru.adminPanel.ip}</dt>
                                <dd>{event.ip}</dd>
                              </div>
                            )}
                            {event.userAgent && (
                              <div>
                                <dt>User-Agent</dt>
                                <dd className="admin-agent">{event.userAgent}</dd>
                              </div>
                            )}
                          </dl>
                          {event.metadata && Object.keys(event.metadata).length > 0 && (
                            <details className="admin-event-details">
                              <summary>{ru.adminPanel.details}</summary>
                              <dl>
                                {Object.entries(event.metadata).map(([key, value]) => (
                                  <div key={key}>
                                    <dt>{key}</dt>
                                    <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
                                  </div>
                                ))}
                              </dl>
                            </details>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          <div className="admin-pager">
            <button
              type="button"
              className="secondary"
              disabled={busy || data.page <= 1}
              onClick={() => void load(data.page - 1, filters)}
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
              onClick={() => void load(data.page + 1, filters)}
            >
              {ru.adminPanel.next}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function ActivityLog({ userId, reloadKey }: { userId: string; reloadKey?: number | undefined }) {
  return (
    <section className="admin-panel settings-journal">
      <Journal
        userId={userId}
        title={ru.adminPanel.journalTitle}
        hint={ru.adminPanel.personalJournalHint}
        reloadKey={reloadKey}
      />
    </section>
  );
}

export function AdminPanel({ currentUserId }: { currentUserId?: string | undefined }) {
  const [selected, setSelected] = useState<{ id: string; auth: AdminAuth }>();
  return selected ? (
    <AdminUser
      id={selected.id}
      auth={selected.auth}
      currentUserId={currentUserId}
      back={() => setSelected(undefined)}
    />
  ) : (
    <AdminUsers select={(id, auth) => setSelected({ id, auth })} />
  );
}

function AdminUsers({ select }: { select: (id: string, auth: AdminAuth) => void }) {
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
  const [message, setMessage] = useState('');
  const [registrationConfirm, setRegistrationConfirm] = useState<boolean>();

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
    select(userId, { requiresPassword: data.requiresPassword, totp: data.totp });
  }

  async function toggleRegistration(open: boolean, credentials: Record<string, string>) {
    setBusy(true);
    setError('');
    try {
      await adminRequest('/registration', null, { open, ...credentials });
      setRegistrationConfirm(undefined);
      setMessage(ru.adminPanel.saved);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : ru.connectionError);
    } finally {
      setBusy(false);
    }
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
      <div className="admin-header">
        <h1>{ru.adminPanel.title}</h1>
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
                        ? `${user.telegram.username ? '@' + user.telegram.username : user.telegram.telegramId} · ${ru.auditUi.botStates[user.telegram.botState]}`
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

type Action = 'block' | 'unblock' | 'revoke' | 'reset' | 'unlink' | 'test' | 'makeAdmin' | 'removeAdmin';

function AdminUser({
  id,
  auth,
  currentUserId,
  back,
}: {
  id: string;
  auth: AdminAuth;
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
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : (
          <p role="status">{ru.wait}</p>
        )}
        <button onClick={back}>{ru.adminPanel.back}</button>
      </section>
    );

  const { user, telegram, portfolios } = detail;
  const label =
    user.email ??
    (telegram?.username
      ? '@' + telegram.username
      : telegram
        ? 'Telegram ' + telegram.telegramId
        : ru.telegramAccount);
  const self = user.id === currentUserId;
  const portfolioStatus = (status: AdminPortfolioStatus) => ru.auditUi.portfolioStatuses[status];

  return (
    <section className="admin-panel">
      <div className="admin-header">
        <div>
          <button type="button" className="plain admin-back" onClick={back}>
            ← {ru.adminPanel.back}
          </button>
          <h1>{label}</h1>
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
          <h2>{ru.adminPanel.account}</h2>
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
          <h2>{ru.adminPanel.telegramTitle}</h2>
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
                  <dt>{ru.telegramEnabled}</dt>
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
        <h2>{ru.adminPanel.portfoliosTitle}</h2>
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
        <h2>{ru.adminPanel.actionsTitle}</h2>
        <div className="admin-actions-row">
          {user.status === 'ACTIVE' ? (
            <button className="danger" disabled={busy || self} onClick={() => setAction('block')}>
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
            <button className="secondary" disabled={busy || self} onClick={() => setAction('removeAdmin')}>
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
          <p className="tg-hint" role="note">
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
      <button onClick={back}>{ru.adminPanel.back}</button>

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
