import { useEffect, useRef, useState } from 'react';
import {
  activeAuditFilterCount,
  allTimeRange,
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
import { ru } from '../ru';
import { today } from '../timezone';
import { toJournalEventViews } from './labels';
import type { JournalData, JournalPortfolio, JournalProps } from './types';

async function auditRequest<T>(path: string, schema: ResponseSchema<T>, params: URLSearchParams): Promise<T> {
  const response = await fetch(path + '?' + params.toString(), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(ru.connectionError);
  const payload: unknown = await response.json();
  return schema.parse(payload);
}

export function useJournal({ userId, admin, portfolios: providedPortfolios, reloadKey }: JournalProps) {
  const [filters, setFilters] = useState<AuditFilterState>(defaultAuditFilters);
  const [data, setData] = useState<JournalData>();
  const [portfolios, setPortfolios] = useState<JournalPortfolio[]>(
    (providedPortfolios ?? []).map((item) => ({ ...item, archived: false })),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const [draft, setDraft] = useState<AuditFilterState>(defaultAuditFilters);
  const [previewTotal, setPreviewTotal] = useState<number>();
  const [previewBusy, setPreviewBusy] = useState(false);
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
    if (admin === 'global') return auditRequest('/api/admin/audit', auditPageSchema, params);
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
    setFilters(normalized);
    void load(1, normalized);
  }

  function resetFilters() {
    window.clearTimeout(searchTimer.current);
    previewRef.current += 1;
    const next = { ...defaultAuditFilters };
    filtersRef.current = next;
    setFilters(next);
    setSearchText('');
    setDraft(next);
    setPreviewBusy(false);
    setPreviewTotal(undefined);
    setPanelOpen(false);
    void load(1, next);
  }

  function changeSearch(value: string) {
    setSearchText(value);
    const q = value.trim();
    const next = normalizeAuditFilters({ ...filtersRef.current, q });
    filtersRef.current = next;
    setFilters(next);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      void load(1, { ...filtersRef.current, q });
    }, 300);
  }

  function submitSearch() {
    window.clearTimeout(searchTimer.current);
    const q = searchText.trim();
    setSearchText(q);
    const next = normalizeAuditFilters({ ...filtersRef.current, q });
    filtersRef.current = next;
    setFilters(next);
    void load(1, next);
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

  const fullRange =
    (data as (JournalData & { fullRange?: AuditRange | null }) | undefined)?.fullRange ?? data?.availableRange;
  const allTime = allTimeRange(fullRange, today());
  const periodValue = filters.period ?? allTime;
  const devices = data?.devices ?? [];
  const views = toJournalEventViews(data?.events ?? [], {
    userId,
    portfolios,
    devices,
    global: admin === 'global',
  });
  const filterCount = activeAuditFilterCount(filters);
  const hasActive = hasAuditFilters(filters);

  return {
    filters,
    data,
    portfolios,
    error,
    busy,
    searchText,
    panelOpen,
    draft,
    previewTotal,
    previewBusy,
    filterButtonRef,
    allTime,
    periodValue,
    devices,
    views,
    filterCount,
    hasActive,
    load,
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
  };
}

export type JournalController = ReturnType<typeof useJournal>;
