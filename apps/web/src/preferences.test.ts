import { expect, test } from 'vitest';
import { preferencesSchema, type PreferencesInput, type PreferencesResponse } from '@mintyflow/contracts';
import { accountPreferences, asAccountSettings } from './preferences';

function storage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) };
}

function account() {
  let current: PreferencesResponse = { userId: 'alice', revision: 0, preferences: null };
  return (body?: PreferencesInput) => {
    if (body) {
      expect(body.revision).toBe(current.revision);
      current = { ...body, revision: body.revision + 1 };
    }
    return Promise.resolve(current);
  };
}

test('migrates only the first legacy dashboard and shares choices across device layouts', async () => {
  const api = account();
  const desktop = {
    order: [
      'gap',
      'free',
      'end',
      'next',
      'chart',
      'room',
      'net',
      'savings',
      'debt',
      'limit',
      'attention',
    ] as NonNullable<PreferencesInput['preferences']['desktop']>['order'],
    wide: [],
  };
  const mobile = { order: [...desktop.order].reverse(), wide: [] };
  const first = accountPreferences('alice', storage(), {
    ...asAccountSettings(desktop, 'desktop', desktop),
    hidden: ['free'],
    start: 'analytics',
  });
  await first.sync(api);
  const second = accountPreferences('alice', storage(), { hidden: ['gap'], start: 'accounts' });
  await second.sync(api);
  expect(second.get()).toEqual(first.get());
  expect((await api()).revision).toBe(1);
  second.patch({
    ...asAccountSettings(mobile, 'mobile', desktop),
    favorites: ['loans'],
    visibility: { loans: 'show' },
    dismissedHints: ['welcome'],
  });
  await second.sync(api);
  await first.sync(api);
  expect(first.get()).toEqual({
    desktop,
    mobile,
    hidden: ['free'],
    start: 'analytics',
    favorites: ['loans'],
    visibility: { loans: 'show' },
    dismissedHints: ['welcome'],
  });
});

test('outbox is user-scoped, survives reload and merges explicit edits into fresh server state', async () => {
  const api = account(),
    disk = storage();
  const first = accountPreferences('alice', disk, {});
  first.patch({ theme: 'dark' });
  await expect(first.sync(() => Promise.reject(Error('offline')))).rejects.toThrow();
  const second = accountPreferences('alice', disk, {});
  expect(second.get().theme).toBe('dark');
  expect(accountPreferences('bob', disk, {}).get()).toEqual({});
  await expect(
    second.sync(() => Promise.resolve({ userId: 'bob', revision: 0, preferences: null })),
  ).rejects.toThrow();
  await api({ userId: 'alice', revision: 0, preferences: { hidden: ['debt'] } });
  await second.sync(api);
  expect((await api()).preferences).toEqual({ theme: 'dark', hidden: ['debt'] });
  expect(second.dirty()).toBe(false);
});
test('retains changes during an in-flight write', async () => {
  const api = account(),
    store = accountPreferences('alice', storage(), {});
  store.patch({ theme: 'dark' });
  await store.sync((body) => {
    if (body) store.patch({ theme: 'light' });
    return api(body);
  });
  expect(store.dirty()).toBe(true);
  await store.sync(api);
  expect((await api()).preferences).toEqual({ theme: 'light' });
});
test('device settings and invalid widget names cannot be synchronized', () => {
  for (const key of ['pin', 'trusted', 'workingPeriod', 'collapsed'])
    expect(preferencesSchema.safeParse({ [key]: true }).success).toBe(false);
  expect(preferencesSchema.safeParse({ hidden: ['unknown'] }).success).toBe(false);
});

test('unknown cached palettes keep the mode and explicit reset syncs to other devices', async () => {
  const cache = storage();
  cache.setItem('minty-preferences-2-alice', JSON.stringify({ theme: 'dark', paletteId: 'removed' }));
  const first = accountPreferences('alice', cache, {});
  expect(first.get()).toEqual({ theme: 'dark', paletteId: 'standard' });
  const api = account();
  first.patch({ paletteId: 'iris', theme: 'system' });
  await first.sync(api);
  const second = accountPreferences('alice', storage(), {});
  await second.sync(api);
  expect(second.get()).toEqual({ paletteId: 'iris', theme: 'system' });
  second.patch({ paletteId: 'standard' });
  await second.sync(api);
  await first.sync(api);
  expect(first.get().paletteId).toBe('standard');
});
