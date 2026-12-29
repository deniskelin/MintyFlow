import { test, expect, vi } from 'vitest';
import { saveSound, soundGroup } from './notification-sound';
import type { Card } from './notification-feed';

test('активные вкладки делят один сигнал для группы, порог и выключение действуют локально', async () => {
  const store = new Map<string, string>();
  const emit = vi.fn(async () => {});
  const cards = [
    { id: 'one', importance: 'normal', type: 'assigned' },
    { id: 'two', importance: 'critical', type: 'credit' },
  ] as Card[];
  const focus = vi.fn(() => true);
  let lock = Promise.resolve();
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, task: () => Promise<void>) => (lock = lock.then(task)) },
  });
  vi.stubGlobal('document', { hidden: false, hasFocus: focus });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k),
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  try {
    await soundGroup('me', cards, emit);
    saveSound('me', 'important');
    await soundGroup('me', cards.slice(0, 1), emit);
    focus.mockReturnValue(false);
    await soundGroup('me', cards, emit);
    expect(emit).not.toHaveBeenCalled();
    focus.mockReturnValue(true);
    await Promise.all([soundGroup('me', cards, emit), soundGroup('me', cards, emit)]);
    await soundGroup('other', cards, emit);
    expect(emit).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
