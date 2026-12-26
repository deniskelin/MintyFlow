import { analyticsReport, balanceView, forecastReport, purchaseCheckView, spendingRoomView } from '@mintyflow/core';
import {
  matchRouteAddress,
  portfolioRouteMount,
  routeAddress,
  type Portfolio,
  type WorkspaceData,
} from '@mintyflow/contracts';
import { parseOfflineCommand as parseCommand } from './offline/engine';
import { isUuid, offlineToday } from './offline/shared';
import type {
  OfflineCommandContext,
  OfflineCommandRequest,
  OfflinePortfolio,
  OfflineSnapshot,
  ParsedOfflineCommand,
} from './offline/types';
import { ru } from './ru';

export { offlineToday };
export { baseRevisionsFor, findPriorCommand, labelForAction, projectOfflineSnapshot } from './offline/engine';
export type {
  OfflineCommandContext,
  OfflineCommandRequest,
  OfflinePortfolio,
  OfflineSnapshot,
  OutboxAction,
  OutboxCommand,
  OutboxStatus,
  ParsedOfflineCommand,
} from './offline/types';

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
    }
  | {
      kind: 'purchaseCheck';
      portfolioId: string;
      today: string;
      through: string;
      price: string;
      accountId: string;
      categoryId?: string | null | undefined;
      date?: string | undefined;
      before?: string | undefined;
    };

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
    case 'purchaseCheck':
      return routeAddress('portfolios.purchaseCheck', {
        params: { id: request.portfolioId },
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

export function parseOfflineCommand(
  context: OfflineCommandContext,
  request: OfflineCommandRequest,
): ParsedOfflineCommand {
  return parseCommand(context, request, offlineCommandPath(request));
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

function offlineEnvelopes(envelopes: readonly { id: string; categoryId: string; month: string; amount: string }[]) {
  return envelopes.map((envelope) => {
    const [year = 0, month = 0] = envelope.month.split('-').map(Number);
    return {
      id: envelope.id,
      categoryId: envelope.categoryId,
      from: envelope.month + '-01',
      to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
      amount: envelope.amount,
    };
  });
}

function optionalReference(text: string | null | undefined) {
  if (text == null || text === '') return null;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(text)) throw new Error(ru.badData);
  return text;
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
    case 'purchaseCheck': {
      const today = validDate(request.today);
      const through = validDate(request.through);
      const end = new Date(today);
      end.setUTCMonth(end.getUTCMonth() + 36, 1);
      if (through < today || Date.parse(through) >= end.getTime()) throw new Error(ru.badData);
      if (!/^[1-9]\d{0,17}$/.test(request.price)) throw new Error(ru.badData);
      const item = snapshot.portfolios.find(
        (portfolio) => portfolio.id === request.portfolioId && !portfolio.archived,
      );
      if (!item) throw new Error(ru.denied);
      const categoryId = optionalReference(request.categoryId);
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
      const requested = request.date === undefined ? undefined : validDate(request.date);
      if (requested !== undefined && (requested < today || requested > through)) throw new Error(ru.badData);
      const result = purchaseCheckView(
        item.types,
        item.operations,
        today,
        through,
        item.minimum,
        request.price,
        request.accountId,
        categoryId,
        requested,
        offlineEnvelopes(item.envelopes ?? []),
        before ?? undefined,
      );
      return { ...result, token: null };
    }
  }
}

function balanceRows(rows: ReturnType<typeof balanceView>['rows']): Portfolio['rows'] {
  // ReadRow deliberately widens operation kinds and transfer to strings for tolerant parsing.
  return rows as Portfolio['rows'];
}

function balanceAccounts(accounts: ReturnType<typeof balanceView>['accounts']): Portfolio['accounts'] {
  // BalanceView omits the account base that it spreads from the enclosing type at runtime.
  return accounts as Portfolio['accounts'];
}

function offlinePortfolio(portfolio: OfflinePortfolio, date: string, today: string): Portfolio {
  const { types, operations, loanPlans, ...meta } = portfolio;
  const view = balanceView(types, date, operations, today);
  return {
    ...meta,
    ...view,
    accounts: balanceAccounts(view.accounts),
    rows: balanceRows(view.rows),
    loanRules: Object.fromEntries(
      Object.entries(loanPlans ?? {}).map(([id, { terms }]) => [
        id,
        'annual' in terms
          ? { priority: terms.priority, flatPenalty: terms.flatPenalty, dailyPenalty: terms.dailyPenalty }
          : {},
      ]),
    ),
  };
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
  return {
    onboarded: snapshot.onboarded,
    portfolios: snapshot.portfolios.map((portfolio) => offlinePortfolio(portfolio, date, today)),
    selection: snapshot.selection,
    allSelected: snapshot.allSelected,
    summary: combined.totals,
    rows: balanceRows(combined.rows),
    trash: snapshot.trash,
  };
}
