import {
  getOfflineSyncMeta,
  OFFLINE_WRITE_TTL,
  offlineRuntimeForSync,
  offlineRuntimeSnapshot,
  offlineToday,
  persistOfflineOutbox,
  reloadOfflineRuntimeFromStorage,
  saveServerSnapshot,
  unlockOfflineForSync,
  type OfflineSnapshot,
  type OutboxCommand,
} from './offline';
import {
  applyCommandEdit,
  baseRevisionsFor,
  commandCanRebase,
  commandConflictMessage,
  commandServerState,
  commandStillPermitted,
  findPriorCommand,
  isCommandConflict,
  labelForAction,
  parseOfflineCommand,
} from './offline/engine';
import { offlineCommandPath, offlineCommandRequestFromPath } from './offline-projection';
import { formatAmount, groupOperations } from './offline/shared';
import type { OfflineCommandRequest } from './offline/types';
import { negativeOutcomeFromStatus } from './negative-confirmation';
import { ru } from './ru';

type QueueState = { commands: OutboxCommand[]; syncing: boolean; notice: string };
const listeners = new Set<() => void>();
let syncing = false;
let notice = '';
let channel: BroadcastChannel | null = null;

function ensureChannel() {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel('mintyflow-offline');
  channel.addEventListener('message', () => {
    const current = offlineRuntimeForSync();
    if (current) {
      void reloadOfflineRuntimeFromStorage().then(() => {
        emit(false);
      });
    } else emit(false);
  });
}

function emit(broadcast = false) {
  ensureChannel();
  const current = offlineRuntimeForSync();
  stateCache = { commands: current?.outbox ?? [], syncing, notice };
  for (const listener of listeners) listener();
  if (broadcast) channel?.postMessage({ type: 'changed' });
}

let stateCache: QueueState = { commands: [], syncing: false, notice: '' };
export function getOfflineQueueState(): QueueState {
  ensureChannel();
  return stateCache;
}
export function subscribeOfflineQueue(listener: () => void) {
  ensureChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function notifyOfflineQueue() {
  emit(false);
}
export function setOfflineQueueNotice(value: string) {
  notice = value;
  emit(true);
}

export function offlineQueueActive() {
  return !!offlineRuntimeForSync();
}

export async function enqueueOfflineCommand(path: string, data: object): Promise<unknown>;
export async function enqueueOfflineCommand(request: OfflineCommandRequest): Promise<unknown>;
export async function enqueueOfflineCommand(
  requestOrPath: OfflineCommandRequest | string,
  data?: object,
): Promise<unknown> {
  const runtime = offlineRuntimeForSync();
  if (!runtime?.active) throw new Error(ru.offlineReadOnly);
  const request =
    typeof requestOrPath === 'string' ? offlineCommandRequestFromPath(requestOrPath, data ?? {}) : requestOrPath;
  const snapshot = offlineRuntimeSnapshot();
  if (!snapshot || Date.now() - runtime.lastSyncAt > OFFLINE_WRITE_TTL) throw new Error(ru.offlineNeedConnection);
  if (!request) throw new Error(ru.offlineReadOnly);
  const parsed = parseOfflineCommand(
    { snapshot, base: runtime.baseSnapshot, outbox: runtime.outbox, newId: () => crypto.randomUUID() },
    request,
    offlineCommandPath(request),
  );
  const command: OutboxCommand = {
    id: crypto.randomUUID(),
    userId: runtime.userId,
    createdAt: Date.now(),
    action: parsed.action,
    portfolioId: parsed.portfolioId,
    endpoint: parsed.endpoint,
    body: parsed.body,
    summary: parsed.summary,
    targetIds: parsed.targetIds,
    ...(parsed.targetGroup !== undefined ? { targetGroup: parsed.targetGroup } : {}),
    dependsOn: parsed.dependsOn,
    status: 'pending',
    attempts: 0,
  };
  await persistOfflineOutbox([...runtime.outbox, command]);
  emit(true);
  if (navigator.onLine) void syncOfflineOutbox();
  return parsed.result;
}
function refreshBaseRevisions(command: OutboxCommand, base: OfflineSnapshot) {
  const body = { ...command.body };
  delete body.baseRevisions;
  const prior = findPriorCommand(
    (offlineRuntimeForSync()?.outbox ?? []).filter((item) => item.id !== command.id),
    command.targetIds,
    command.targetGroup,
  );
  if (!prior) {
    const revisions = baseRevisionsFor(base, command.targetIds, command.targetGroup);
    if (Object.keys(revisions).length) body.baseRevisions = revisions;
  }
  return body;
}

export async function retryOfflineCommand(id: string) {
  const runtime = offlineRuntimeForSync();
  if (!runtime) return;
  const outbox = runtime.outbox.map((command): OutboxCommand => {
    if (command.id !== id || !commandCanRebase(command)) return command;
    const body = refreshBaseRevisions(command, runtime.baseSnapshot);
    return {
      ...command,
      body,
      summary: labelForAction(command.action, body),
      status: 'pending',
      error: undefined,
      conflict: undefined,
    };
  });
  await persistOfflineOutbox(outbox);
  emit(true);
  if (navigator.onLine) void syncOfflineOutbox();
}

export async function deleteOfflineCommand(id: string) {
  const runtime = offlineRuntimeForSync();
  if (!runtime) return;
  const outbox = runtime.outbox
    .filter((command) => command.id !== id)
    .map((command): OutboxCommand =>
      command.dependsOn.includes(id)
        ? {
            ...command,
            status: 'error',
            error: ru.offlineQueueDependencyDeleted,
            dependsOn: command.dependsOn.filter((dep) => dep !== id),
          }
        : command,
    );
  await persistOfflineOutbox(outbox);
  emit(true);
}

export async function editOfflineCommand(
  id: string,
  patch: {
    amount?: string | undefined;
    name?: string | undefined;
    comment?: string | undefined;
    date?: string | undefined;
  },
) {
  const runtime = offlineRuntimeForSync();
  if (!runtime) return;
  const target = runtime.outbox.find((command) => command.id === id);
  if (!target || !commandCanRebase(target)) return;
  const body = applyCommandEdit(target.action, target.body, patch);
  const summary = labelForAction(target.action, body);
  const outbox = runtime.outbox.map((command): OutboxCommand =>
    command.id === id
      ? { ...command, body, summary, status: 'pending', error: undefined, conflict: undefined }
      : command,
  );
  await persistOfflineOutbox(outbox);
  emit(true);
  if (navigator.onLine) void syncOfflineOutbox();
}

export async function unlockOfflineQueue(pin: string) {
  const result = await unlockOfflineForSync(pin);
  if (!result.ok) return result;
  emit(true);
  return result;
}

export function describeServerState(command: OutboxCommand, snapshot: OfflineSnapshot) {
  const parts: string[] = [];
  const describe = (operationId: string) => {
    for (const portfolio of snapshot.portfolios) {
      const operation = portfolio.operations.find((item) => item.id === operationId);
      if (!operation) continue;
      return [
        operation.name ||
          (operation.kind === 'INCOME' ? 'Доход' : operation.kind === 'EXPENSE' ? 'Расход' : operation.kind),
        formatAmount(operation.amount),
        operation.due,
        operation.cancelled ? 'отменена' : operation.closed ? 'выполнена' : 'в плане',
        'рев. ' + (operation.revision ?? 0),
      ].join(' · ');
    }
    return '';
  };
  if (command.targetGroup) {
    const described = commandServerState(command, snapshot, describe);
    if (described !== undefined) return described;
    const rows = groupOperations(snapshot, command.targetGroup);
    if (rows.length)
      return rows
        .map((item) => describe(item.operation.id))
        .filter(Boolean)
        .join('; ');
  }
  for (const id of command.targetIds) {
    const text = describe(id);
    if (text) parts.push(text);
  }
  return parts.length ? parts.join('; ') : ru.offlineSyncNoServerState;
}

function errorMessage(status: number, body: unknown) {
  if (status === 400) return ru.badData;
  if (status === 401) return ru.offlineNeedConnection;
  if (status === 403 || status === 404) return ru.denied;
  if (status === 422) {
    const negative = negativeOutcomeFromStatus(status, body);
    if (negative) return negative.message;
  }
  if (status === 429) return ru.tooMany;
  return ru.connectionError;
}

async function runSync(): Promise<boolean> {
  const runtime = offlineRuntimeForSync();
  if (!runtime || !navigator.onLine) return false;
  const meta = await getOfflineSyncMeta();
  if (!meta || meta.userId !== runtime.userId) return false;
  syncing = true;
  emit(true);
  try {
    let snapshot = runtime.baseSnapshot;
    let etag = runtime.state.etag;
    const fresh = await fetch('/api/portfolios/offline?today=' + encodeURIComponent(offlineToday()), {
      headers: etag ? { 'If-None-Match': etag } : {},
      signal: AbortSignal.timeout(15000),
    });
    if (fresh.status === 200) {
      snapshot = (await fresh.json()) as OfflineSnapshot;
      if (snapshot.userId !== runtime.userId) return false;
      etag = fresh.headers.get('etag') ?? undefined;
    } else if (fresh.status !== 304) return false;
    if (!(await saveServerSnapshot(snapshot, etag)) || offlineRuntimeForSync() !== runtime) return false;
    snapshot = runtime.baseSnapshot;

    function permitted(commands: OutboxCommand[], source: OfflineSnapshot) {
      const available = new Set(
        source.portfolios.filter((p) => !p.archived && p.role !== 'VIEWER').map((p) => p.id),
      );
      const keep = commands.filter(
        (c) =>
          available.has(c.portfolioId) && c.userId === source.userId && commandStillPermitted(c, source, available),
      );
      if (keep.length !== commands.length) setOfflineQueueNotice(ru.offlineQueueNoticeDropped);
      return keep;
    }
    let outbox = permitted(runtime.outbox, snapshot);
    const remaining = new Map<string, OutboxCommand>(
      outbox.map((command) => {
        if (
          command.status === 'blocked' &&
          command.dependsOn.every((id) => !outbox.some((other) => other.id === id))
        ) {
          return [command.id, { ...command, status: 'pending', error: undefined }];
        }
        return [command.id, command];
      }),
    );
    const failed = new Set<string>();
    // При одинаковом времени сохраняем порядок зависимых платежей в очереди.
    const sorted = [...outbox].sort((a, b) => a.createdAt - b.createdAt);
    let stop = false;
    let applied = false;
    for (const item of sorted) {
      if (stop) break;
      let command: OutboxCommand | undefined = remaining.get(item.id);
      if (!command) continue;
      if (command.status === 'conflict' || command.status === 'error' || command.status === 'blocked') {
        failed.add(command.id);
        continue;
      }
      if (command.dependsOn.some((id) => failed.has(id))) {
        remaining.set(command.id, { ...command, status: 'blocked', error: ru.offlineQueueDependency });
        failed.add(command.id);
        continue;
      }
      const sending: OutboxCommand = {
        ...command,
        status: 'sending',
        attempts: command.attempts + 1,
        error: undefined,
      };
      command = sending;
      remaining.set(command.id, command);
      emit(false);
      let response: Response;
      try {
        response = await fetch('/api/portfolios' + command.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': command.id },
          body: JSON.stringify(command.body),
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        remaining.set(command.id, { ...command, status: 'pending', error: ru.connectionError });
        stop = true;
        continue;
      }
      if (response.ok) {
        applied = true;
        remaining.delete(command.id);
        continue;
      }
      let responseBody: unknown;
      try {
        responseBody = await response.json();
      } catch {
        responseBody = undefined;
      }
      if (isCommandConflict(command, response.status)) {
        remaining.set(command.id, {
          ...command,
          status: 'conflict',
          error: commandConflictMessage(command),
          conflict: responseBody,
        });
        failed.add(command.id);
      } else if (response.status === 401 || response.status === 429 || response.status >= 500) {
        remaining.set(command.id, {
          ...command,
          status: 'pending',
          error: errorMessage(response.status, responseBody),
        });
        stop = true;
      } else {
        remaining.set(command.id, {
          ...command,
          status: 'error',
          error: errorMessage(response.status, responseBody),
        });
        failed.add(command.id);
      }
    }
    outbox = [...remaining.values()];
    await persistOfflineOutbox(outbox);
    try {
      const final = await fetch('/api/portfolios/offline?today=' + encodeURIComponent(offlineToday()), {
        signal: AbortSignal.timeout(15000),
      });
      if (final.ok && final.status === 200) {
        const latest = (await final.json()) as OfflineSnapshot;
        if (latest.userId !== runtime.userId) return false;
        await saveServerSnapshot(latest, final.headers.get('etag') ?? undefined);
        const allowed = permitted(outbox, latest);
        if (allowed.length !== outbox.length) await persistOfflineOutbox(allowed);
      }
    } catch {
      /* Финальный снимок догоним при следующей синхронизации. */
    }
    // Обновление рабочего пространства само вызывает синхронизацию после GET.
    if (applied && typeof window !== 'undefined') window.dispatchEvent(new Event('mintyflow-sync'));
    emit(true);
    return true;
  } finally {
    syncing = false;
    emit(true);
  }
}

export async function syncOfflineOutbox() {
  if (syncing || !navigator.onLine || !offlineRuntimeForSync()?.outbox.length) return false;
  const lockManager = (navigator as Navigator & { locks?: LockManager }).locks;
  if (lockManager) {
    const result = await lockManager.request('mintyflow-offline-sync', { ifAvailable: true }, async (lock) =>
      lock ? runSync() : false,
    );
    return !!result;
  }
  return runSync();
}
