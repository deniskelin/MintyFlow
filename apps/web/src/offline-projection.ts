import { analyticsReport, balanceView, forecastReport, spendingRoomView } from '@mintyflow/core';
import type { Portfolio, WorkspaceData } from '@mintyflow/contracts';
import { parseOfflineCommand as parseCommand } from './offline/engine';
import { offlineToday } from './offline/shared';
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
    };

const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

const encode = (value: string | number) => encodeURIComponent(String(value));
function query(params: Record<string, string | number | undefined>) {
  const entries = Object.entries(params)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]) => key + '=' + encode(value));
  return entries.length ? '?' + entries.join('&') : '';
}

export function offlineReadPath(request: OfflineReadRequest): string {
  switch (request.kind) {
    case 'workspace':
      return query({ date: request.date, today: request.today });
    case 'projection':
      return (
        '/' + encode(request.portfolioId) + '/projection' + query({ date: request.date, today: request.today })
      );
    case 'accountBalance':
      return (
        '/' +
        encode(request.portfolioId) +
        '/accounts/' +
        encode(request.accountId) +
        '/balance' +
        query({ date: request.date })
      );
    case 'loanPlan':
      return '/' + encode(request.portfolioId) + '/loans/' + encode(request.accountId);
    case 'forecast':
      return (
        '/forecast' +
        query({
          metric: request.input.metric,
          months: request.input.months,
          start: request.input.start,
          today: request.input.today,
          portfolio: request.input.portfolio,
        })
      );
    case 'analytics':
      return (
        '/analytics' +
        query({
          from: request.input.from,
          to: request.input.to,
          today: request.input.today,
          portfolio: request.input.portfolio,
        })
      );
    case 'spending':
      return '/spending' + query({ today: request.today, through: request.through });
    case 'portfolioSpending':
      return (
        '/' +
        encode(request.portfolioId) +
        '/spending' +
        query({ today: request.today, through: request.through, before: request.before })
      );
  }
}

export function offlineCommandPath(request: OfflineCommandRequest): string {
  switch (request.kind) {
    case 'operation.create':
      return '/' + encode(request.portfolioId) + '/operations';
    case 'operation.confirm':
      return '/' + encode(request.portfolioId) + '/operations/' + encode(request.operationId) + '/confirm';
    case 'operation.cancel':
      return '/' + encode(request.portfolioId) + '/operations/' + encode(request.operationId) + '/cancel';
    case 'operation.refund':
      return '/' + encode(request.portfolioId) + '/operations/' + encode(request.operationId) + '/refund';
    case 'transfer.create':
      return '/transfers';
    case 'transfer.confirm':
      return '/transfers/' + encode(request.groupId) + '/confirm';
  }
}

// Совместимость с прежним адресным вызовом очереди; основной путь — типизированный запрос.
export function offlineCommandRequestFromPath(path: string, data: object): OfflineCommandRequest | undefined {
  const input = data as Record<string, unknown>;
  const portfolio = new RegExp('^/(' + UUID_PATTERN + ')/operations$', 'i').exec(path);
  if (portfolio?.[1]) return { kind: 'operation.create', portfolioId: portfolio[1], input };
  const operation = new RegExp(
    '^/(' + UUID_PATTERN + ')/operations/(' + UUID_PATTERN + ')/(confirm|cancel|refund)$',
    'i',
  ).exec(path);
  if (operation?.[1] && operation[2] && operation[3])
    return {
      kind: ('operation.' + operation[3]) as 'operation.confirm' | 'operation.cancel' | 'operation.refund',
      portfolioId: operation[1],
      operationId: operation[2],
      input,
    };
  if (/^\/transfers$/i.test(path)) return { kind: 'transfer.create', input };
  const transfer = new RegExp('^/transfers/(' + UUID_PATTERN + ')/confirm$', 'i').exec(path);
  if (transfer?.[1]) return { kind: 'transfer.confirm', groupId: transfer[1], input };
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
