import { useEffect, useMemo, useRef, useState } from 'react';
import {
  activeAuditFilterCount,
  allTimeRange,
  auditFiltersFromQuery,
  auditPageLimit,
  auditQuery,
  clampedAuditPage,
  clearAuditSelection,
  defaultAuditFilters,
  hasAuditFilters,
  normalizeAuditFilters,
  type AuditFilterState,
} from '../audit-journal';
import { auditOwnResponseSchema, auditPageSchema, type AuditOwnResponse, type AuditRange } from '../contracts';
import type { ResponseSchema } from '../api';
import { useAppRouter } from '../routing/app-router';
import { ru } from '../ru';
import { today } from '../timezone';
import { journalRu } from './journal-ru';
import { toJournalEventViews } from './labels';
import type { JournalData, JournalPortfolio, JournalProps } from './types';

const journalParamNames = [
  'q',
  'category',
  'portfolio',
  'device',
  'result',
  'actor',
  'targetType',
  'portfolioMatch',
  'from',
  'to',
  'page',
  'event',
] as const;

function journalHref(
  basePath: string,
  hash: string,
  baseSearch: string,
  filters: AuditFilterState,
  page: number,
  eventId: string | null,
) {
  const params = new URLSearchParams(baseSearch.startsWith('?') ? baseSearch.slice(1) : baseSearch);
  for (const key of journalParamNames) params.delete(key);
  const normalized = normalizeAuditFilters(filters);
  if (normalized.q) params.set('q', normalized.q);
  for (const value of normalized.categories) params.append('category', value);
  for (const value of normalized.portfolios) params.append('portfolio', value);
  if (normalized.portfolios.length > 1 && normalized.portfolioMatch === 'all') params.set('portfolioMatch', 'all');
  for (const value of normalized.devices) params.append('device', value);
  for (const value of normalized.results) params.append('result', value);
  for (const value of normalized.actors) params.append('actor', value);
  for (const value of normalized.targetTypes) params.append('targetType', value);
  if (normalized.period) {
    params.set('from', normalized.period.from);
    params.set('to', normalized.period.to);
  }
  if (page > 1) params.set('page', String(page));
  if (eventId) params.set('event', eventId);
  const search = params.toString();
  return basePath + (search ? '?' + search : '') + hash;
}

async function auditRequest<T>(path: string, schema: ResponseSchema<T>, params: URLSearchParams): Promise<T> {
  const response = await fetch(path + '?' + params.toString(), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(ru.connectionError);
  const payload: unknown = await response.json();
  return schema.parse(payload);
}

export function useJournal({ userId, admin, portfolios: providedPortfolios, reloadKey }: JournalProps) {
  const router = useAppRouter();
  const filters = useMemo(
    () =>
      auditFiltersFromQuery({
        q: router.query.q,
        categories: router.query.categories,
        portfolios: router.query.portfolio,
        portfolioMatch: router.query.portfolioMatch,
        devices: router.query.devices,
        results: router.query.results,
        actors: router.query.actors,
        targetTypes: router.query.targetTypes,
        from: router.query.from,
        to: router.query.to,
      }),
    [router.query],
  );
  const page = router.query.page;
  const eventId = router.query.event;
  const [data, setData] = useState<JournalData>();
  const [portfolios, setPortfolios] = useState<JournalPortfolio[]>(
    (providedPortfolios ?? []).map((item) => ({ ...item, archived: false })),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [searchText, setSearchText] = useState(filters.q);
  const [panelOpen, setPanelOpen] = useState(false);
  const [draft, setDraft] = useState<AuditFilterState>(defaultAuditFilters);
  const [previewTotal, setPreviewTotal] = useState<number>();
  const [previewBusy, setPreviewBusy] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date>();
  const [hasNewEvents, setHasNewEvents] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [resultsFocusToken, setResultsFocusToken] = useState(0);
  const requestRef = useRef(0);
  const previewRef = useRef(0);
  const freshnessRef = useRef(0);
  const searchTimer = useRef<number | undefined>(undefined);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const latestSeenId = useRef<string | null | undefined>(undefined);
  const hasDataRef = useRef(false);

  useEffect(() => {
    if (providedPortfolios) setPortfolios(providedPortfolios.map((item) => ({ ...item, archived: false })));
  }, [providedPortfolios]);

  useEffect(() => {
    setSearchText((previous) => (previous.trim() === filters.q ? previous : filters.q));
  }, [filters.q]);

  useEffect(() => () => window.clearTimeout(searchTimer.current), []);

  async function fetchAudit(targetPage: number, targetFilters: AuditFilterState, limit?: number) {
    const params = auditQuery(targetFilters, targetPage, limit);
    if (admin === 'global') return auditRequest('/api/admin/audit', auditPageSchema, params);
    if (admin) return auditRequest('/api/admin/users/' + userId + '/audit', auditPageSchema, params);
    return auditRequest('/api/audit', auditOwnResponseSchema, params);
  }

  async function load(targetPage = page, targetFilters = filters) {
    const request = ++requestRef.current;
    setBusy(true);
    setError('');
    try {
      const result = await fetchAudit(targetPage, targetFilters);
      if (request !== requestRef.current) return;
      const clamped = clampedAuditPage(targetPage, result.totalPages);
      if (clamped !== targetPage) {
        router.replace(
          journalHref(router.path, router.hash, router.search, targetFilters, clamped, router.query.event),
        );
        return;
      }
      setData(result);
      hasDataRef.current = true;
      if (!admin) setPortfolios((result as AuditOwnResponse).portfolios);
      setLastUpdated(new Date());
      setHasNewEvents(false);
      if (result.page === 1) latestSeenId.current = result.events[0]?.id ?? null;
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

  const queryKey = auditQuery(filters, page).toString();
  useEffect(() => {
    void load(page, filters);
  }, [userId, admin, queryKey, reloadKey]);

  useEffect(() => {
    const check = async () => {
      if (!hasDataRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const ticket = ++freshnessRef.current;
      try {
        const latest = await fetchAudit(1, filtersRef.current, 1);
        if (ticket !== freshnessRef.current) return;
        const newestId = latest.events[0]?.id ?? null;
        if (latestSeenId.current === undefined) {
          latestSeenId.current = newestId;
          return;
        }
        if (newestId !== latestSeenId.current) setHasNewEvents(true);
      } catch {
        /* Ошибка проверки свежести не стирает таблицу и фильтры. */
      }
    };
    const timer = window.setInterval(() => void check(), 60000);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && hasNewEvents) void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      freshnessRef.current += 1;
    };
  }, [admin, userId, hasNewEvents]);

  const previewKey = panelOpen ? JSON.stringify({ ...draft, q: filters.q, period: filters.period }) : '';
  useEffect(() => {
    if (!panelOpen) return;
    const previewFilters = normalizeAuditFilters({ ...draft, q: filters.q, period: filters.period });
    const ticket = ++previewRef.current;
    setPreviewBusy(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await fetchAudit(1, previewFilters, 1);
          if (ticket !== previewRef.current) return;
          setPreviewTotal(result.total);
          setPreviewBusy(false);
        } catch {
          if (ticket !== previewRef.current) return;
          setPreviewTotal(data?.total ?? 0);
          setPreviewBusy(false);
        }
      })();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [panelOpen, previewKey]);

  function updateFilters(next: AuditFilterState) {
    window.clearTimeout(searchTimer.current);
    const normalized = normalizeAuditFilters(next);
    filtersRef.current = normalized;
    setPanelOpen(false);
    if (router.query.event) setResultsFocusToken((value) => value + 1);
    router.navigate(journalHref(router.path, router.hash, router.search, normalized, 1, null));
  }

  function resetFilters() {
    window.clearTimeout(searchTimer.current);
    previewRef.current += 1;
    const next = { ...defaultAuditFilters };
    filtersRef.current = next;
    setSearchText('');
    setDraft(next);
    setPreviewBusy(false);
    setPreviewTotal(undefined);
    setPanelOpen(false);
    if (router.query.event) setResultsFocusToken((value) => value + 1);
    router.navigate(journalHref(router.path, router.hash, router.search, next, 1, null));
  }

  function changeSearch(value: string) {
    setSearchText(value);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      const q = value.trim();
      const next = normalizeAuditFilters({ ...filtersRef.current, q });
      if (router.query.event) setResultsFocusToken((token) => token + 1);
      router.replace(journalHref(router.path, router.hash, router.search, next, 1, null));
    }, 300);
  }

  function submitSearch() {
    window.clearTimeout(searchTimer.current);
    const q = searchText.trim();
    setSearchText(q);
    const next = normalizeAuditFilters({ ...filtersRef.current, q });
    if (router.query.event) setResultsFocusToken((token) => token + 1);
    router.replace(journalHref(router.path, router.hash, router.search, next, 1, null));
  }

  function openFilters() {
    setDraft(normalizeAuditFilters(filters));
    setPreviewTotal(data?.total);
    setPreviewBusy(true);
    setPanelOpen(true);
  }

  function closeFilters() {
    previewRef.current += 1;
    setPreviewBusy(false);
    setPanelOpen(false);
  }

  function applyDraft() {
    previewRef.current += 1;
    const next = normalizeAuditFilters({ ...draft, q: filters.q, period: filters.period });
    setPreviewBusy(false);
    setPanelOpen(false);
    updateFilters(next);
  }

  function resetDraftSelection() {
    setDraft((current) => clearAuditSelection(current));
  }

  function toggleFilters() {
    if (panelOpen) closeFilters();
    else openFilters();
  }

  function goToPage(nextPage: number) {
    window.clearTimeout(searchTimer.current);
    if (router.query.event) setResultsFocusToken((value) => value + 1);
    router.navigate(journalHref(router.path, router.hash, router.search, filters, nextPage, null));
  }

  function openDetails(id: string) {
    router.navigate(journalHref(router.path, router.hash, router.search, filters, page, id));
  }

  function closeDetails() {
    router.replace(journalHref(router.path, router.hash, router.search, filters, page, null));
  }

  async function exportJournal(format: 'csv' | 'json') {
    setExporting(true);
    setExportError('');
    try {
      const params = auditQuery(filters, 1, 10000);
      params.delete('page');
      params.delete('limit');
      params.set('format', format);
      const path =
        admin === 'global'
          ? '/api/admin/audit/export'
          : admin
            ? '/api/admin/users/' + userId + '/audit/export'
            : '/api/audit/export';
      const response = await fetch(path + '?' + params.toString(), { signal: AbortSignal.timeout(60000) });
      if (!response.ok) {
        let message = '';
        try {
          const body: unknown = await response.json();
          if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
            message = body.message;
          }
        } catch {
          /* Сообщение сервера не получено. */
        }
        throw new Error(message || journalRu.exportError);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'mintyflow-audit.' + format;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(e instanceof Error && e.message ? e.message : journalRu.exportError);
    } finally {
      setExporting(false);
    }
  }

  const fullRange =
    (data as (JournalData & { fullRange?: AuditRange | null }) | undefined)?.fullRange ?? data?.availableRange;
  const allTime = allTimeRange(fullRange, today());
  const periodValue = filters.period ?? allTime;
  const devices = data?.devices ?? [];
  const actors = data?.actors ?? [];
  const targetTypes = data?.targetTypes ?? [];
  const retentionDays = data?.retentionDays ?? null;
  const views = useMemo(
    () =>
      toJournalEventViews(data?.events ?? [], {
        userId,
        portfolios,
        devices,
        global: admin === 'global',
      }),
    [data, userId, portfolios, devices, admin],
  );
  const selectedEvent = eventId ? views.find((event) => event.id === eventId) : undefined;
  const filterCount = activeAuditFilterCount(filters);
  const hasActive = hasAuditFilters(filters);

  return {
    filters,
    page,
    data,
    portfolios,
    actors,
    targetTypes,
    retentionDays,
    error,
    busy,
    searchText,
    panelOpen,
    draft,
    previewTotal,
    previewBusy,
    lastUpdated,
    hasNewEvents,
    exporting,
    exportError,
    resultsFocusToken,
    eventId,
    selectedEvent,
    eventUnavailable: !!eventId && !!data && !busy && !selectedEvent,
    filterButtonRef,
    allTime,
    periodValue,
    devices,
    views,
    filterCount,
    hasActive,
    load,
    refresh: () => load(page, filters),
    goToPage,
    openDetails,
    closeDetails,
    updateFilters,
    resetFilters,
    changeSearch,
    submitSearch,
    openFilters,
    closeFilters,
    toggleFilters,
    applyDraft,
    resetDraftSelection,
    setDraft,
    exportJournal,
  };
}

export type JournalController = ReturnType<typeof useJournal>;
export const journalQueryLimit = auditPageLimit;
