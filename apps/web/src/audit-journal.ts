import type { AuditDevice, AuditRange } from './contracts';
import type { PeriodRange } from './period';

export type AuditMatchMode = 'any' | 'all';

export type AuditFilterState = {
  q: string;
  categories: string[];
  categoryMatch: AuditMatchMode;
  portfolios: string[];
  portfolioMatch: AuditMatchMode;
  devices: string[];
  deviceMatch: AuditMatchMode;
  results: string[];
  resultMatch: AuditMatchMode;
  actors: string[];
  targetTypes: string[];
  period: PeriodRange | null;
};

export const defaultAuditFilters: AuditFilterState = {
  q: '',
  categories: [],
  categoryMatch: 'any',
  portfolios: [],
  portfolioMatch: 'any',
  devices: [],
  deviceMatch: 'any',
  results: [],
  resultMatch: 'any',
  actors: [],
  targetTypes: [],
  period: null,
};
export const auditPageLimit = 50;

function addList(params: URLSearchParams, name: string, values: string[], match: AuditMatchMode) {
  if (!values.length) return;
  params.set(name, values.join(','));
  if (values.length > 1 && match === 'all') params.set(name + 'Match', 'all');
}

export function normalizeAuditFilters(filters: AuditFilterState): AuditFilterState {
  return {
    ...filters,
    q: filters.q.trim(),
    categoryMatch: 'any',
    deviceMatch: 'any',
    resultMatch: 'any',
  };
}

export function auditQuery(filters: AuditFilterState, page: number, limit = auditPageLimit) {
  const normalized = normalizeAuditFilters(filters);
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (normalized.q) params.set('q', normalized.q);
  addList(params, 'category', normalized.categories, 'any');
  addList(params, 'portfolio', normalized.portfolios, normalized.portfolioMatch);
  addList(params, 'device', normalized.devices, 'any');
  addList(params, 'result', normalized.results, 'any');
  addList(params, 'actor', normalized.actors, 'any');
  addList(params, 'targetType', normalized.targetTypes, 'any');
  if (normalized.period) {
    params.set('from', normalized.period.from);
    params.set('to', normalized.period.to);
  }
  return params;
}

export function activeAuditFilterCount(filters: AuditFilterState) {
  return (
    filters.categories.length +
    filters.portfolios.length +
    filters.devices.length +
    filters.results.length +
    filters.actors.length +
    filters.targetTypes.length
  );
}

export function hasAuditFilters(filters: AuditFilterState) {
  return activeAuditFilterCount(filters) > 0 || filters.period !== null || filters.q.trim().length > 0;
}

export function clearAuditSelection(filters: AuditFilterState): AuditFilterState {
  return normalizeAuditFilters({
    ...filters,
    categories: [],
    categoryMatch: 'any',
    portfolios: [],
    portfolioMatch: 'any',
    devices: [],
    deviceMatch: 'any',
    results: [],
    resultMatch: 'any',
    actors: [],
    targetTypes: [],
  });
}

export function auditFiltersFromQuery(query: {
  q: string;
  categories: readonly string[];
  portfolios: readonly string[];
  portfolioMatch: 'any' | 'all';
  devices: readonly string[];
  results: readonly string[];
  actors: readonly string[];
  targetTypes: readonly string[];
  from: string | null;
  to: string | null;
}): AuditFilterState {
  return normalizeAuditFilters({
    q: query.q,
    categories: [...query.categories],
    categoryMatch: 'any',
    portfolios: [...query.portfolios],
    portfolioMatch: query.portfolioMatch,
    devices: [...query.devices],
    deviceMatch: 'any',
    results: [...query.results],
    resultMatch: 'any',
    actors: [...query.actors],
    targetTypes: [...query.targetTypes],
    period: query.from && query.to ? { mode: 'dates', from: query.from, to: query.to } : null,
  });
}

export function allTimeRange(available: AuditRange | null | undefined, fallbackDate: string): PeriodRange {
  return { mode: 'dates', from: available?.from ?? fallbackDate, to: available?.to ?? fallbackDate };
}

export function periodFromPicker(next: PeriodRange, available: AuditRange | null | undefined): PeriodRange | null {
  if (available && next.mode === 'dates' && next.from === available.from && next.to === available.to) return null;
  return next;
}

export function clampedAuditPage(requested: number, totalPages: number) {
  return Math.max(1, Math.min(requested, Math.max(1, totalPages)));
}

export function auditDeviceLabel(
  device: Pick<AuditDevice, 'name' | 'platform' | 'browser' | 'forgotten'> | null | undefined,
  labels: { forgotten: string; none: string; other: string },
) {
  if (!device) return labels.none;
  const platform = device.platform === 'Other' ? labels.other : device.platform;
  const browser = device.browser === 'Other' ? labels.other : device.browser;
  const kind = platform + ' · ' + browser;
  if (device.forgotten) return labels.forgotten + ' · ' + kind;
  return device.name ? device.name + ' · ' + kind : kind;
}

export function splitAuditDevices(devices: AuditDevice[]) {
  return {
    active: devices.filter((device) => !device.forgotten),
    forgotten: devices.filter((device) => device.forgotten),
  };
}
