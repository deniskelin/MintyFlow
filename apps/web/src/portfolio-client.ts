import {
  prepaymentReviewSchema,
  debtReviewSchema,
  type DebtInput,
  type DebtReview,
  type DebtApply,
  type Prepayment,
  type PrepaymentReview,
  type PrepaymentApply,
  loanPlanSchema,
  loanImpactSchema,
  type LoanPlanView,
  type LoanProposal,
  type LoanImpact,
  acceptResponse,
  accountBalanceResponseSchema,
  analyticsReportSchema,
  creditReportSchema,
  creditPreviewSchema,
  type CreditPreview,
  creditSpendResponseSchema,
  creditStatementResponseSchema,
  detailedProjectionDayListSchema,
  envelopeSchema,
  exportRowListSchema,
  goalViewListSchema,
  groupResponse,
  historyRowListSchema,
  idResponse,
  importConfirmResponseSchema,
  importPreviewResponseSchema,
  invitationResponse,
  movePreviewSchema,
  occurrenceListSchema,
  okResponse,
  planGoalSchema,
  planScenarioSchema,
  planSnapshotSchema,
  portfolioPresentSchema,
  portfolioSpendingResponseSchema,
  restoredResponseSchema,
  revisionResponse,
  scenarioCompareSchema,
  scenarioListSchema,
  snapshotCompareSchema,
  snapshotListSchema,
  spendingResponseSchema,
  undoResponseSchema,
  workspaceDataSchema,
  type AnalyticsReport,
  type AccountBalance,
  type CreditReport,
  type Envelope,
  type ExportRow,
  type GoalView,
  type HistoryRow,
  type MovePreview,
  type Occurrence,
  type PlanGoal,
  type PlanScenario,
  type PlanSnapshot,
  type Portfolio,
  type PortfolioSpendingResult,
  type ProjectionDay,
  type ScenarioCompare,
  type SnapshotCompare,
  type SpendingResult,
  type StatementComparison,
  type CreditSpendResponse,
  type IntroInput,
  type WorkspaceData,
} from '@mintyflow/contracts';
import type { ResponseSchema } from './api';
import { offlineCapabilities, type OfflineCapabilityId } from './offline-capability';
import { offlineFinance, offlineRuntimeSnapshot, syncOfflineCache } from './offline';
import {
  offlineCommandPath,
  offlineReadPath,
  type OfflineCommandRequest,
  type OfflineReadRequest,
} from './offline-projection';
import { enqueueOfflineCommand, syncOfflineOutbox } from './offline-queue';
import { negativeClientKind, negativeOutcomeFromStatus, type NegativeOutcome } from './negative-confirmation';
import { ru } from './ru';

export type PortfolioErrorKind =
  | 'file-stale'
  | 'file-size'
  | 'negative-warning'
  | 'negative-blocked'
  | 'calendar-conflict'
  | 'card-conflict'
  | 'series-conflict'
  | 'duplicate-template'
  | 'history-conflict'
  | 'reconcile-conflict'
  | 'archive-conflict'
  | 'operation-conflict'
  | 'already-joined'
  | 'expired-invite'
  | 'confirm-error'
  | 'too-many'
  | 'bad-data'
  | 'denied'
  | 'connection'
  | 'conflict'
  | 'offline-unavailable';

export class PortfolioClientError extends Error {
  constructor(
    readonly kind: PortfolioErrorKind,
    message: string,
    readonly negativeOutcome?: NegativeOutcome,
  ) {
    super(message);
    this.name = 'PortfolioClientError';
  }
}

export type PortfolioTransportRequest = {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
};

export type PortfolioTransportResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type PortfolioTransport = (request: PortfolioTransportRequest) => Promise<PortfolioTransportResponse>;

export const fetchTransport: PortfolioTransport = (request) =>
  fetch(request.url, {
    method: request.method,
    headers: request.headers,
    ...(request.body !== undefined ? { body: request.body } : {}),
    signal: AbortSignal.timeout(request.timeoutMs),
  });

export function createMemoryTransport(
  handler: (request: PortfolioTransportRequest) => { status?: number; body?: unknown } | undefined,
): PortfolioTransport {
  return (request) => {
    const reply = handler(request) ?? { status: 404, body: undefined };
    const status = reply.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(reply.body),
    });
  };
}

type ConflictKind =
  | 'duplicate'
  | 'operation'
  | 'card'
  | 'series'
  | 'calendar'
  | 'template'
  | 'history'
  | 'reconcile'
  | 'archive'
  | 'file-stale'
  | 'accept';

const conflicts: Record<ConflictKind, { kind: PortfolioErrorKind; message: string }> = {
  duplicate: { kind: 'conflict', message: ru.duplicate },
  operation: { kind: 'operation-conflict', message: ru.opConflict },
  card: { kind: 'card-conflict', message: ru.cardConflict },
  series: { kind: 'series-conflict', message: ru.seriesConflict },
  calendar: { kind: 'calendar-conflict', message: ru.calConflict },
  template: { kind: 'duplicate-template', message: ru.duplicateTemplate },
  history: { kind: 'history-conflict', message: ru.historyConflict },
  reconcile: { kind: 'reconcile-conflict', message: ru.reconcileConflict },
  archive: { kind: 'archive-conflict', message: ru.archiveConflict },
  'file-stale': { kind: 'file-stale', message: ru.fileStale },
  accept: { kind: 'already-joined', message: ru.alreadyJoined },
};

type OfflineRoute =
  | { readonly mode: 'read'; readonly request: OfflineReadRequest }
  | { readonly mode: 'command'; readonly request: OfflineCommandRequest }
  | { readonly mode: 'online-only' };

type OfflineOperationRoute = Exclude<OfflineRoute, { readonly mode: 'online-only' }>;

const onlineOnly: OfflineRoute = { mode: 'online-only' };
const readRoute = (request: OfflineReadRequest): OfflineRoute => ({ mode: 'read', request });
const commandRoute = (request: OfflineCommandRequest): OfflineRoute => ({ mode: 'command', request });

function resolveOfflineRoute(capability: OfflineCapabilityId, route: OfflineRoute): OfflineOperationRoute {
  const declared = offlineCapabilities[capability];
  if (declared.offline === 'read' && route.mode === 'read' && route.request.kind === declared.kind) return route;
  if (declared.offline === 'command' && route.mode === 'command' && route.request.kind === declared.kind)
    return route;
  throw new PortfolioClientError('offline-unavailable', ru.offlineUnavailable);
}

type RequestOptions<T> = {
  capability: OfflineCapabilityId;
  method?: 'GET' | 'POST';
  path: string;
  schema: ResponseSchema<T> | null;
  body?: object;
  timeoutMs?: number;
  conflict?: ConflictKind;
  fileSize?: boolean;
  confirmUnauthorized?: boolean;
  offline: OfflineRoute;
};

const encode = (value: string | number) => encodeURIComponent(String(value));

function query(params: Record<string, string | number | undefined>) {
  const entries = Object.entries(params)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]) => key + '=' + encode(value));
  return entries.length ? '?' + entries.join('&') : '';
}

export type PortfolioClient = ReturnType<typeof createPortfolioClient>;

export function createPortfolioClient(transport: PortfolioTransport = fetchTransport) {
  async function request<T>(options: RequestOptions<T>): Promise<T> {
    if (offlineRuntimeSnapshot()) {
      const route = resolveOfflineRoute(options.capability, options.offline);
      const result =
        route.mode === 'command' ? await enqueueOfflineCommand(route.request) : offlineFinance(route.request);
      if (result === undefined) return undefined as T;
      return options.schema ? options.schema.parse(result) : (undefined as T);
    }
    const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
    const response = await transport({
      method,
      url: '/api/portfolios' + options.path,
      headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      timeoutMs: options.timeoutMs ?? 10000,
    });
    if (response.status === 422) {
      const body: unknown = await response.json();
      const negative = negativeOutcomeFromStatus(response.status, body);
      if (negative) throw new PortfolioClientError(negativeClientKind(negative), negative.message, negative);
    }
    if (response.status === 413 && options.fileSize) {
      throw new PortfolioClientError('file-size', ru.fileSize);
    }
    if (response.status === 409) {
      const conflict = conflicts[options.conflict ?? 'duplicate'];
      throw new PortfolioClientError(conflict.kind, conflict.message);
    }
    if (response.status === 410) {
      throw new PortfolioClientError('expired-invite', ru.expiredInvite);
    }
    if (response.status === 401 && options.confirmUnauthorized) {
      throw new PortfolioClientError('confirm-error', ru.confirmError);
    }
    if (response.status === 429) {
      throw new PortfolioClientError('too-many', ru.tooMany);
    }
    if (response.status === 400) {
      throw new PortfolioClientError('bad-data', ru.badData);
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw new PortfolioClientError('denied', ru.denied);
    }
    if (!response.ok) {
      throw new PortfolioClientError('connection', ru.connectionError);
    }
    void syncOfflineCache();
    void syncOfflineOutbox();
    if (response.status === 204) return undefined as T;
    if (!options.schema) return undefined as T;
    const payload: unknown = await response.json();
    return options.schema.parse(payload);
  }

  return {
    workspace: (date: string, today: string) => {
      const read: OfflineReadRequest = { kind: 'workspace', date, today };
      return request<WorkspaceData>({
        capability: 'workspace',
        path: offlineReadPath(read),
        schema: workspaceDataSchema,
        offline: readRoute(read),
      });
    },

    projection: (portfolioId: string, date: string, today: string) => {
      const read: OfflineReadRequest = { kind: 'projection', portfolioId, date, today };
      return request<Portfolio>({
        capability: 'projection',
        path: offlineReadPath(read),
        schema: portfolioPresentSchema,
        offline: readRoute(read),
      });
    },

    accountBalance: (portfolioId: string, accountId: string, date: string) => {
      const read: OfflineReadRequest = { kind: 'accountBalance', portfolioId, accountId, date };
      return request<AccountBalance>({
        capability: 'accountBalance',
        path: offlineReadPath(read),
        schema: accountBalanceResponseSchema,
        offline: readRoute(read),
      });
    },

    createPortfolio: (input: object) =>
      request<Portfolio>({
        capability: 'createPortfolio',
        path: '',
        body: input,
        schema: portfolioPresentSchema,
        offline: onlineOnly,
      }),

    updatePortfolio: (portfolioId: string, input: object) =>
      request<Portfolio>({
        capability: 'updatePortfolio',
        path: '/' + encode(portfolioId) + '/settings',
        body: input,
        schema: portfolioPresentSchema,
        offline: onlineOnly,
      }),

    saveCategory: (portfolioId: string, categoryId: string | undefined, input: object) =>
      request<void>({
        capability: 'saveCategory',
        path: '/' + encode(portfolioId) + '/categories' + (categoryId ? '/' + encode(categoryId) : ''),
        body: input,
        schema: null,
        offline: onlineOnly,
      }),

    saveAccount: (portfolioId: string, accountId: string | undefined, input: object) =>
      request<void>({
        capability: 'saveAccount',
        path: '/' + encode(portfolioId) + '/accounts' + (accountId ? '/' + encode(accountId) : ''),
        body: input,
        schema: null,
        offline: onlineOnly,
      }),

    saveAccountType: (portfolioId: string, typeId: string | undefined, input: object) =>
      request<void>({
        capability: 'saveAccountType',
        path: '/' + encode(portfolioId) + '/types' + (typeId ? '/' + encode(typeId) : ''),
        body: input,
        schema: null,
        offline: onlineOnly,
      }),

    reconcileAccount: (portfolioId: string, accountId: string, input: object) =>
      request<{ id: string }>({
        capability: 'reconcileAccount',
        path: '/' + encode(portfolioId) + '/accounts/' + encode(accountId) + '/reconcile',
        body: input,
        schema: idResponse,
        conflict: 'reconcile',
        offline: onlineOnly,
      }),

    archiveAccount: (portfolioId: string, accountId: string, input: object) =>
      request<void>({
        capability: 'archiveAccount',
        path: '/' + encode(portfolioId) + '/accounts/' + encode(accountId) + '/archive',
        body: input,
        schema: null,
        conflict: 'archive',
        offline: onlineOnly,
      }),

    intro: (body: IntroInput) =>
      request<void>({ capability: 'intro', path: '/intro', body, schema: null, offline: onlineOnly }),
    skipOnboarding: () =>
      request<void>({ capability: 'skipOnboarding', path: '/skip', body: {}, schema: null, offline: onlineOnly }),

    selectPortfolios: (ids: string[] | undefined) =>
      request<void>({
        capability: 'selectPortfolios',
        path: '/selection',
        body: { ids },
        schema: null,
        offline: onlineOnly,
      }),

    changeLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'changeLifecycle',
        path: '/' + encode(portfolioId) + '/lifecycle',
        body: input,
        schema: null,
        confirmUnauthorized: true,
        offline: onlineOnly,
      }),

    createTransfer: (input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'transfer.create',
        input: input as Record<string, unknown>,
      };
      return request<{ group: string }>({
        capability: 'createTransfer',
        path: offlineCommandPath(command),
        body: input,
        schema: groupResponse,
        conflict: 'operation',
        offline: commandRoute(command),
      });
    },

    confirmTransfer: (groupId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'transfer.confirm',
        groupId,
        input: input as Record<string, unknown>,
      };
      return request<void>({
        capability: 'confirmTransfer',
        path: offlineCommandPath(command),
        body: input,
        schema: null,
        conflict: 'operation',
        offline: commandRoute(command),
      });
    },

    createOperation: (portfolioId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.create',
        portfolioId,
        input: input as Record<string, unknown>,
      };
      return request<{ id: string }>({
        capability: 'createOperation',
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        offline: commandRoute(command),
      });
    },

    confirmOperation: (portfolioId: string, operationId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.confirm',
        portfolioId,
        operationId,
        input: input as Record<string, unknown>,
      };
      return request<{ id: string }>({
        capability: 'confirmOperation',
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        offline: commandRoute(command),
      });
    },

    cancelOperation: (portfolioId: string, operationId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.cancel',
        portfolioId,
        operationId,
        input: input as Record<string, unknown>,
      };
      return request<void>({
        capability: 'cancelOperation',
        path: offlineCommandPath(command),
        body: input,
        schema: null,
        conflict: 'operation',
        offline: commandRoute(command),
      });
    },

    refundOperation: (portfolioId: string, operationId: string, input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'operation.refund',
        portfolioId,
        operationId,
        input: input as Record<string, unknown>,
      };
      return request<{ id: string }>({
        capability: 'refundOperation',
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        offline: commandRoute(command),
      });
    },

    orderOperations: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'orderOperations',
        path: '/' + encode(portfolioId) + '/operations/order',
        body: input,
        schema: null,
        conflict: 'operation',
        offline: onlineOnly,
      }),

    batchOperations: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'batchOperations',
        path: '/' + encode(portfolioId) + '/operations/batch',
        body: input,
        schema: null,
        timeoutMs: 25000,
        conflict: 'operation',
        offline: onlineOnly,
      }),

    saveTemplate: (portfolioId: string, operationId: string, input: object) =>
      request<{ id: string }>({
        capability: 'saveTemplate',
        path: '/' + encode(portfolioId) + '/operations/' + encode(operationId) + '/template',
        body: input,
        schema: idResponse,
        conflict: 'template',
        offline: onlineOnly,
      }),

    removeTemplate: (portfolioId: string, templateId: string) =>
      request<void>({
        capability: 'removeTemplate',
        path: '/' + encode(portfolioId) + '/operations/templates/' + encode(templateId) + '/remove',
        body: {},
        schema: null,
        conflict: 'operation',
        offline: onlineOnly,
      }),

    previewCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditPreview>({
        capability: 'previewCredit',
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId) + '/preview',
        body: input,
        schema: creditPreviewSchema,
        conflict: 'card',
        offline: onlineOnly,
      }),
    saveCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport>({
        capability: 'saveCredit',
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId),
        body: input,
        schema: creditReportSchema,
        conflict: 'card',
        offline: onlineOnly,
      }),

    reconcileCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport | StatementComparison>({
        capability: 'reconcileCredit',
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId) + '/statement',
        body: input,
        schema: creditStatementResponseSchema,
        conflict: 'card',
        offline: onlineOnly,
      }),

    spendCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditSpendResponse>({
        capability: 'spendCredit',
        path: '/' + encode(portfolioId) + '/credit/' + encode(cardId) + '/spend',
        body: input,
        schema: creditSpendResponseSchema,
        conflict: 'card',
        offline: onlineOnly,
      }),

    previewSeries: (portfolioId: string, schedule: object) =>
      request<Occurrence[]>({
        capability: 'previewSeries',
        path: '/' + encode(portfolioId) + '/series/preview',
        body: { schedule },
        schema: occurrenceListSchema,
        offline: onlineOnly,
      }),

    createSeries: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        capability: 'createSeries',
        path: '/' + encode(portfolioId) + '/series',
        body: input,
        schema: idResponse,
        conflict: 'series',
        offline: onlineOnly,
      }),

    changeSeries: (portfolioId: string, seriesId: string, input: object) =>
      request<{ revision: number }>({
        capability: 'changeSeries',
        path: '/' + encode(portfolioId) + '/series/' + encode(seriesId) + '/change',
        body: input,
        schema: revisionResponse,
        conflict: 'series',
        offline: onlineOnly,
      }),

    applyCalendar: (portfolioId: string, action: string) =>
      request<{ ok: boolean }>({
        capability: 'applyCalendar',
        path: '/' + encode(portfolioId) + '/calendar',
        body: { action },
        schema: okResponse,
        offline: onlineOnly,
      }),

    previewMove: (portfolioId: string, input: object) =>
      request<MovePreview>({
        capability: 'previewMove',
        path: '/' + encode(portfolioId) + '/calendar/move',
        body: input,
        schema: movePreviewSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
        offline: onlineOnly,
      }),

    confirmMove: (portfolioId: string, input: object) =>
      request<{ undo: string }>({
        capability: 'confirmMove',
        path: '/' + encode(portfolioId) + '/calendar/move',
        body: input,
        schema: undoResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
        offline: onlineOnly,
      }),

    undoMove: (portfolioId: string, operationId: string, undo: string) =>
      request<{ restored: boolean }>({
        capability: 'undoMove',
        path: '/' + encode(portfolioId) + '/calendar/move',
        body: { id: operationId, undo },
        schema: restoredResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
        offline: onlineOnly,
      }),

    history: (portfolioId: string) =>
      request<HistoryRow[]>({
        capability: 'history',
        path: '/' + encode(portfolioId) + '/operations/history',
        schema: historyRowListSchema,
        offline: onlineOnly,
      }),

    operationsLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'operationsLifecycle',
        path: '/' + encode(portfolioId) + '/operations/lifecycle',
        body: input,
        schema: null,
        conflict: 'history',
        confirmUnauthorized: true,
        offline: onlineOnly,
      }),

    importPreview: (portfolioId: string, input: object) =>
      request<{ token: string; duplicates: number[] }>({
        capability: 'importPreview',
        path: '/' + encode(portfolioId) + '/operations/import',
        body: input,
        schema: importPreviewResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
        offline: onlineOnly,
      }),

    importConfirm: (portfolioId: string, input: object) =>
      request<{ created: number }>({
        capability: 'importConfirm',
        path: '/' + encode(portfolioId) + '/operations/import',
        body: input,
        schema: importConfirmResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
        offline: onlineOnly,
      }),

    exportOperations: (input: object) =>
      request<ExportRow[]>({
        capability: 'exportOperations',
        path: '/exchange/export',
        body: input,
        schema: exportRowListSchema,
        timeoutMs: 25000,
        offline: onlineOnly,
      }),

    listGoals: (portfolioId: string, today: string) =>
      request<GoalView[]>({
        capability: 'listGoals',
        path: '/' + encode(portfolioId) + '/goals' + query({ today }),
        schema: goalViewListSchema,
        offline: onlineOnly,
      }),

    saveGoal: (portfolioId: string, goalId: string | undefined, input: object) =>
      request<PlanGoal>({
        capability: 'saveGoal',
        path: '/' + encode(portfolioId) + '/goals' + (goalId ? '/' + encode(goalId) : ''),
        body: input,
        schema: planGoalSchema,
        offline: onlineOnly,
      }),

    removeGoal: (portfolioId: string, goalId: string) =>
      request<void>({
        capability: 'removeGoal',
        path: '/' + encode(portfolioId) + '/goals/' + encode(goalId) + '/remove',
        body: {},
        schema: null,
        offline: onlineOnly,
      }),

    saveEnvelope: (portfolioId: string, input: object) =>
      request<Envelope>({
        capability: 'saveEnvelope',
        path: '/' + encode(portfolioId) + '/envelopes',
        body: input,
        schema: envelopeSchema,
        offline: onlineOnly,
      }),

    removeEnvelope: (portfolioId: string, envelopeId: string) =>
      request<void>({
        capability: 'removeEnvelope',
        path: '/' + encode(portfolioId) + '/envelopes/' + encode(envelopeId) + '/remove',
        body: {},
        schema: null,
        offline: onlineOnly,
      }),

    listSnapshots: (portfolioId: string) =>
      request<PlanSnapshot[]>({
        capability: 'listSnapshots',
        path: '/' + encode(portfolioId) + '/snapshots',
        schema: snapshotListSchema,
        offline: onlineOnly,
      }),

    createSnapshot: (portfolioId: string, input: object) =>
      request<PlanSnapshot>({
        capability: 'createSnapshot',
        path: '/' + encode(portfolioId) + '/snapshots',
        body: input,
        schema: planSnapshotSchema,
        offline: onlineOnly,
      }),

    removeSnapshot: (portfolioId: string, snapshotId: string) =>
      request<void>({
        capability: 'removeSnapshot',
        path: '/' + encode(portfolioId) + '/snapshots/' + encode(snapshotId) + '/remove',
        body: {},
        schema: null,
        offline: onlineOnly,
      }),

    compareSnapshot: (portfolioId: string, snapshotId: string, today: string, horizon: string) =>
      request<SnapshotCompare>({
        capability: 'compareSnapshot',
        path:
          '/' + encode(portfolioId) + '/snapshots/' + encode(snapshotId) + '/compare' + query({ today, horizon }),
        schema: snapshotCompareSchema,
        offline: onlineOnly,
      }),

    previewDebts: (portfolioId: string, body: DebtInput) =>
      request<DebtReview>({
        capability: 'previewDebts',
        path: '/' + encode(portfolioId) + '/debt-strategies/preview',
        body,
        schema: debtReviewSchema,
        conflict: 'operation',
        offline: onlineOnly,
      }),
    applyDebts: (portfolioId: string, body: DebtApply) =>
      request<void>({
        capability: 'applyDebts',
        path: '/' + encode(portfolioId) + '/debt-strategies/apply',
        body,
        schema: null,
        conflict: 'operation',
        offline: onlineOnly,
      }),
    previewPrepayment: (portfolioId: string, id: string, body: Prepayment) =>
      request<PrepaymentReview>({
        capability: 'previewPrepayment',
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/prepayment/preview',
        body,
        schema: prepaymentReviewSchema,
        conflict: 'operation',
        offline: onlineOnly,
      }),
    applyPrepayment: (portfolioId: string, id: string, body: PrepaymentApply) =>
      request<void>({
        capability: 'applyPrepayment',
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/prepayment/apply',
        body,
        schema: null,
        conflict: 'operation',
        offline: onlineOnly,
      }),
    loanPlan: (portfolioId: string, id: string) => {
      const read: OfflineReadRequest = { kind: 'loanPlan', portfolioId, accountId: id };
      return request<LoanPlanView>({
        capability: 'loanPlan',
        path: offlineReadPath(read),
        schema: loanPlanSchema,
        offline: readRoute(read),
      });
    },
    previewLoan: (portfolioId: string, id: string, body: LoanProposal) =>
      request<LoanImpact>({
        capability: 'previewLoan',
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/preview',
        body,
        schema: loanImpactSchema,
        conflict: 'operation',
        offline: onlineOnly,
      }),
    applyLoan: (portfolioId: string, id: string, body: LoanProposal & { token: string }) =>
      request<void>({
        capability: 'applyLoan',
        path: '/' + encode(portfolioId) + '/loans/' + encode(id) + '/apply',
        body,
        schema: null,
        conflict: 'operation',
        offline: onlineOnly,
      }),
    listScenarios: (portfolioId: string) =>
      request<PlanScenario[]>({
        capability: 'listScenarios',
        path: '/' + encode(portfolioId) + '/scenarios',
        schema: scenarioListSchema,
        offline: onlineOnly,
      }),

    saveScenario: (portfolioId: string, scenarioId: string | undefined, input: object) =>
      request<PlanScenario>({
        capability: 'saveScenario',
        path: '/' + encode(portfolioId) + '/scenarios' + (scenarioId ? '/' + encode(scenarioId) : ''),
        body: input,
        schema: planScenarioSchema,
        offline: onlineOnly,
      }),

    removeScenario: (portfolioId: string, scenarioId: string) =>
      request<void>({
        capability: 'removeScenario',
        path: '/' + encode(portfolioId) + '/scenarios/' + encode(scenarioId) + '/remove',
        body: {},
        schema: null,
        offline: onlineOnly,
      }),

    compareScenario: (portfolioId: string, scenarioId: string, today: string, horizon: string) =>
      request<ScenarioCompare>({
        capability: 'compareScenario',
        path:
          '/' + encode(portfolioId) + '/scenarios/' + encode(scenarioId) + '/compare' + query({ today, horizon }),
        schema: scenarioCompareSchema,
        offline: onlineOnly,
      }),

    acceptInvitation: (token: string) =>
      request<{ portfolioId: string }>({
        capability: 'acceptInvitation',
        path: '/accept',
        body: { token },
        schema: acceptResponse,
        conflict: 'accept',
        offline: onlineOnly,
      }),

    createInvitation: (portfolioId: string, input: object) =>
      request<{ token: string; expiresAt: string }>({
        capability: 'createInvitation',
        path: '/' + encode(portfolioId) + '/invitations',
        body: input,
        schema: invitationResponse,
        offline: onlineOnly,
      }),

    revokeInvitations: (portfolioId: string) =>
      request<void>({
        capability: 'revokeInvitations',
        path: '/' + encode(portfolioId) + '/revoke-invitations',
        body: {},
        schema: null,
        offline: onlineOnly,
      }),

    leavePortfolio: (portfolioId: string) =>
      request<void>({
        capability: 'leavePortfolio',
        path: '/' + encode(portfolioId) + '/leave',
        body: {},
        schema: null,
        offline: onlineOnly,
      }),

    changeMember: (portfolioId: string, memberId: string, input: object) =>
      request<void>({
        capability: 'changeMember',
        path: '/' + encode(portfolioId) + '/members/' + encode(memberId),
        body: input,
        schema: null,
        confirmUnauthorized: true,
        offline: onlineOnly,
      }),

    forecast: (input: { metric: string; months?: number; start: string; today: string; portfolio?: string }) => {
      const read: OfflineReadRequest = {
        kind: 'forecast',
        input: {
          metric: input.metric,
          months: input.months,
          start: input.start,
          today: input.today,
          portfolio: input.portfolio,
        },
      };
      return request<ProjectionDay[]>({
        capability: 'forecast',
        path: offlineReadPath(read),
        schema: detailedProjectionDayListSchema,
        offline: readRoute(read),
      });
    },

    analytics: (input: { from: string; to: string; today: string; portfolio?: string }) => {
      const read: OfflineReadRequest = {
        kind: 'analytics',
        input: { from: input.from, to: input.to, today: input.today, portfolio: input.portfolio },
      };
      return request<AnalyticsReport>({
        capability: 'analytics',
        path: offlineReadPath(read),
        schema: analyticsReportSchema,
        offline: readRoute(read),
      });
    },

    spending: (today: string, through: string) => {
      const read: OfflineReadRequest = { kind: 'spending', today, through };
      return request<SpendingResult>({
        capability: 'spending',
        path: offlineReadPath(read),
        schema: spendingResponseSchema,
        offline: readRoute(read),
      });
    },

    portfolioSpending: (portfolioId: string, today: string, through: string, before?: string) => {
      const read: OfflineReadRequest = {
        kind: 'portfolioSpending',
        portfolioId,
        today,
        through,
        before,
      };
      return request<PortfolioSpendingResult>({
        capability: 'portfolioSpending',
        path: offlineReadPath(read),
        schema: portfolioSpendingResponseSchema,
        offline: readRoute(read),
      });
    },
  };
}

export const portfolioClient = createPortfolioClient();
export const portfolio = portfolioClient;
