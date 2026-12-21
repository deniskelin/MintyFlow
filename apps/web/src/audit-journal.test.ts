import { expect, test } from 'vitest';
import {
  allTimeRange,
  auditPageLimit,
  auditQuery,
  clampedAuditPage,
  defaultAuditFilters,
  periodFromPicker,
  type AuditFilterState,
} from './audit-journal';

test('default journal filters request the first page without date bounds', () => {
  const params = auditQuery(defaultAuditFilters, 1);
  expect(params.get('page')).toBe('1');
  expect(params.get('limit')).toBe(String(auditPageLimit));
  expect(params.has('category')).toBe(false);
  expect(params.has('portfolio')).toBe(false);
  expect(params.has('from')).toBe(false);
  expect(params.has('to')).toBe(false);
});

test('journal filters serialize category, portfolio and explicit period', () => {
  const filters: AuditFilterState = {
    category: 'operations',
    portfolio: '00000000-0000-0000-0000-000000000001',
    period: { mode: 'dates', from: '2026-12-01', to: '2026-12-21' },
  };
  const params = auditQuery(filters, 3);
  expect(params.get('page')).toBe('3');
  expect(params.get('category')).toBe('operations');
  expect(params.get('portfolio')).toBe(filters.portfolio);
  expect(params.get('from')).toBe('2026-12-01');
  expect(params.get('to')).toBe('2026-12-21');
});

test('all-time range uses available journal bounds and falls back to the current date', () => {
  expect(allTimeRange({ from: '2026-01-03', to: '2026-12-21' }, '2026-12-21')).toEqual({
    mode: 'dates',
    from: '2026-01-03',
    to: '2026-12-21',
  });
  expect(allTimeRange(null, '2026-12-21')).toEqual({ mode: 'dates', from: '2026-12-21', to: '2026-12-21' });
});

test('applying the available all-time range clears the explicit period', () => {
  const available = { from: '2026-01-03', to: '2026-12-21' };
  expect(periodFromPicker({ mode: 'dates', ...available }, available)).toBeNull();
  expect(periodFromPicker({ mode: 'months', from: '2026-01-01', to: '2026-12-31' }, available)).not.toBeNull();
  expect(periodFromPicker({ mode: 'dates', from: '2026-12-01', to: '2026-12-21' }, available)).not.toBeNull();
  expect(periodFromPicker({ mode: 'dates', from: '2026-12-01', to: '2026-12-21' }, null)).not.toBeNull();
});

test('page clamp moves to the last available page', () => {
  expect(clampedAuditPage(4, 2)).toBe(2);
  expect(clampedAuditPage(2, 2)).toBe(2);
  expect(clampedAuditPage(1, 3)).toBe(1);
  expect(clampedAuditPage(0, 0)).toBe(1);
});
