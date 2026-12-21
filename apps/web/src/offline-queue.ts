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
  type OfflinePortfolio,
  type OfflineRuntime,
  type OfflineSnapshot,
  type OutboxAction,
  type OutboxCommand,
} from './offline';
import { loanPlanRu } from './loan-plan-ru';
import { loanSettlement } from './offline-loan';
import { ru } from './ru';

const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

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

function formatAmount(kopecks: unknown) {
  try {
    const value = BigInt(String(kopecks));
    const sign = value < 0n ? '−' : '';
    const abs = value < 0n ? -value : value;
    const rub = abs / 100n;
    const fraction = (abs % 100n).toString().padStart(2, '0');
    return sign + rub.toLocaleString('ru-RU') + (fraction === '00' ? '' : ',' + fraction) + ' ₽';
  } catch {
    return typeof kopecks === 'string' || typeof kopecks === 'number' || typeof kopecks === 'bigint'
      ? String(kopecks)
      : '';
  }
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function labelForAction(action: OutboxAction, body: Record<string, unknown>, sourceName = '') {
  const amount = formatAmount(body.amount);
  const date = typeof body.date === 'string' ? body.date.split('-').reverse().join('.') : '';
  if (body.transfer === 'LOAN_PAYMENT' || body.loanRevision !== undefined)
    return [
      ru.transferTypes.LOAN_PAYMENT,
      amount,
      date,
      typeof body.loanRevision === 'number' ? loanPlanRu.version + body.loanRevision : '',
    ]
      .filter(Boolean)
      .join(' · ');
  if (action === 'create') {
    const kind = body.kind === 'INCOME' ? 'Доход' : 'Расход';
    const name = typeof body.name === 'string' && body.name.trim() ? '«' + body.name.trim() + '»' : '';
    return [kind, name, amount, date].filter(Boolean).join(' · ');
  }
  if (action === 'confirm') return ['Подтверждение операции', sourceName, amount, date].filter(Boolean).join(' · ');
  if (action === 'cancel') return ['Отмена плана операции', sourceName].filter(Boolean).join(' · ');
  if (action === 'refund') return ['Возврат', sourceName, amount, date].filter(Boolean).join(' · ');
  if (action === 'transfer-create') return ['Перевод', amount, date].filter(Boolean).join(' · ');
  return ['Подтверждение перевода', amount, date].filter(Boolean).join(' · ');
}

function isUuid(value: string) {
  return new RegExp('^' + UUID_PATTERN + '$', 'i').test(value);
}

function findOperation(snapshot: OfflineSnapshot, portfolioId: string, id: string) {
  const portfolio = snapshot.portfolios.find((item) => item.id === portfolioId);
  return portfolio?.operations.find((operation) => operation.id === id);
}

function findPortfolioByAccount(snapshot: OfflineSnapshot, accountId: string) {
  return snapshot.portfolios.find((portfolio) =>
    portfolio.types.some((type) => type.accounts.some((account) => account.id === accountId)),
  );
}

function accountExists(portfolio: OfflinePortfolio, accountId: string) {
  return portfolio.types.some((type) =>
    type.accounts.some((account) => account.id === accountId && !account.archivedOn),
  );
}

function validateDate(value: unknown, optional = false) {
  if (value === undefined || value === null || value === '') {
    if (optional) return;
    throw new Error(ru.offlineQueueInvalid);
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(ru.offlineQueueInvalid);
}

function validateAmount(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,17}$/.test(value)) throw new Error(ru.offlineQueueInvalid);
}

function groupOperations(snapshot: OfflineSnapshot, group: string) {
  return snapshot.portfolios.flatMap((portfolio) =>
    portfolio.operations
      .filter((operation) => operation.group === group)
      .map((operation) => ({ portfolioId: portfolio.id, operation })),
  );
}

function baseRevisionsFor(snapshot: OfflineSnapshot, targets: string[], group: string | undefined) {
  const revisions: Record<string, number> = {};
  if (group) {
    for (const item of groupOperations(snapshot, group)) {
      if (typeof item.operation.revision === 'number') revisions[item.operation.id] = item.operation.revision;
    }
    return revisions;
  }
  for (const id of targets) {
    for (const portfolio of snapshot.portfolios) {
      const operation = portfolio.operations.find((item) => item.id === id);
      if (operation && typeof operation.revision === 'number') revisions[id] = operation.revision;
    }
  }
  return revisions;
}

function findPriorCommand(outbox: OutboxCommand[], targets: string[], group: string | undefined) {
  const targetSet = new Set(targets);
  for (let i = outbox.length - 1; i >= 0; i--) {
    const command = outbox[i];
    if (!command) continue;
    if (group && command.targetGroup === group) return command;
    if (command.targetIds.some((id) => targetSet.has(id))) return command;
    const createdId =
      command.action === 'create' || command.action === 'refund' ? stringValue(command.body.id) : '';
    if (createdId && targetSet.has(createdId)) return command;
    if (command.action === 'transfer-create' && group && command.body.group === group) return command;
  }
  return undefined;
}

function allowedPortfolio(snapshot: OfflineSnapshot, portfolioId: string) {
  const portfolio = snapshot.portfolios.find((item) => item.id === portfolioId);
  if (!portfolio || portfolio.archived || portfolio.role === 'VIEWER') throw new Error(ru.offlineReadOnly);
  return portfolio;
}

type ParsedCommand = {
  action: OutboxAction;
  portfolioId: string;
  endpoint: string;
  body: Record<string, unknown>;
  targetIds: string[];
  targetGroup?: string | undefined;
  summary: string;
  baseRevisions?: Record<string, number> | undefined;
  dependsOn: string[];
  result: unknown;
};

function parseOfflineCommand(runtime: OfflineRuntime, path: string, data: object): ParsedCommand {
  const snapshot = offlineRuntimeSnapshot();
  if (!snapshot || Date.now() - runtime.lastSyncAt > OFFLINE_WRITE_TTL) throw new Error(ru.offlineNeedConnection);
  const body = { ...(data as Record<string, unknown>) };
  const portfolioMatch = new RegExp('^/(' + UUID_PATTERN + ')/operations$', 'i').exec(path);
  if (portfolioMatch) {
    const portfolioId = portfolioMatch[1];
    if (!portfolioId) throw new Error(ru.offlineQueueInvalid);
    const portfolio = allowedPortfolio(snapshot, portfolioId);
    const rawId = stringValue(body.id);
    const id = isUuid(rawId) ? rawId : crypto.randomUUID();
    body.id = id;
    validateDate(body.date);
    validateAmount(body.amount);
    if (body.kind !== 'INCOME' && body.kind !== 'EXPENSE') throw new Error(ru.offlineQueueInvalid);
    const accountId = typeof body.accountId === 'string' ? body.accountId : '';
    if (accountId && !accountExists(portfolio, accountId)) throw new Error(ru.offlineQueueInvalid);
    if (body.done === true && !accountId) throw new Error(ru.offlineQueueInvalid);
    if (
      typeof body.categoryId === 'string' &&
      body.categoryId &&
      !portfolio.categories.some((c) => c.id === body.categoryId && !c.archived)
    )
      throw new Error(ru.offlineQueueInvalid);
    return {
      action: 'create',
      portfolioId,
      endpoint: path,
      body,
      targetIds: [id],
      summary: labelForAction('create', body),
      dependsOn: [],
      result: { id },
    };
  }
  const operationMatch = new RegExp(
    '^/(' + UUID_PATTERN + ')/operations/(' + UUID_PATTERN + ')/(confirm|cancel|refund)$',
    'i',
  ).exec(path);
  if (operationMatch) {
    const portfolioId = operationMatch[1];
    const operationId = operationMatch[2];
    const action = operationMatch[3] as 'confirm' | 'cancel' | 'refund' | undefined;
    if (!portfolioId || !operationId || !action) throw new Error(ru.offlineQueueInvalid);
    const portfolio = allowedPortfolio(snapshot, portfolioId);
    const operation = findOperation(snapshot, portfolioId, operationId);
    if (!operation) throw new Error(ru.offlineQueueInvalid);
    if (action === 'confirm') {
      validateDate(body.date);
      validateAmount(body.amount);
      if (operation.closed || operation.cancelled || operation.group) throw new Error(ru.offlineQueueInvalid);
      if (
        body.accountId !== undefined &&
        body.accountId !== '' &&
        typeof body.accountId === 'string' &&
        !accountExists(portfolio, body.accountId)
      )
        throw new Error(ru.offlineQueueInvalid);
    } else if (action === 'cancel') {
      if (operation.closed || operation.cancelled || operation.group) throw new Error(ru.offlineQueueInvalid);
    } else {
      validateDate(body.date);
      validateAmount(body.amount);
      if (operation.kind !== 'EXPENSE') throw new Error(ru.offlineQueueInvalid);
      if (typeof body.id !== 'string' || !isUuid(body.id)) body.id = crypto.randomUUID();
      if (typeof body.accountId === 'string' && body.accountId && !accountExists(portfolio, body.accountId))
        throw new Error(ru.offlineQueueInvalid);
    }
    const targetIds = action === 'refund' ? [operationId, String(body.id)] : [operationId];
    const prior = findPriorCommand(runtime.outbox, targetIds, undefined);
    const baseRevisions = prior ? undefined : baseRevisionsFor(runtime.baseSnapshot, [operationId], undefined);
    return {
      action,
      portfolioId,
      endpoint: path,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds,
      summary: labelForAction(action, body, operation.name),
      dependsOn: prior ? [prior.id] : [],
      result: action === 'refund' ? { id: body.id } : undefined,
    };
  }
  if (/^\/transfers$/i.test(path)) {
    const from = stringValue(body.from);
    const to = stringValue(body.to);
    validateDate(body.date);
    validateAmount(body.amount);
    if (!isUuid(from) || !isUuid(to) || from === to) throw new Error(ru.offlineQueueInvalid);
    const fromPortfolio = findPortfolioByAccount(snapshot, from);
    const toPortfolio = findPortfolioByAccount(snapshot, to);
    if (!fromPortfolio || !toPortfolio) throw new Error(ru.offlineQueueInvalid);
    allowedPortfolio(snapshot, fromPortfolio.id);
    allowedPortfolio(snapshot, toPortfolio.id);
    if (!accountExists(fromPortfolio, from) || !accountExists(toPortfolio, to))
      throw new Error(ru.offlineQueueInvalid);
    const rawGroup = stringValue(body.group);
    const group = isUuid(rawGroup) ? rawGroup : crypto.randomUUID();
    body.group = group;
    return {
      action: 'transfer-create',
      portfolioId: fromPortfolio.id,
      endpoint: path,
      body,
      targetIds: [],
      targetGroup: group,
      summary: labelForAction('transfer-create', body),
      dependsOn: [],
      result: { group },
    };
  }
  const transferMatch = new RegExp('^/transfers/(' + UUID_PATTERN + ')/confirm$', 'i').exec(path);
  if (transferMatch) {
    const group = transferMatch[1];
    if (!group) throw new Error(ru.offlineQueueInvalid);
    validateDate(body.date);
    validateAmount(body.amount);
    const rows = groupOperations(snapshot, group);
    if (!rows.length) throw new Error(ru.offlineQueueInvalid);
    for (const item of rows) allowedPortfolio(snapshot, item.portfolioId);
    const replacement = typeof body.from === 'string' ? body.from : '';
    const firstRow = rows[0];
    if (!firstRow) throw new Error(ru.offlineQueueInvalid);
    const portfolio = snapshot.portfolios.find((item) => item.id === firstRow.portfolioId);
    if (!portfolio) throw new Error(ru.offlineQueueInvalid);
    if (replacement && !accountExists(portfolio, replacement)) throw new Error(ru.offlineQueueInvalid);
    if (rows.some((r) => r.operation.transfer === 'LOAN_PAYMENT')) {
      try {
        body.loanRevision = loanSettlement(
          portfolio,
          rows.map((r) => r.operation),
          body,
        ).revision;
      } catch (error) {
        if (error instanceof RangeError) throw new Error(ru.badData, { cause: error });
        throw error;
      }
    }
    const prior = findPriorCommand(runtime.outbox, [], group);
    if (prior && body.loanRevision !== undefined && prior.status !== 'pending')
      throw new Error(ru.offlineLoanConflict);
    const baseRevisions = prior ? undefined : baseRevisionsFor(runtime.baseSnapshot, [], group);
    return {
      action: 'transfer-confirm',
      portfolioId: firstRow.portfolioId,
      endpoint: path,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds: rows.map((item) => item.operation.id),
      targetGroup: group,
      summary: labelForAction('transfer-confirm', body),
      dependsOn: prior ? [prior.id] : [],
      result: undefined,
    };
  }
  throw new Error(ru.offlineReadOnly);
}

export async function enqueueOfflineCommand(path: string, data: object) {
  const runtime = offlineRuntimeForSync();
  if (!runtime?.active) throw new Error(ru.offlineReadOnly);
  const parsed = parseOfflineCommand(runtime, path, data);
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
    if (command.id !== id || command.body.loanRevision !== undefined) return command;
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
  if (!target || target.body.loanRevision !== undefined) return;
  const body = { ...target.body };
  if (patch.amount !== undefined) body.amount = patch.amount;
  if (patch.name !== undefined && target.action === 'create') body.name = patch.name;
  if (patch.comment !== undefined && target.action === 'create') body.comment = patch.comment;
  if (patch.date !== undefined) body.date = patch.date;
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
    const rows = groupOperations(snapshot, command.targetGroup);
    if (command.body.loanRevision !== undefined) {
      const incoming = rows.find((r) => r.operation.kind === 'TRANSFER_IN');
      const id = incoming?.operation.accountId;
      if (!id) return ru.offlineSyncNoServerState;
      const plan = snapshot.portfolios.find((p) => p.id === incoming.portfolioId)?.loanPlans?.[id];
      const legs = rows.map((r) => r.operation).filter((o) => o.kind !== 'TRANSFER_IN');
      const paid = legs.reduce((s, l) => s + (l.payments ?? []).reduce((a, p) => a + BigInt(p.amount), 0n), 0n);
      return [
        loanPlanRu.version + (plan?.revision ?? 0),
        incoming.operation.due,
        formatAmount(legs.reduce((s, l) => s + BigInt(l.amount), 0n)),
        ru.paidAmount + ' ' + formatAmount(paid),
      ].join(' · ');
    }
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
    const code = body && typeof body === 'object' && 'code' in body ? String(body.code) : '';
    return code === 'negative' ? ru.negativeWarning : ru.negativeBlocked;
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
          available.has(c.portfolioId) &&
          c.userId === source.userId &&
          (c.body.transfer !== 'LOAN_PAYMENT' ||
            c.action !== 'transfer-create' ||
            available.has(findPortfolioByAccount(source, stringValue(c.body.to))?.id ?? '')),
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
      if (
        response.status === 409 ||
        (command.body.loanRevision !== undefined && [403, 404].includes(response.status))
      ) {
        remaining.set(command.id, {
          ...command,
          status: 'conflict',
          error: command.body.loanRevision !== undefined ? ru.offlineLoanConflict : ru.opConflict,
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
