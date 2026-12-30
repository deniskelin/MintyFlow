import { expect, test } from 'vitest';
import { preferencesSchema } from '@mintyflow/contracts';
import { defaultOrder, desktopShortcutConfig, shortcutOrder } from './navigation';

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
  expect(shortcutOrder(['accounts', 'analytics', 'overview'])).toEqual([
    'accounts',
    'analytics',
    'create',
    'overview',
    'operations',
    'forecast',
  ]);
});
