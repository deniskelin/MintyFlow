import {
  analyticsReport,
  balanceView,
  feeAmount,
  forecastReport,
  kopeks,
  spendingRoomView,
  type ReadOperation,
  type ReadType,
} from '@mintyflow/core';
import {
  matchRouteAddress,
  portfolioRouteMount,
  routeAddress,
  type LoanPlanView,
  type LoanRow,
  type Portfolio,
  type WorkspaceData,
} from '@mintyflow/contracts';
import { loanSettlement } from './offline-loan';
import { loanPlanRu } from './loan-plan-ru';
import { ru } from './ru';

export type OfflinePortfolio = Omit<
  Portfolio,
  'types' | 'accounts' | 'rows' | 'totals' | 'cancelledTransfers' | 'credits'
> & {
  types: ReadType[];
  operations: ReadOperation[];
  credits: unknown[];
  loanPlans?: Record<
    string,
    Pick<LoanPlanView, 'terms' | 'sourceId' | 'revision'> & {
      rows: (LoanRow & { group: string; prepaymentSource?: string })[];
    }
  >;
};

export type OfflineSnapshot = {
  userId: string;
  version: string;
  today: string;
  onboarded: boolean;
  allSelected: boolean;
  selection: string[];
  trash: { id: string; name: string; purgeAt: string }[];
  portfolios: OfflinePortfolio[];
};

export type OutboxAction = 'create' | 'confirm' | 'cancel' | 'refund' | 'transfer-create' | 'transfer-confirm';
export type OutboxStatus = 'pending' | 'sending' | 'conflict' | 'error' | 'blocked';
export type OutboxCommand = {
  id: string;
  userId: string;
  createdAt: number;
  action: OutboxAction;
  portfolioId: string;
  endpoint: string;
  body: Record<string, unknown>;
  summary: string;
  targetIds: string[];
  targetGroup?: string | undefined;
  dependsOn: string[];
  status: OutboxStatus;
  error?: string | undefined;
  conflict?: unknown;
  attempts: number;
};

export type OfflineForecastInput = {
  metric: string;
  months?: number | undefined;
  start: string;
  today: string;
  portfolio?: string | undefined;
};

export type OfflineAnalyticsInput = {
  from: string;
  to: string;
  today: string;
  portfolio?: string | undefined;
};

export type OfflineReadRequest =
  | { kind: 'workspace'; date: string; today: string }
  | { kind: 'projection'; portfolioId: string; date: string; today: string }
  | {
      kind: 'accountBalance';
      portfolioId: string;
      accountId: string;
      date: string;
      today?: string | undefined;
    }
  | { kind: 'loanPlan'; portfolioId: string; accountId: string }
  | { kind: 'forecast'; input: OfflineForecastInput }
  | { kind: 'analytics'; input: OfflineAnalyticsInput }
  | { kind: 'spending'; today: string; through: string }
  | {
      kind: 'portfolioSpending';
      portfolioId: string;
      today: string;
      through: string;
      before?: string | undefined;
    };

export type OfflineCommandRequest =
  | { kind: 'operation.create'; portfolioId: string; input: Record<string, unknown> }
  | { kind: 'operation.confirm'; portfolioId: string; operationId: string; input: Record<string, unknown> }
  | { kind: 'operation.cancel'; portfolioId: string; operationId: string; input: Record<string, unknown> }
  | { kind: 'operation.refund'; portfolioId: string; operationId: string; input: Record<string, unknown> }
  | { kind: 'transfer.create'; input: Record<string, unknown> }
  | { kind: 'transfer.confirm'; groupId: string; input: Record<string, unknown> };

export type ParsedOfflineCommand = {
  action: OutboxAction;
  portfolioId: string;
  endpoint: string;
  body: Record<string, unknown>;
  targetIds: string[];
  targetGroup?: string | undefined;
  summary: string;
  dependsOn: string[];
  result: unknown;
};

const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

export function offlineToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function offlineReadPath(request: OfflineReadRequest): string {
  switch (request.kind) {
    case 'workspace':
      return routeAddress('portfolios.workspace', {
        query: { date: request.date, today: request.today },
        relativeTo: portfolioRouteMount,
      });
    case 'projection':
      return routeAddress('portfolios.projection', {
        params: { id: request.portfolioId },
        query: { date: request.date, today: request.today },
        relativeTo: portfolioRouteMount,
      });
    case 'accountBalance':
      return routeAddress('portfolios.accounts.balance', {
        params: { id: request.portfolioId, accountId: request.accountId },
        query: { date: request.date },
        relativeTo: portfolioRouteMount,
      });
    case 'loanPlan':
      return routeAddress('loans.get', {
        params: { portfolioId: request.portfolioId, id: request.accountId },
        relativeTo: portfolioRouteMount,
      });
    case 'forecast':
      return routeAddress('portfolios.forecast', {
        query: {
          metric: request.input.metric,
          months: request.input.months,
          start: request.input.start,
          today: request.input.today,
          portfolio: request.input.portfolio,
        },
        relativeTo: portfolioRouteMount,
      });
    case 'analytics':
      return routeAddress('portfolios.analytics', {
        query: {
          from: request.input.from,
          to: request.input.to,
          today: request.input.today,
          portfolio: request.input.portfolio,
        },
        relativeTo: portfolioRouteMount,
      });
    case 'spending':
      return routeAddress('portfolios.spending', {
        query: { today: request.today, through: request.through },
        relativeTo: portfolioRouteMount,
      });
    case 'portfolioSpending':
      return routeAddress('portfolios.spending.byId', {
        params: { id: request.portfolioId },
        query: { today: request.today, through: request.through, before: request.before },
        relativeTo: portfolioRouteMount,
      });
  }
}

export function offlineCommandPath(request: OfflineCommandRequest): string {
  switch (request.kind) {
    case 'operation.create':
      return routeAddress('operations.create', {
        params: { portfolioId: request.portfolioId },
        relativeTo: portfolioRouteMount,
      });
    case 'operation.confirm':
      return routeAddress('operations.confirm', {
        params: { portfolioId: request.portfolioId, id: request.operationId },
        relativeTo: portfolioRouteMount,
      });
    case 'operation.cancel':
      return routeAddress('operations.cancel', {
        params: { portfolioId: request.portfolioId, id: request.operationId },
        relativeTo: portfolioRouteMount,
      });
    case 'operation.refund':
      return routeAddress('operations.refund', {
        params: { portfolioId: request.portfolioId, id: request.operationId },
        relativeTo: portfolioRouteMount,
      });
    case 'transfer.create':
      return routeAddress('transfers.create', { relativeTo: portfolioRouteMount });
    case 'transfer.confirm':
      return routeAddress('transfers.confirm', {
        params: { group: request.groupId },
        relativeTo: portfolioRouteMount,
      });
  }
}

// Совместимость с прежним адресным вызовом очереди; основной путь — типизированный запрос.
export function offlineCommandRequestFromPath(path: string, data: object): OfflineCommandRequest | undefined {
  const input = data as Record<string, unknown>;
  const options = { caseInsensitive: true, relativeTo: portfolioRouteMount } as const;
  const created = matchRouteAddress('operations.create', path, options);
  if (created?.portfolioId && isUuid(created.portfolioId))
    return { kind: 'operation.create', portfolioId: created.portfolioId, input };
  const operationRoutes = [
    ['operations.confirm', 'operation.confirm'],
    ['operations.cancel', 'operation.cancel'],
    ['operations.refund', 'operation.refund'],
  ] as const;
  for (const [routeId, kind] of operationRoutes) {
    const match = matchRouteAddress(routeId, path, options);
    if (match?.portfolioId && match.id && isUuid(match.portfolioId) && isUuid(match.id))
      return { kind, portfolioId: match.portfolioId, operationId: match.id, input };
  }
  if (matchRouteAddress('transfers.create', path, options)) return { kind: 'transfer.create', input };
  const transfer = matchRouteAddress('transfers.confirm', path, options);
  if (transfer?.group && isUuid(transfer.group))
    return { kind: 'transfer.confirm', groupId: transfer.group, input };
  return undefined;
}

function stringValue(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function validDate(text: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    text < '0001-01-01' ||
    !Number.isFinite(Date.parse(text)) ||
    new Date(text).toISOString().slice(0, 10) !== text
  )
    throw new Error(ru.badData);
  return text;
}

function optionalReference(text: string | null | undefined) {
  if (text == null || text === '') return null;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(text)) throw new Error(ru.badData);
  return text;
}

function findPortfolioByAccount(snapshot: OfflineSnapshot, accountId: string) {
  return snapshot.portfolios.find((portfolio) =>
    portfolio.types.some((type) => type.accounts.some((account) => account.id === accountId)),
  );
}

export function offlineRead(snapshot: OfflineSnapshot, request: OfflineReadRequest): unknown {
  switch (request.kind) {
    case 'workspace': {
      const date = validDate(request.date);
      const today = validDate(request.today);
      return buildOfflineData(snapshot, date, today);
    }
    case 'projection': {
      const date = validDate(request.date);
      const today = validDate(request.today);
      const data = buildOfflineData(snapshot, date, today);
      const portfolio = data.portfolios.find((item) => item.id === request.portfolioId);
      if (!portfolio) throw new Error(ru.denied);
      return portfolio;
    }
    case 'accountBalance': {
      const date = validDate(request.date);
      const today = validDate(request.today ?? date);
      const portfolio = snapshot.portfolios.find((item) => item.id === request.portfolioId);
      const rawAccount = portfolio?.types
        .flatMap((type) => type.accounts)
        .find((account) => account.id === request.accountId);
      if (!portfolio || !rawAccount || rawAccount.archivedOn) throw new Error(ru.denied);
      const view = balanceView(portfolio.types, date, portfolio.operations, today);
      const account = view.accounts.find((item) => item.id === request.accountId);
      if (!account) throw new Error(ru.denied);
      return { accountId: account.id, date, balance: account.balance };
    }
    case 'loanPlan': {
      const portfolio = snapshot.portfolios.find((p) => p.id === request.portfolioId);
      const id = request.accountId;
      if (!portfolio?.types.some((t) => t.base === 'LOAN' && t.accounts.some((a) => a.id === id)))
        throw new Error(ru.denied);
      if (!portfolio.loanPlans) throw new Error(ru.offlineNeedConnection);
      const plan = portfolio.loanPlans[id];
      if (!plan) return { revision: 0, sourceId: null, terms: {}, rows: [], history: [] };
      const locked = new Set(
        portfolio.operations.filter((o) => o.closed || o.cancelled || o.payments?.length).map((o) => o.group),
      );
      return { ...plan, history: [], rows: plan.rows.map((r) => ({ ...r, locked: locked.has(r.group) })) };
    }
    case 'forecast': {
      const start = validDate(request.input.start);
      const today = validDate(request.input.today);
      const months = request.input.months ?? 12;
      if (!start.endsWith('-01') || start > '9996-12-01' || !Number.isInteger(months) || months < 1 || months > 36)
        throw new Error(ru.badData);
      const portfolio = optionalReference(request.input.portfolio);
      const scope = portfolio
        ? snapshot.portfolios.filter((item) => item.id === portfolio)
        : snapshot.portfolios.filter((item) => !item.archived && snapshot.selection.includes(item.id));
      if (portfolio && !scope.length) throw new Error(ru.denied);
      const metric = request.input.metric ?? '';
      const accounts = scope.flatMap((item) =>
        item.types.flatMap((type) => type.accounts.map((account) => ({ ...account, base: type.base }))),
      );
      if (
        metric &&
        !['free', 'available', 'savings', 'net', 'debt'].includes(metric) &&
        !accounts.some((account) => account.id === metric)
      )
        throw new Error(ru.denied);
      return forecastReport(
        scope.flatMap((item) => item.types),
        scope.flatMap((item) => item.operations),
        start,
        months,
        today,
        metric,
      );
    }
    case 'analytics': {
      const from = validDate(request.input.from);
      const to = validDate(request.input.to);
      const today = validDate(request.input.today);
      const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
      if (to < from || monthIndex(to) - monthIndex(from) + 1 > 36 || to > '9998-12-31' || today > '9996-12-31')
        throw new Error(ru.badData);
      const portfolio = optionalReference(request.input.portfolio);
      const scope = snapshot.portfolios.filter(
        (item) => !item.archived && (portfolio ? item.id === portfolio : snapshot.selection.includes(item.id)),
      );
      if (portfolio && !scope.length) throw new Error(ru.denied);
      return analyticsReport(scope, from, to, today);
    }
    case 'spending': {
      const today = validDate(request.today);
      const through = validDate(request.through);
      const end = new Date(today);
      end.setUTCMonth(end.getUTCMonth() + 36, 1);
      if (through < today || Date.parse(through) >= end.getTime()) throw new Error(ru.badData);
      const scope = snapshot.portfolios.filter((item) => !item.archived && snapshot.selection.includes(item.id));
      const minimum = scope.reduce((sum, item) => sum + BigInt(item.minimum), 0n);
      const result = spendingRoomView(
        scope.flatMap((item) => item.types),
        scope.flatMap((item) => item.operations),
        today,
        through,
        minimum,
      );
      return { own: result.own, low: result.low, lowDate: result.lowDate, minimum: result.minimum };
    }
    case 'portfolioSpending': {
      const today = validDate(request.today);
      const through = validDate(request.through);
      const end = new Date(today);
      end.setUTCMonth(end.getUTCMonth() + 36, 1);
      if (through < today || Date.parse(through) >= end.getTime()) throw new Error(ru.badData);
      const item = snapshot.portfolios.find(
        (portfolio) => portfolio.id === request.portfolioId && !portfolio.archived,
      );
      if (!item) throw new Error(ru.denied);
      const before = optionalReference(request.before);
      if (
        before &&
        !item.operations.some(
          (operation) =>
            operation.id === before &&
            operation.kind === 'INCOME' &&
            !operation.closed &&
            !operation.cancelled &&
            operation.due === through,
        )
      )
        throw new Error(ru.duplicate);
      return spendingRoomView(item.types, item.operations, today, through, item.minimum, before ?? undefined);
    }
  }
}

function findOperation(snapshot: OfflineSnapshot, portfolioId: string, id: string) {
  const portfolio = snapshot.portfolios.find((item) => item.id === portfolioId);
  return portfolio?.operations.find((operation) => operation.id === id);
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

export function baseRevisionsFor(snapshot: OfflineSnapshot, targets: string[], group: string | undefined) {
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

export function findPriorCommand(outbox: OutboxCommand[], targets: string[], group: string | undefined) {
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

export function labelForAction(action: OutboxAction, body: Record<string, unknown>, sourceName = '') {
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

export type OfflineCommandContext = {
  snapshot: OfflineSnapshot;
  base: OfflineSnapshot;
  outbox: OutboxCommand[];
  newId: () => string;
};

export function parseOfflineCommand(
  { snapshot, base, outbox, newId }: OfflineCommandContext,
  request: OfflineCommandRequest,
): ParsedOfflineCommand {
  const body = { ...request.input };
  const endpoint = offlineCommandPath(request);
  if (request.kind === 'operation.create') {
    const portfolioId = request.portfolioId;
    const portfolio = allowedPortfolio(snapshot, portfolioId);
    const rawId = stringValue(body.id);
    const id = isUuid(rawId) ? rawId : newId();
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
      endpoint,
      body,
      targetIds: [id],
      summary: labelForAction('create', body),
      dependsOn: [],
      result: { id },
    };
  }
  if (
    request.kind === 'operation.confirm' ||
    request.kind === 'operation.cancel' ||
    request.kind === 'operation.refund'
  ) {
    const action = request.kind.slice('operation.'.length) as 'confirm' | 'cancel' | 'refund';
    const portfolioId = request.portfolioId;
    const operationId = request.operationId;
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
      if (typeof body.id !== 'string' || !isUuid(body.id)) body.id = newId();
      if (typeof body.accountId === 'string' && body.accountId && !accountExists(portfolio, body.accountId))
        throw new Error(ru.offlineQueueInvalid);
    }
    const targetIds = action === 'refund' ? [operationId, String(body.id)] : [operationId];
    const prior = findPriorCommand(outbox, targetIds, undefined);
    const baseRevisions = prior ? undefined : baseRevisionsFor(base, [operationId], undefined);
    return {
      action,
      portfolioId,
      endpoint,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds,
      summary: labelForAction(action, body, operation.name),
      dependsOn: prior ? [prior.id] : [],
      result: action === 'refund' ? { id: body.id } : undefined,
    };
  }
  if (request.kind === 'transfer.create') {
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
    const group = isUuid(rawGroup) ? rawGroup : newId();
    body.group = group;
    return {
      action: 'transfer-create',
      portfolioId: fromPortfolio.id,
      endpoint,
      body,
      targetIds: [],
      targetGroup: group,
      summary: labelForAction('transfer-create', body),
      dependsOn: [],
      result: { group },
    };
  }
  if (request.kind !== 'transfer.confirm') throw new Error(ru.offlineReadOnly);
  const group = request.groupId;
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
  const prior = findPriorCommand(outbox, [], group);
  if (prior && body.loanRevision !== undefined && prior.status !== 'pending')
    throw new Error(ru.offlineLoanConflict);
  const baseRevisions = prior ? undefined : baseRevisionsFor(base, [], group);
  return {
    action: 'transfer-confirm',
    portfolioId: firstRow.portfolioId,
    endpoint,
    body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
    targetIds: rows.map((item) => item.operation.id),
    targetGroup: group,
    summary: labelForAction('transfer-confirm', body),
    dependsOn: prior ? [prior.id] : [],
    result: undefined,
  };
}

function nextPosition(operations: ReadOperation[]) {
  let max = 0n;
  for (const operation of operations) {
    try {
      const value = BigInt(operation.position);
      if (value > max) max = value;
    } catch {
      /* Пропускаем некорректную позицию. */
    }
  }
  return String(max + 1n);
}

function localPayment(operationId: string, accountId: string, date: string, amount: string, position: number) {
  return {
    id: `${operationId}-pay-${position}`,
    operationId,
    accountId,
    date,
    amount,
    batch: null,
  };
}

function localSplit(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((part): part is Record<string, unknown> => !!part && typeof part === 'object')
    .map((part) => ({ categoryId: stringValue(part.categoryId), amount: stringValue(part.amount) }))
    .filter((part) => part.categoryId && part.amount);
}

function applyOptimisticCommand(snapshot: OfflineSnapshot, command: OutboxCommand) {
  const body = command.body;
  const portfolio = snapshot.portfolios.find((item) => item.id === command.portfolioId) ?? snapshot.portfolios[0];
  if (!portfolio) return;
  const operations = portfolio.operations;
  const date = stringValue(body.date, offlineToday());
  const amount = stringValue(body.amount, '0');
  if (command.action === 'create') {
    const id = stringValue(body.id, command.id);
    if (operations.some((item) => item.id === id)) return;
    const kind = stringValue(body.kind) === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const closed = body.done === true;
    const accountId = stringValue(body.accountId) || null;
    const categoryId = stringValue(body.categoryId) || null;
    const splits = localSplit(body.splits);
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind,
      name: stringValue(body.name) || (kind === 'INCOME' ? 'Доход' : 'Расход'),
      comment: stringValue(body.comment),
      categoryId,
      accountId,
      planned: date,
      due: date,
      amount,
      position: nextPosition(operations),
      revision: 0,
      closed,
      cancelled: false,
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      payments: closed && accountId ? [localPayment(id, accountId, date, amount, 1)] : [],
      splits,
    });
    return;
  }
  if (command.action === 'confirm') {
    const id = command.targetIds[0];
    const operation = operations.find((item) => item.id === id);
    if (!operation) return;
    const accountId = stringValue(body.accountId) || operation.accountId;
    if (!accountId) return;
    const paid = (operation.payments ?? []).reduce((sum, payment) => {
      try {
        return sum + BigInt(String(payment.amount));
      } catch {
        return sum;
      }
    }, 0n);
    const value = (() => {
      try {
        return BigInt(amount);
      } catch {
        return 0n;
      }
    })();
    const outstanding =
      operation.closed || operation.cancelled || paid >= BigInt(operation.amount)
        ? 0n
        : BigInt(operation.amount) - paid;
    const choice = stringValue(body.remainder, 'FINISH');
    const closed = value >= outstanding || choice === 'FINISH';
    const due = !closed && choice === 'MOVE' ? stringValue(body.nextDate, operation.due) : operation.due;
    operation.closed = closed;
    operation.due = due;
    operation.payments = [
      ...(operation.payments ?? []),
      localPayment(operation.id, accountId, date, amount, (operation.payments?.length ?? 0) + 1),
    ];
    return;
  }
  if (command.action === 'cancel') {
    const operation = operations.find((item) => item.id === command.targetIds[0]);
    if (operation) {
      operation.cancelled = true;
      operation.exception = !!operation.seriesId;
    }
    return;
  }
  if (command.action === 'refund') {
    const source = operations.find((item) => item.id === command.targetIds[0]);
    if (!source) return;
    const id = stringValue(body.id, command.id);
    if (operations.some((item) => item.id === id)) return;
    if (body.cancelRemainder === true) {
      source.cancelled = true;
      source.exception = !!source.seriesId;
    }
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind: 'REFUND',
      name: source.name,
      comment: '',
      categoryId: source.categoryId ?? null,
      accountId: stringValue(body.accountId) || null,
      planned: date,
      due: date,
      amount,
      position: nextPosition(operations),
      revision: 0,
      closed: false,
      cancelled: false,
      sourceId: source.id,
      tags: source.tags ?? [],
      payments: [],
      splits: [],
    });
    return;
  }
  if (command.action === 'transfer-create') {
    const group = stringValue(body.group, command.id);
    if (snapshot.portfolios.some((item) => item.operations.some((op) => op.group === group))) return;
    const from = stringValue(body.from);
    const to = stringValue(body.to);
    const feeBase = stringValue(body.fee, '0');
    const rate = stringValue(body.rate, '0');
    const interest = stringValue(body.interest, '0');
    let fee: string;
    try {
      fee = String(feeAmount(kopeks(BigInt(amount)), kopeks(BigInt(feeBase)), kopeks(BigInt(rate))));
    } catch {
      fee = feeBase;
    }
    const closed = body.done === true;
    const legs: { kind: ReadOperation['kind']; accountId: string; amount: string }[] = [
      { kind: 'TRANSFER_OUT', accountId: from, amount },
      { kind: 'TRANSFER_IN', accountId: to, amount },
    ];
    if (fee !== '0') legs.push({ kind: 'FEE', accountId: stringValue(body.feeAccount) || from, amount: fee });
    if (interest !== '0') legs.push({ kind: 'INTEREST', accountId: from, amount: interest });
    for (const [index, leg] of legs.entries()) {
      const target = findPortfolioByAccount(snapshot, leg.accountId);
      if (!target) continue;
      const id = `${command.id}-${index}`;
      target.operations.push({
        id,
        portfolioId: target.id,
        kind: leg.kind,
        name: '',
        comment: '',
        categoryId: null,
        accountId: leg.accountId,
        planned: date,
        due: date,
        amount: leg.amount,
        position: nextPosition(target.operations),
        revision: 0,
        closed,
        cancelled: false,
        group,
        transfer: stringValue(body.transfer),
        creditTransfer: !!body.creditTransfer,
        tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        payments: closed ? [localPayment(id, leg.accountId, date, leg.amount, 1)] : [],
        splits: [],
      });
    }
    return;
  }
  if (command.action === 'transfer-confirm') {
    const group = command.targetGroup ?? command.targetIds[0];
    const rows = snapshot.portfolios.flatMap((item) => item.operations).filter((op) => op.group === group);
    if (!rows.length) return;
    if (rows.some((r) => r.transfer === 'LOAN_PAYMENT')) {
      try {
        const { payments } = loanSettlement(portfolio, rows, body);
        for (const { row, amount, accountId, closed } of payments) {
          row.closed = closed;
          if (amount)
            row.payments = [
              ...(row.payments ?? []),
              { accountId, amount: String(amount), date, batch: command.id },
            ];
        }
      } catch {
        // До сверки оставляем серверное состояние без повторного списания.
      }
      return;
    }
    if (body.cancelRemainder === true) {
      for (const row of rows) if (!row.closed) row.cancelled = true;
      return;
    }
    const replacement = stringValue(body.from);
    for (const row of rows) {
      if (row.closed) continue;
      const accountId = row.kind === 'TRANSFER_OUT' && replacement ? replacement : (row.accountId ?? replacement);
      if (!accountId) continue;
      const paymentAmount = row.kind === 'FEE' || row.kind === 'INTEREST' ? String(row.amount) : amount;
      if (row.kind === 'TRANSFER_OUT' || row.kind === 'TRANSFER_IN') row.amount = amount;
      if (row.kind === 'TRANSFER_OUT' && replacement) row.accountId = replacement;
      row.payments = [
        ...(row.payments ?? []),
        localPayment(row.id, accountId, date, paymentAmount, (row.payments?.length ?? 0) + 1),
      ];
      row.closed = true;
    }
  }
}

export function projectOfflineSnapshot(base: OfflineSnapshot, outbox: OutboxCommand[]) {
  const snapshot = JSON.parse(JSON.stringify(base)) as OfflineSnapshot;
  const commands = [...outbox]
    .filter((command) => command.status === 'pending' || command.status === 'sending')
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const command of commands) applyOptimisticCommand(snapshot, command);
  return snapshot;
}

export function buildOfflineData(snapshot: OfflineSnapshot, date: string, today: string): WorkspaceData {
  const active = snapshot.portfolios.filter(
    (portfolio) => !portfolio.archived && snapshot.selection.includes(portfolio.id),
  );
  const combined = balanceView(
    active.flatMap((portfolio) => portfolio.types),
    date,
    active.flatMap((portfolio) => portfolio.operations),
    today,
  );
  const portfolios = snapshot.portfolios.map((portfolio) => {
    const view = balanceView(portfolio.types, date, portfolio.operations, today);
    const meta: Record<string, unknown> = { ...portfolio };
    delete meta.types;
    delete meta.operations;
    delete meta.loanPlans;
    meta.loanRules = Object.fromEntries(
      Object.entries(portfolio.loanPlans ?? {}).map(([id, { terms }]) => [
        id,
        'annual' in terms
          ? { priority: terms.priority, flatPenalty: terms.flatPenalty, dailyPenalty: terms.dailyPenalty }
          : {},
      ]),
    );
    return { ...meta, ...view } as unknown as Portfolio;
  });
  const data = {
    onboarded: snapshot.onboarded,
    portfolios,
    selection: snapshot.selection,
    allSelected: snapshot.allSelected,
    summary: combined.totals,
    rows: combined.rows,
    trash: snapshot.trash,
  } as unknown as WorkspaceData;
  return data;
}
