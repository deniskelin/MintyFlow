import type { AuditDevice, AuditRange } from './contracts';
import type { PeriodRange } from './period';

export type AuditFilterState = {
  category: string;
  portfolio: string;
  device: string;
  period: PeriodRange | null;
};

export const defaultAuditFilters: AuditFilterState = {
  category: '',
  portfolio: '',
  device: '',
  period: null,
};
export const auditPageLimit = 50;

export function auditQuery(filters: AuditFilterState, page: number) {
  const params = new URLSearchParams({ page: String(page), limit: String(auditPageLimit) });
  if (filters.category) params.set('category', filters.category);
  if (filters.portfolio) params.set('portfolio', filters.portfolio);
  if (filters.device) params.set('device', filters.device);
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
