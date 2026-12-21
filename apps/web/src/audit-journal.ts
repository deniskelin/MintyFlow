import type { AuditRange } from './contracts';
import type { PeriodRange } from './period';

export type AuditFilterState = {
  category: string;
  portfolio: string;
  period: PeriodRange | null;
};

export const defaultAuditFilters: AuditFilterState = { category: '', portfolio: '', period: null };
export const auditPageLimit = 50;

export function auditQuery(filters: AuditFilterState, page: number) {
  const params = new URLSearchParams({ page: String(page), limit: String(auditPageLimit) });
  if (filters.category) params.set('category', filters.category);
  if (filters.portfolio) params.set('portfolio', filters.portfolio);
  if (filters.period) {
    params.set('from', filters.period.from);
    params.set('to', filters.period.to);
  }
  return params;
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
