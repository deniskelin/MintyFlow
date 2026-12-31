import { expect, test } from 'vitest';
import { preferencesSchema } from '@mintyflow/contracts';
import {
  capabilityGroups,
  capabilityLabels,
  defaultDesktopBlocks,
  defaultOrder,
  desktopBlockOrder,
  desktopBlocks,
  desktopShortcutConfig,
  moreLinkCurrent,
  shortcutOrder,
} from './navigation';

test('desktop shortcut config defaults to five regular menu items and keeps portfolios in overflow', () => {
  expect(desktopShortcutConfig({})).toEqual({ order: defaultOrder, visible: 5 });
  expect(defaultOrder.slice(0, 5)).toEqual(['overview', 'operations', 'create', 'forecast', 'analytics']);
});

test('legacy hidden sections move behind the desktop divider', () => {
  const config = desktopShortcutConfig({
    visibility: { operations: 'hide', forecast: 'hide' },
  });
  expect(config.order).toEqual(['overview', 'create', 'analytics', 'operations', 'forecast', 'accounts']);
  expect(config.visible).toBe(3);
});

test('saved desktop order and visible count are applied', () => {
  const order = ['accounts', 'overview', 'operations', 'forecast', 'analytics', 'create'];
  expect(desktopShortcutConfig({ desktopShortcuts: order, desktopShortcutCount: 2 })).toEqual({
    order,
    visible: 2,
  });
  expect(desktopShortcutConfig({ desktopShortcuts: order, desktopShortcutCount: 6 }).visible).toBe(6);
  expect(
    desktopShortcutConfig({
      desktopShortcuts: ['accounts', 'accounts', 'forecast', 'analytics', 'create', 'overview'],
    }).order,
  ).toEqual(defaultOrder);
});

test('extra capabilities join the desktop and mobile menu order', () => {
  const desktop = [...defaultOrder, 'history'];
  expect(desktopShortcutConfig({ desktopShortcuts: desktop, desktopShortcutCount: 6 })).toEqual({
    order: desktop,
    visible: 6,
  });
  expect(shortcutOrder([...defaultOrder, 'loans', 'history'])).toEqual([...defaultOrder, 'loans', 'history']);
  expect(shortcutOrder([...defaultOrder, 'history', 'history'])).toEqual(defaultOrder);
  expect(desktopShortcutConfig({ desktopShortcuts: [...defaultOrder.slice(0, 5), 'history'] }).order).toEqual([
    ...defaultOrder.slice(0, 5),
    'history',
    'accounts',
  ]);
});

test('desktop extra blocks default to portfolios and keep canonical order', () => {
  expect(defaultDesktopBlocks).toEqual(['portfolio']);
  expect(desktopBlocks({})).toEqual(['portfolio']);
  expect(desktopBlocks({ desktopBlocks: [] })).toEqual([]);
  expect(desktopBlocks({ desktopBlocks: ['reports', 'planning', 'reports'] })).toEqual(['planning', 'reports']);
  expect(desktopBlockOrder).toEqual(['portfolio', 'quickActions', 'planning', 'reports']);
  expect(capabilityGroups.map(([group]) => group)).not.toContain('Основные разделы');
  expect(capabilityGroups[0]?.[0]).toBe('Счета и кредиты');
  expect(capabilityGroups.find(([group]) => group === 'Операции')?.[1][0]).toBe('create');
  expect(capabilityLabels.create).toBe('Новая операция');
});

test('portfolio block takes the current marker from the overflow link on desktop', () => {
  const desktop = {
    compact: false,
    shortcuts: ['overview', 'operations', 'create', 'forecast'] as const,
    desktopItems: ['overview', 'operations', 'create', 'forecast', 'analytics'] as const,
    portfolioBlock: true,
  };
  expect(moreLinkCurrent('accounts', desktop)).toBe(false);
  expect(moreLinkCurrent('accounts', { ...desktop, portfolioBlock: false })).toBe(true);
  expect(moreLinkCurrent('accounts', { ...desktop, desktopItems: [...desktop.desktopItems, 'accounts'] })).toBe(
    false,
  );
  expect(moreLinkCurrent('overview', desktop)).toBe(false);
  expect(moreLinkCurrent('capabilities', desktop)).toBe(true);
  expect(moreLinkCurrent('settings', desktop)).toBe(true);
  expect(moreLinkCurrent('admin', desktop)).toBe(false);
  expect(moreLinkCurrent('accounts', { ...desktop, compact: true })).toBe(true);
});

test('contract accepts desktop shortcuts and keeps mobile legacy settings valid', () => {
  const order = [...defaultOrder];
  expect(preferencesSchema.parse({ desktopShortcuts: order, desktopShortcutCount: 5 }).desktopShortcutCount).toBe(
    5,
  );
  expect(preferencesSchema.safeParse({ desktopShortcuts: order.slice(0, 5) }).success).toBe(false);
  expect(preferencesSchema.safeParse({ desktopShortcutCount: 7 }).success).toBe(true);
  expect(preferencesSchema.safeParse({ desktopShortcutCount: 65 }).success).toBe(false);
  expect(preferencesSchema.safeParse({ desktopShortcuts: [...defaultOrder, 'history'] }).success).toBe(true);
  expect(preferencesSchema.safeParse({ mobileShortcuts: [...defaultOrder, 'history'] }).success).toBe(true);
  expect(preferencesSchema.parse({ desktopBlocks: ['reports', 'portfolio'] }).desktopBlocks).toEqual([
    'reports',
    'portfolio',
  ]);
  expect(preferencesSchema.safeParse({ desktopBlocks: ['unknown'] }).success).toBe(false);
  expect(shortcutOrder(['accounts', 'analytics', 'overview'])).toEqual([
    'accounts',
    'analytics',
    'create',
    'overview',
    'operations',
    'forecast',
  ]);
});
