import { afterEach, expect, test, vi } from 'vitest';
import { systemMonitor } from './system-notifications';
import { signalSystem } from './system-notifications-source';

const userId = 'me';
function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
  const emit = vi.fn<Parameters<typeof systemMonitor>[1]>();
  const monitor = systemMonitor(userId, emit);
  return { ...monitor, emit };
}
afterEach(() => {
  vi.useRealTimers();
});

test('Краткий сбой не сохраняется, длительный завершается один раз, включая сон вкладки', () => {
  const m = fixture();
  m.connection(false);
  vi.advanceTimersByTime(899999);
  m.connection(true);
  expect(m.emit).not.toHaveBeenCalled();
  m.connection(false);
  vi.advanceTimersByTime(900000);
  m.connection(false);
  m.connection(false);
  m.connection(true);
  m.connection(true);
  const id = m.emit.mock.calls[0]?.[0].id;
  expect(id).toBeTruthy();
  expect(m.emit.mock.calls).toEqual([
    [{ type: 'connectionLost', elapsedMs: 900000, id }],
    [{ type: 'connectionRestored', id }],
  ]);

  m.connection(false);
  vi.advanceTimersByTime(1000000);
  m.connection(true);
  expect(m.emit).toHaveBeenCalledTimes(4);
  m.unsubscribe();
});

test('Очередь учитывает время создания, конфликт требует действия сразу, чужие команды исключены', () => {
  const m = fixture();
  const cmd = { userId, id: 'one', createdAt: Date.now(), status: 'pending' } as const;
  m.queue([cmd, { ...cmd, userId: 'other', id: 'other', status: 'conflict' }]);
  vi.advanceTimersByTime(899999);
  m.queue([cmd]);
  expect(m.emit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  m.queue([cmd]);
  m.queue([{ ...cmd, status: 'conflict' }]);
  m.queue([{ ...cmd, status: 'conflict' }]);
  m.queue([]);
  m.queue([{ ...cmd, createdAt: Date.now(), id: 'two', status: 'error' }]);
  expect(m.emit.mock.calls).toEqual([
    [{ type: 'syncPending', elapsedMs: 900000, id: 'one' }],
    [{ type: 'syncConflict', id: 'one' }],
    [{ type: 'syncRestored', id: 'one' }],
    [{ type: 'syncError', id: 'two' }],
  ]);
  m.unsubscribe();
});

test('Одна версия и один эпизод сбоя локальной копии, отписка при блокировке', () => {
  const m = fixture();
  for (let i = 0; i < 2; i++) {
    signalSystem({ type: 'update', version: '2.31.0' });
    signalSystem({ type: 'copy', userId: 'other', ok: false });
    signalSystem({ type: 'copy', userId, ok: false });
  }
  signalSystem({ type: 'copy', userId, ok: true });
  m.unsubscribe();
  signalSystem({ type: 'copy', userId, ok: false });
  expect(m.emit.mock.calls).toMatchObject([
    [{ type: 'updateAvailable', id: '2.31.0' }],
    [{ type: 'copyFailed' }],
    [{ type: 'copyRestored' }],
  ]);
});
