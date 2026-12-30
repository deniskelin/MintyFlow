import { expect, test } from 'vitest';
import {
  activeAuditFilterCount,
  allTimeRange,
  auditDeviceLabel,
  auditFiltersFromQuery,
  auditPageLimit,
  auditQuery,
  clampedAuditPage,
  clearAuditSelection,
  defaultAuditFilters,
  hasAuditFilters,
  normalizeAuditFilters,
  periodFromPicker,
  splitAuditDevices,
  type AuditFilterState,
} from './audit-journal';
import { parsePeriodText } from './period';

test('default journal filters request the first page without date bounds', () => {
  const params = auditQuery(defaultAuditFilters, 1);
  expect(params.get('page')).toBe('1');
  expect(params.get('limit')).toBe(String(auditPageLimit));
  expect(params.has('category')).toBe(false);
  expect(params.has('portfolio')).toBe(false);
  expect(params.has('device')).toBe(false);
  expect(params.has('result')).toBe(false);
  expect(params.has('q')).toBe(false);
  expect(params.has('from')).toBe(false);
  expect(params.has('to')).toBe(false);
});

test('journal filters serialize multi-select values, match modes, search and explicit period', () => {
  const filters: AuditFilterState = {
    q: '  операция  ',
    categories: ['operations', 'security'],
    categoryMatch: 'all',
    portfolios: ['00000000-0000-0000-0000-000000000001'],
    portfolioMatch: 'any',
    devices: ['00000000-0000-0000-0000-000000000002', 'forgotten'],
    deviceMatch: 'all',
    results: ['FAILED', 'DENIED'],
    resultMatch: 'any',
    actors: ['self', '00000000-0000-0000-0000-000000000003'],
    targetTypes: ['device', 'operation'],
    period: { mode: 'dates', from: '2026-12-01', to: '2026-12-21' },
  };
  const params = auditQuery(filters, 3);
  expect(params.get('actor')).toBe(filters.actors.join(','));
  expect(params.get('targetType')).toBe(filters.targetTypes.join(','));
  expect(params.get('page')).toBe('3');
  expect(params.get('q')).toBe('операция');
  expect(params.get('category')).toBe('operations,security');
  expect(params.has('categoryMatch')).toBe(false);
  expect(params.get('portfolio')).toBe(filters.portfolios[0]);
  expect(params.has('portfolioMatch')).toBe(false);
  expect(params.get('device')).toBe(filters.devices.join(','));
  expect(params.has('deviceMatch')).toBe(false);
  expect(params.get('result')).toBe('FAILED,DENIED');
  expect(params.has('resultMatch')).toBe(false);
  expect(params.get('from')).toBe('2026-12-01');
  expect(params.get('to')).toBe('2026-12-21');
  expect(auditQuery({ ...filters, devices: ['none'] }, 1).get('device')).toBe('none');
  expect(auditQuery({ ...filters, devices: ['forgotten'] }, 1).get('device')).toBe('forgotten');

  const multiPortfolio = {
    ...filters,
    portfolios: ['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'],
    portfolioMatch: 'all' as const,
  };
  expect(auditQuery(multiPortfolio, 1).get('portfolioMatch')).toBe('all');
  expect(
    auditQuery({ ...multiPortfolio, portfolios: [multiPortfolio.portfolios[0]!] }, 1).has('portfolioMatch'),
  ).toBe(false);
});

test('journal filter normalization keeps match mode only for portfolios and trims search', () => {
  const normalized = normalizeAuditFilters({
    ...defaultAuditFilters,
    q: '  операция  ',
    categories: ['operations', 'security'],
    categoryMatch: 'all',
    portfolios: ['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'],
    portfolioMatch: 'all',
    devices: ['none', 'forgotten'],
    deviceMatch: 'all',
    results: ['FAILED'],
    resultMatch: 'all',
    actors: ['self'],
    targetTypes: ['device'],
  });
  expect(normalized.q).toBe('операция');
  expect(normalized.categoryMatch).toBe('any');
  expect(normalized.deviceMatch).toBe('any');
  expect(normalized.resultMatch).toBe('any');
  expect(normalized.portfolioMatch).toBe('all');
  expect(
    clearAuditSelection({
      ...defaultAuditFilters,
      categoryMatch: 'all',
      deviceMatch: 'all',
      resultMatch: 'all',
    }),
  ).toMatchObject({ categoryMatch: 'any', deviceMatch: 'any', resultMatch: 'any' });
});

test('journal active filter count and clearing keep search and period', () => {
  const filters: AuditFilterState = {
    ...defaultAuditFilters,
    q: 'ip',
    categories: ['operations'],
    portfolios: ['00000000-0000-0000-0000-000000000001'],
    devices: ['none'],
    actors: ['system'],
    targetTypes: ['device'],
    period: { mode: 'dates', from: '2026-12-01', to: '2026-12-21' },
  };
  expect(activeAuditFilterCount(filters)).toBe(5);
  expect(hasAuditFilters(filters)).toBe(true);
  const cleared = clearAuditSelection(filters);
  expect(activeAuditFilterCount(cleared)).toBe(0);
  expect(cleared.q).toBe('ip');
  expect(cleared.period).toEqual(filters.period);
  expect(hasAuditFilters(defaultAuditFilters)).toBe(false);
});

test('period text accepts pasted single dates and ranges in common formats', () => {
  expect(parsePeriodText('01.12.2026')).toEqual({
    mode: 'dates',
    from: '2026-12-01',
    to: '2026-12-01',
  });
  expect(parsePeriodText('2026-12-01 — 2026-12-21')).toEqual({
    mode: 'dates',
    from: '2026-12-01',
    to: '2026-12-21',
  });
  expect(parsePeriodText('21.12.26 по 01.12.26')).toEqual({
    mode: 'dates',
    from: '2026-12-01',
    to: '2026-12-21',
  });
  expect(parsePeriodText('31.02.2026')).toBeNull();
  expect(parsePeriodText('завтра')).toBeNull();
  expect(parsePeriodText('01.12.2026 31.12.2026 01.01.2027')).toBeNull();
});

test('journal device label shows platform, browser, custom name, forgotten and empty device', () => {
  const labels = { forgotten: 'Забытое устройство', none: 'Без устройства', other: 'Другое' };
  const device = {
    id: '00000000-0000-0000-0000-000000000002',
    platform: 'PC' as const,
    browser: 'Chrome' as const,
    name: null,
    forgotten: false,
  };
  expect(auditDeviceLabel(device, labels)).toBe('PC · Chrome');
  expect(auditDeviceLabel({ ...device, name: 'Рабочий компьютер' }, labels)).toBe(
    'Рабочий компьютер · PC · Chrome',
  );
  expect(auditDeviceLabel({ ...device, name: 'Рабочий компьютер', forgotten: true }, labels)).toBe(
    'Забытое устройство · PC · Chrome',
  );
  expect(auditDeviceLabel({ ...device, platform: 'Other', browser: 'Other' }, labels)).toBe('Другое · Другое');
  expect(auditDeviceLabel(null, labels)).toBe('Без устройства');
});

test('journal device filter separates active and forgotten devices for the forgotten group', () => {
  const devices = [
    {
      id: '00000000-0000-0000-0000-000000000001',
      platform: 'PC' as const,
      browser: 'Chrome' as const,
      name: 'Ноутбук',
      forgotten: false,
    },
    {
      id: '00000000-0000-0000-0000-000000000002',
      platform: 'iPhone' as const,
      browser: 'Safari' as const,
      name: null,
      forgotten: true,
    },
    {
      id: '00000000-0000-0000-0000-000000000003',
      platform: 'Android' as const,
      browser: 'Firefox' as const,
      name: null,
      forgotten: false,
    },
  ];
  expect(splitAuditDevices(devices)).toEqual({
    active: [devices[0], devices[2]],
    forgotten: [devices[1]],
  });
  expect(splitAuditDevices([])).toEqual({ active: [], forgotten: [] });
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

test('audit filters restore actor, target type, portfolio match and period from URL query', () => {
  const filters = auditFiltersFromQuery({
    q: '  операция ',
    categories: ['operations'],
    portfolios: ['00000000-0000-0000-0000-000000000001'],
    portfolioMatch: 'all',
    devices: ['forgotten'],
    results: ['FAILED'],
    actors: ['self', 'system'],
    targetTypes: ['device'],
    from: '2026-12-01',
    to: '2026-12-21',
  });
  expect(filters).toMatchObject({
    q: 'операция',
    categories: ['operations'],
    portfolios: ['00000000-0000-0000-0000-000000000001'],
    portfolioMatch: 'all',
    devices: ['forgotten'],
    results: ['FAILED'],
    actors: ['self', 'system'],
    targetTypes: ['device'],
    period: { mode: 'dates', from: '2026-12-01', to: '2026-12-21' },
  });
  expect(
    auditFiltersFromQuery({
      q: '',
      categories: [],
      portfolios: [],
      portfolioMatch: 'any',
      devices: [],
      results: [],
      actors: [],
      targetTypes: [],
      from: '2026-12-01',
      to: null,
    }).period,
  ).toBeNull();
});

test('page clamp moves to the last available page', () => {
  expect(clampedAuditPage(4, 2)).toBe(2);
  expect(clampedAuditPage(2, 2)).toBe(2);
  expect(clampedAuditPage(1, 3)).toBe(1);
  expect(clampedAuditPage(0, 0)).toBe(1);
});
