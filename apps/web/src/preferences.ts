import {
  storedPreferencesSchema,
  type Preferences,
  type PreferencesResponse,
  type PreferencesInput,
} from '@mintyflow/contracts';

type Screen = 'mobile' | 'desktop';
export type PreferenceStore = Pick<Storage, 'getItem' | 'setItem'>;

function load(storage: PreferenceStore, key: string): Preferences {
  try {
    return storedPreferencesSchema.parse(JSON.parse(storage.getItem(key) ?? '{}'));
  } catch {
    return {};
  }
}

// Старая раскладка нужна лишь при первом переносе. Поверх профиля применяем только явные правки.
export function accountPreferences(userId: string, storage: PreferenceStore, legacy: Preferences) {
  const key = 'minty-preferences-2-' + userId;
  const pendingKey = key + '-pending';
  let pending = load(storage, pendingKey);
  const base = load(storage, key);
  let current = { ...(Object.keys(base).length ? base : legacy), ...pending };
  const save = (name: string, value: Preferences) => {
    try {
      storage.setItem(name, JSON.stringify(value));
    } catch {
      /* Storage disabled. */
    }
  };
  function patch(change: Preferences) {
    pending = { ...pending, ...change };
    current = { ...current, ...change };
    save(pendingKey, pending);
  }
  async function sync(fetchAccount: (body?: PreferencesInput) => Promise<PreferencesResponse>) {
    const remote = await fetchAccount();
    if (remote.userId !== userId) throw new Error('Session changed');
    const sent = pending;
    const seed = remote.preferences ?? legacy;
    const merged = { ...seed, ...sent };
    if (Object.keys(sent).length || (!remote.preferences && Object.keys(seed).length)) {
      await fetchAccount({ userId, revision: remote.revision, preferences: merged });
    }
    // Изменения во время запроса сохраняем для следующей отправки.
    const before = JSON.stringify(pending);
    for (const k of Object.keys(sent) as (keyof Preferences)[]) {
      if (pending[k] === sent[k]) delete pending[k];
    }
    current = { ...merged, ...pending };
    save(key, merged);
    // Фоновое чтение в соседней вкладке не должно очищать очередь текущей вкладки.
    if (JSON.stringify(load(storage, pendingKey)) === before && before !== JSON.stringify(pending))
      save(pendingKey, pending);
  }
  return { get: () => current, patch, sync, dirty: () => Object.keys(pending).length > 0 };
}

export function asAccountSettings(
  settings: Preferences & Partial<NonNullable<Preferences[Screen]>>,
  screen: Screen,
  layout: NonNullable<Preferences[Screen]>,
): Preferences {
  const { order, wide, ...shared } = settings;
  return order || wide
    ? { ...shared, [screen]: { order: order ?? layout.order, wide: wide ?? layout.wide } }
    : shared;
}
