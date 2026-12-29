import { expect, test } from 'vitest';
import { preferencesSchema } from '@mintyflow/contracts';
import { defaultOrder, desktopShortcutConfig, shortcutOrder } from './navigation';

test('desktop shortcut config defaults to five regular menu items and keeps portfolios in overflow', () => {
  expect(desktopShortcutConfig({})).toEqual({ order: defaultOrder, visible: 5 });
  expect(defaultOrder.slice(0, 5)).toEqual(['overview', 'operations', 'create', 'forecast', 'analytics']);
});

test('legacy hidden sections move behind the desktop divider unless already pinned', () => {
  const config = desktopShortcutConfig({
    visibility: { operations: 'hide', forecast: 'hide' },
    favorites: ['forecast'],
  });
  expect(config.order).toEqual(['overview', 'create', 'forecast', 'analytics', 'operations', 'accounts']);
  expect(config.visible).toBe(4);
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

test('contract accepts desktop shortcuts and keeps mobile legacy settings valid', () => {
  const order = [...defaultOrder];
  expect(preferencesSchema.parse({ desktopShortcuts: order, desktopShortcutCount: 5 }).desktopShortcutCount).toBe(
    5,
  );
  expect(preferencesSchema.safeParse({ desktopShortcuts: order.slice(0, 5) }).success).toBe(false);
  expect(preferencesSchema.safeParse({ desktopShortcutCount: 7 }).success).toBe(false);
  expect(shortcutOrder(['accounts', 'analytics', 'overview'])).toEqual([
    'accounts',
    'analytics',
    'create',
    'overview',
    'operations',
    'forecast',
  ]);
});
