import { offlineRuntimeForSync } from './offline';
import { subscribeOfflineQueue } from './offline-queue';
import type { OutboxCommand } from './offline/types';
import { subscribeSystem } from './system-notifications-source';

type Command = Pick<OutboxCommand, 'id' | 'createdAt' | 'status' | 'userId'>;
type Report = { id: string } & (
  | { type: 'syncPending' | 'connectionLost'; elapsedMs: number }
  | {
      type:
        | 'connectionRestored'
        | 'syncConflict'
        | 'syncError'
        | 'syncRestored'
        | 'copyFailed'
        | 'copyRestored'
        | 'updateAvailable';
    }
);
const threshold = 15 * 60000;

export function systemMonitor(userId: string, emit: (event: Report) => void) {
  let outage: { id: string; start: number; reported: boolean } | undefined;
  let copy: string | undefined;
  let version: string | undefined;
  const reported = new Map<string, Report['type']>();
  function connection(online: boolean) {
    const now = Date.now();
    if (!online) outage ??= { id: crypto.randomUUID(), start: now, reported: false };
    if (!outage) return;
    const elapsedMs = Math.min(now - outage.start, 60 * 86400000);
    // Спящая вкладка может впервые проверить порог уже при восстановлении.
    if (!outage.reported && elapsedMs >= threshold) {
      emit({ type: 'connectionLost', id: outage.id, elapsedMs });
      outage.reported = true;
    }
    if (online) {
      if (outage.reported) emit({ type: 'connectionRestored', id: outage.id });
      outage = undefined;
    }
  }
  function queue(commands: readonly Command[]) {
    const current = new Set<string>();
    for (const command of commands) {
      if (command.userId !== userId) continue;
      const { id, status } = command;
      current.add(id);
      const elapsedMs = Math.min(Date.now() - command.createdAt, 60 * 86400000);
      const prior = reported.get(id);
      if (status === 'conflict' || status === 'error' || status === 'blocked') {
        const type = status === 'conflict' ? 'syncConflict' : 'syncError';
        if (prior !== type && prior !== 'syncConflict') {
          emit({ id, type });
          reported.set(id, type);
        }
      } else if (!prior && elapsedMs >= threshold) {
        emit({ id, type: 'syncPending', elapsedMs });
        reported.set(id, 'syncPending');
      }
    }
    for (const id of reported.keys())
      if (!current.has(id)) {
        emit({ type: 'syncRestored', id });
        reported.delete(id);
      }
  }
  const unsubscribe = subscribeSystem((signal) => {
    if (signal.type === 'update') {
      if (version !== signal.version && /^\d+\.\d+\.\d+$/.test(signal.version)) {
        version = signal.version;
        emit({ type: 'updateAvailable', id: version });
      }
    } else if (signal.userId === userId) {
      if (!signal.ok && !copy) {
        copy = crypto.randomUUID();
        emit({ type: 'copyFailed', id: copy });
      } else if (signal.ok && copy) {
        emit({ type: 'copyRestored', id: copy });
        copy = undefined;
      }
    }
  });
  return { connection, queue, unsubscribe };
}

// Вызывать только в разблокированном сеансе. При выходе удалить буфер и подписки.
export function startSystemNotifications(userId: string) {
  const pending: Report[] = [];
  const abort = new AbortController();
  let busy = false;
  async function flush() {
    if (busy || !navigator.onLine) return;
    busy = true;
    try {
      while (pending.length && !abort.signal.aborted) {
        const response = await fetch('/api/system-notifications', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userId, ...pending[0] }),
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
        });
        if (response.status === 429 || response.status >= 500 || response.status === 401) break;
        pending.shift();
      }
    } catch {
      // Отправим с тем же ключом при следующей проверке связи.
    } finally {
      busy = false;
    }
  }
  const monitor = systemMonitor(userId, (event) => {
    pending.push(event);
    void flush();
  });
  function check() {
    monitor.connection(navigator.onLine);
    const runtime = offlineRuntimeForSync();
    if (runtime?.userId === userId) monitor.queue(runtime.outbox);
    void flush();
  }
  const unsubscribe = subscribeOfflineQueue(check);
  const timer = window.setInterval(check, 15000);
  window.addEventListener('online', check);
  window.addEventListener('offline', check);
  check();
  return () => {
    abort.abort();
    pending.length = 0;
    monitor.unsubscribe();
    unsubscribe();
    window.clearInterval(timer);
    window.removeEventListener('online', check);
    window.removeEventListener('offline', check);
  };
}
