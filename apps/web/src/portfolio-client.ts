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
  familyContributionMonthSchema,
  familyLinkSchema,
  familyPledgeSchema,
  goalScheduleApplyResponseSchema,
  goalScheduleResponseSchema,
  goalViewListSchema,
  groupResponse,
  historyRowListSchema,
  idResponse,
  importConfirmResponseSchema,
  importPreviewResponseSchema,
  importRuleListSchema,
  importRuleSchema,
  type ImportConfirmResponse,
  type ImportPreviewResponse,
  type ImportRule,
  invitationResponse,
  movePreviewSchema,
  gapRepairResultSchema,
  gapRepairApplyResponseSchema,
  occurrenceListSchema,
  okResponse,
  planGoalSchema,
  planScenarioSchema,
  planSnapshotSchema,
  portfolioPresentSchema,
  portfolioSpendingResponseSchema,
  portfolioRouteMount,
  purchaseCheckResponseSchema,
  restoredResponseSchema,
  revisionResponse,
  routeAddress,
  scenarioCompareSchema,
  scenarioListSchema,
  scenarioTemplatePreviewSchema,
  snapshotCompareSchema,
  snapshotListSchema,
  spendingResponseSchema,
  subscriptionAcceptResponseSchema,
  subscriptionListSchema,
  type SubscriptionAcceptResponse,
  type SubscriptionList,
  undoResponseSchema,
  workspaceDataSchema,
  type AnalyticsReport,
  type AccountBalance,
  type CreditReport,
  type Envelope,
  type ExportRow,
  type FamilyContributionMonth,
  type FamilyLink,
  type FamilyPledge,
  type GoalScheduleApplyResponse,
  type GoalScheduleResponse,
  type GoalView,
  type HistoryRow,
  type MovePreview,
  type GapRepairResult,
  type GapRepairApplyResponse,
  type Occurrence,
  type PlanGoal,
  type PlanScenario,
  type PlanSnapshot,
  type Portfolio,
  type PortfolioSpendingResult,
  type ProjectionDay,
  type PurchaseCheckResponse,
  type ScenarioCompare,
  type ScenarioTemplatePreview,
  type ScenarioTemplatePreviewInput,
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
    readonly conflictRows?: number[],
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
  idempotencyKey?: string;
  offline: OfflineRoute;
};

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
      url: portfolioRouteMount + options.path,
      headers:
        options.body === undefined
          ? {}
          : {
              'Content-Type': 'application/json',
              ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
            },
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
      const payload: unknown = await response.json().catch(() => undefined);
      const rows =
        payload && typeof payload === 'object' && Array.isArray((payload as { rows?: unknown }).rows)
          ? (payload as { rows: unknown[] }).rows.filter((value): value is number => typeof value === 'number')
          : undefined;
      throw new PortfolioClientError(conflict.kind, conflict.message, undefined, rows?.length ? rows : undefined);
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
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: workspaceDataSchema,
      });
    },

    projection: (portfolioId: string, date: string, today: string) => {
      const read: OfflineReadRequest = { kind: 'projection', portfolioId, date, today };
      return request<Portfolio>({
        capability: 'projection',
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: portfolioPresentSchema,
      });
    },

    accountBalance: (portfolioId: string, accountId: string, date: string) => {
      const read: OfflineReadRequest = { kind: 'accountBalance', portfolioId, accountId, date };
      return request<AccountBalance>({
        capability: 'accountBalance',
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: accountBalanceResponseSchema,
      });
    },

    createPortfolio: (input: object) =>
      request<Portfolio>({
        capability: 'createPortfolio',
        offline: onlineOnly,
        path: routeAddress('portfolios.create', { relativeTo: portfolioRouteMount }),
        body: input,
        schema: portfolioPresentSchema,
      }),

    updatePortfolio: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'updatePortfolio',
        offline: onlineOnly,
        path: routeAddress('portfolios.settings.save', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
      }),

    saveCategory: (portfolioId: string, categoryId: string | undefined, input: object) =>
      request<void>({
        capability: 'saveCategory',
        offline: onlineOnly,
        path: categoryId
          ? routeAddress('portfolios.categories.item.save', {
              params: { id: portfolioId, category: categoryId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('portfolios.categories.save', {
              params: { id: portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: null,
      }),

    saveAccount: (portfolioId: string, accountId: string | undefined, input: object) =>
      request<void>({
        capability: 'saveAccount',
        offline: onlineOnly,
        path: accountId
          ? routeAddress('portfolios.accounts.item.save', {
              params: { portfolioId, id: accountId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('portfolios.accounts.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: null,
      }),

    saveAccountType: (portfolioId: string, typeId: string | undefined, input: object) =>
      request<void>({
        capability: 'saveAccountType',
        offline: onlineOnly,
        path: typeId
          ? routeAddress('portfolios.types.item.save', {
              params: { portfolioId, id: typeId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('portfolios.types.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: null,
      }),

    reconcileAccount: (portfolioId: string, accountId: string, input: object) =>
      request<{ id: string }>({
        capability: 'reconcileAccount',
        offline: onlineOnly,
        path: routeAddress('accounts.reconcile', {
          params: { portfolioId, id: accountId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'reconcile',
      }),

    archiveAccount: (portfolioId: string, accountId: string, input: object) =>
      request<void>({
        capability: 'archiveAccount',
        offline: onlineOnly,
        path: routeAddress('accounts.archive', {
          params: { portfolioId, id: accountId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'archive',
      }),

    intro: (body: IntroInput) =>
      request<void>({
        capability: 'intro',
        offline: onlineOnly,
        path: routeAddress('portfolios.intro', { relativeTo: portfolioRouteMount }),
        body,
        schema: null,
      }),
    skipOnboarding: () =>
      request<void>({
        capability: 'skipOnboarding',
        offline: onlineOnly,
        path: routeAddress('portfolios.skip', { relativeTo: portfolioRouteMount }),
        body: {},
        schema: null,
      }),

    selectPortfolios: (ids: string[] | undefined) =>
      request<void>({
        capability: 'selectPortfolios',
        offline: onlineOnly,
        path: routeAddress('portfolios.selection.save', { relativeTo: portfolioRouteMount }),
        body: { ids },
        schema: null,
      }),

    changeLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'changeLifecycle',
        offline: onlineOnly,
        path: routeAddress('portfolios.lifecycle', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        confirmUnauthorized: true,
      }),

    createTransfer: (input: object) => {
      const command: OfflineCommandRequest = {
        kind: 'transfer.create',
        input: input as Record<string, unknown>,
      };
      return request<{ group: string }>({
        capability: 'createTransfer',
        offline: commandRoute(command),
        path: offlineCommandPath(command),
        body: input,
        schema: groupResponse,
        conflict: 'operation',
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
        offline: commandRoute(command),
        path: offlineCommandPath(command),
        body: input,
        schema: null,
        conflict: 'operation',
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
        offline: commandRoute(command),
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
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
        offline: commandRoute(command),
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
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
        offline: commandRoute(command),
        path: offlineCommandPath(command),
        body: input,
        schema: null,
        conflict: 'operation',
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
        offline: commandRoute(command),
        path: offlineCommandPath(command),
        body: input,
        schema: idResponse,
        conflict: 'operation',
      });
    },

    setOperationPayer: (portfolioId: string, operationId: string, input: object) =>
      request<void>({
        capability: 'setOperationPayer',
        offline: onlineOnly,
        path: routeAddress('operations.payer', {
          params: { portfolioId, id: operationId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'operation',
      }),

    orderOperations: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'orderOperations',
        offline: onlineOnly,
        path: routeAddress('operations.order', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'operation',
      }),

    batchOperations: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'batchOperations',
        offline: onlineOnly,
        path: routeAddress('operations.batch', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        timeoutMs: 25000,
        conflict: 'operation',
      }),

    saveTemplate: (portfolioId: string, operationId: string, input: object) =>
      request<{ id: string }>({
        capability: 'saveTemplate',
        offline: onlineOnly,
        path: routeAddress('operations.templates.save', {
          params: { portfolioId, id: operationId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'template',
      }),

    removeTemplate: (portfolioId: string, templateId: string) =>
      request<void>({
        capability: 'removeTemplate',
        offline: onlineOnly,
        path: routeAddress('operations.templates.remove', {
          params: { portfolioId, id: templateId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
        conflict: 'operation',
      }),

    previewCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditPreview>({
        capability: 'previewCredit',
        offline: onlineOnly,
        path: routeAddress('credit.preview', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditPreviewSchema,
        conflict: 'card',
      }),
    saveCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport>({
        capability: 'saveCredit',
        offline: onlineOnly,
        path: routeAddress('credit.save', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditReportSchema,
        conflict: 'card',
      }),

    reconcileCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditReport | StatementComparison>({
        capability: 'reconcileCredit',
        offline: onlineOnly,
        path: routeAddress('credit.statement', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditStatementResponseSchema,
        conflict: 'card',
      }),

    spendCredit: (portfolioId: string, cardId: string, input: object) =>
      request<CreditSpendResponse>({
        capability: 'spendCredit',
        offline: onlineOnly,
        path: routeAddress('credit.spend', {
          params: { portfolioId, id: cardId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: creditSpendResponseSchema,
        conflict: 'card',
      }),

    previewSeries: (portfolioId: string, schedule: object) =>
      request<Occurrence[]>({
        capability: 'previewSeries',
        offline: onlineOnly,
        path: routeAddress('series.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { schedule },
        schema: occurrenceListSchema,
      }),

    createSeries: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        capability: 'createSeries',
        offline: onlineOnly,
        path: routeAddress('series.create', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'series',
      }),

    changeSeries: (portfolioId: string, seriesId: string, input: object) =>
      request<{ revision: number }>({
        capability: 'changeSeries',
        offline: onlineOnly,
        path: routeAddress('series.change', {
          params: { portfolioId, id: seriesId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: revisionResponse,
        conflict: 'series',
      }),

    listSubscriptions: (portfolioId: string) =>
      request<SubscriptionList>({
        capability: 'listSubscriptions',
        offline: onlineOnly,
        path: routeAddress('subscriptions.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: subscriptionListSchema,
      }),

    acceptSubscription: (portfolioId: string, key: string) =>
      request<SubscriptionAcceptResponse>({
        capability: 'acceptSubscription',
        offline: onlineOnly,
        path: routeAddress('subscriptions.accept', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { key },
        schema: subscriptionAcceptResponseSchema,
        conflict: 'series',
      }),

    dismissSubscription: (portfolioId: string, key: string) =>
      request<void>({
        capability: 'dismissSubscription',
        offline: onlineOnly,
        path: routeAddress('subscriptions.dismiss', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { key },
        schema: null,
        conflict: 'series',
      }),

    restoreSubscription: (portfolioId: string, key: string) =>
      request<void>({
        capability: 'restoreSubscription',
        offline: onlineOnly,
        path: routeAddress('subscriptions.restore', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { key },
        schema: null,
        conflict: 'series',
      }),

    applyCalendar: (portfolioId: string, action: string) =>
      request<{ ok: boolean }>({
        capability: 'applyCalendar',
        offline: onlineOnly,
        path: routeAddress('calendar.apply', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { action },
        schema: okResponse,
      }),

    previewMove: (portfolioId: string, input: object) =>
      request<MovePreview>({
        capability: 'previewMove',
        offline: onlineOnly,
        path: routeAddress('calendar.move', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: movePreviewSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    confirmMove: (portfolioId: string, input: object) =>
      request<{ undo: string }>({
        capability: 'confirmMove',
        offline: onlineOnly,
        path: routeAddress('calendar.move', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: undoResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    previewGapRepair: (portfolioId: string, input: object) =>
      request<GapRepairResult>({
        capability: 'previewGapRepair',
        offline: onlineOnly,
        path: routeAddress('calendar.gapRepair.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: gapRepairResultSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    applyGapRepair: (portfolioId: string, input: object) =>
      request<GapRepairApplyResponse>({
        capability: 'applyGapRepair',
        offline: onlineOnly,
        path: routeAddress('calendar.gapRepair.apply', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: gapRepairApplyResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    undoMove: (portfolioId: string, operationId: string, undo: string) =>
      request<{ restored: boolean }>({
        capability: 'undoMove',
        offline: onlineOnly,
        path: routeAddress('calendar.move', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { id: operationId, undo },
        schema: restoredResponseSchema,
        timeoutMs: 25000,
        conflict: 'calendar',
      }),

    history: (portfolioId: string) =>
      request<HistoryRow[]>({
        capability: 'history',
        offline: onlineOnly,
        path: routeAddress('operations.history', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: historyRowListSchema,
      }),

    operationsLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        capability: 'operationsLifecycle',
        offline: onlineOnly,
        path: routeAddress('operations.lifecycle', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'history',
        confirmUnauthorized: true,
      }),

    importPreview: (portfolioId: string, input: object) =>
      request<ImportPreviewResponse>({
        capability: 'importPreview',
        offline: onlineOnly,
        path: routeAddress('portfolios.operations.import', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: importPreviewResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
      }),

    importConfirm: (portfolioId: string, input: object) =>
      request<ImportConfirmResponse>({
        capability: 'importConfirm',
        offline: onlineOnly,
        path: routeAddress('portfolios.operations.import', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: importConfirmResponseSchema,
        timeoutMs: 25000,
        conflict: 'file-stale',
        fileSize: true,
      }),

    exportOperations: (input: object) =>
      request<ExportRow[]>({
        capability: 'exportOperations',
        offline: onlineOnly,
        path: routeAddress('portfolios.exchange.export', { relativeTo: portfolioRouteMount }),
        body: input,
        schema: exportRowListSchema,
        timeoutMs: 25000,
      }),

    listImportRules: (portfolioId: string) =>
      request<ImportRule[]>({
        capability: 'listImportRules',
        offline: onlineOnly,
        path: routeAddress('importRules.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: importRuleListSchema,
      }),

    saveImportRule: (portfolioId: string, ruleId: string | undefined, input: object) =>
      request<ImportRule>({
        capability: 'saveImportRule',
        offline: onlineOnly,
        path: ruleId
          ? routeAddress('importRules.update', {
              params: { portfolioId, id: ruleId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('importRules.create', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: importRuleSchema,
      }),

    orderImportRules: (portfolioId: string, ids: string[]) =>
      request<ImportRule[]>({
        capability: 'orderImportRules',
        offline: onlineOnly,
        path: routeAddress('importRules.order', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { ids },
        schema: importRuleListSchema,
      }),

    removeImportRule: (portfolioId: string, ruleId: string) =>
      request<void>({
        capability: 'removeImportRule',
        offline: onlineOnly,
        path: routeAddress('importRules.remove', {
          params: { portfolioId, id: ruleId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listFamilyContributions: (portfolioId: string, month: string) =>
      request<FamilyContributionMonth>({
        capability: 'listFamilyContributions',
        offline: onlineOnly,
        path: routeAddress('familyContributions.list', {
          params: { portfolioId },
          query: { month },
          relativeTo: portfolioRouteMount,
        }),
        schema: familyContributionMonthSchema,
      }),

    saveFamilyPledge: (portfolioId: string, input: object) =>
      request<FamilyPledge>({
        capability: 'saveFamilyPledge',
        offline: onlineOnly,
        path: routeAddress('familyContributions.pledge.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: familyPledgeSchema,
      }),

    removeFamilyPledge: (portfolioId: string, pledgeId: string) =>
      request<void>({
        capability: 'removeFamilyPledge',
        offline: onlineOnly,
        path: routeAddress('familyContributions.pledge.remove', {
          params: { portfolioId, id: pledgeId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    saveFamilyLink: (portfolioId: string, input: object) =>
      request<FamilyLink>({
        capability: 'saveFamilyLink',
        offline: onlineOnly,
        path: routeAddress('familyContributions.link.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: familyLinkSchema,
      }),

    removeFamilyLink: (portfolioId: string, linkId: string) =>
      request<void>({
        capability: 'removeFamilyLink',
        offline: onlineOnly,
        path: routeAddress('familyContributions.link.remove', {
          params: { portfolioId, id: linkId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listGoals: (portfolioId: string, today: string) =>
      request<GoalView[]>({
        capability: 'listGoals',
        offline: onlineOnly,
        path: routeAddress('goals.list', {
          params: { portfolioId },
          query: { today },
          relativeTo: portfolioRouteMount,
        }),
        schema: goalViewListSchema,
      }),

    saveGoal: (portfolioId: string, goalId: string | undefined, input: object) =>
      request<PlanGoal>({
        capability: 'saveGoal',
        offline: onlineOnly,
        path: goalId
          ? routeAddress('goals.item.save', {
              params: { portfolioId, id: goalId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('goals.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: planGoalSchema,
      }),

    removeGoal: (portfolioId: string, goalId: string) =>
      request<void>({
        capability: 'removeGoal',
        offline: onlineOnly,
        path: routeAddress('goals.remove', {
          params: { portfolioId, id: goalId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    previewGoalSchedule: (portfolioId: string, goalId: string, input: object) =>
      request<GoalScheduleResponse>({
        capability: 'previewGoalSchedule',
        offline: onlineOnly,
        path: routeAddress('goals.schedule.preview', {
          params: { portfolioId, id: goalId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: goalScheduleResponseSchema,
        conflict: 'operation',
      }),

    applyGoalSchedule: (portfolioId: string, goalId: string, input: object, idempotencyKey?: string) =>
      request<GoalScheduleApplyResponse>({
        capability: 'applyGoalSchedule',
        offline: onlineOnly,
        path: routeAddress('goals.schedule.apply', {
          params: { portfolioId, id: goalId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: goalScheduleApplyResponseSchema,
        conflict: 'operation',
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),

    saveEnvelope: (portfolioId: string, input: object) =>
      request<Envelope>({
        capability: 'saveEnvelope',
        offline: onlineOnly,
        path: routeAddress('envelopes.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: envelopeSchema,
      }),

    removeEnvelope: (portfolioId: string, envelopeId: string) =>
      request<void>({
        capability: 'removeEnvelope',
        offline: onlineOnly,
        path: routeAddress('envelopes.remove', {
          params: { portfolioId, id: envelopeId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listSnapshots: (portfolioId: string) =>
      request<PlanSnapshot[]>({
        capability: 'listSnapshots',
        offline: onlineOnly,
        path: routeAddress('snapshots.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: snapshotListSchema,
      }),

    createSnapshot: (portfolioId: string, input: object) =>
      request<PlanSnapshot>({
        capability: 'createSnapshot',
        offline: onlineOnly,
        path: routeAddress('snapshots.create', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: planSnapshotSchema,
      }),

    removeSnapshot: (portfolioId: string, snapshotId: string) =>
      request<void>({
        capability: 'removeSnapshot',
        offline: onlineOnly,
        path: routeAddress('snapshots.remove', {
          params: { portfolioId, id: snapshotId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    compareSnapshot: (portfolioId: string, snapshotId: string, today: string, horizon: string) =>
      request<SnapshotCompare>({
        capability: 'compareSnapshot',
        offline: onlineOnly,
        path: routeAddress('snapshots.compare', {
          params: { portfolioId, id: snapshotId },
          query: { today, horizon },
          relativeTo: portfolioRouteMount,
        }),
        schema: snapshotCompareSchema,
      }),

    previewDebts: (portfolioId: string, body: DebtInput) =>
      request<DebtReview>({
        capability: 'previewDebts',
        offline: onlineOnly,
        path: routeAddress('debtStrategies.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: debtReviewSchema,
        conflict: 'operation',
      }),
    applyDebts: (portfolioId: string, body: DebtApply) =>
      request<void>({
        capability: 'applyDebts',
        offline: onlineOnly,
        path: routeAddress('debtStrategies.apply', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    previewPrepayment: (portfolioId: string, id: string, body: Prepayment) =>
      request<PrepaymentReview>({
        capability: 'previewPrepayment',
        offline: onlineOnly,
        path: routeAddress('loans.prepayment.preview', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: prepaymentReviewSchema,
        conflict: 'operation',
      }),
    applyPrepayment: (portfolioId: string, id: string, body: PrepaymentApply) =>
      request<void>({
        capability: 'applyPrepayment',
        offline: onlineOnly,
        path: routeAddress('loans.prepayment.apply', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    loanPlan: (portfolioId: string, id: string) => {
      const read: OfflineReadRequest = { kind: 'loanPlan', portfolioId, accountId: id };
      return request<LoanPlanView>({
        capability: 'loanPlan',
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: loanPlanSchema,
      });
    },
    previewLoan: (portfolioId: string, id: string, body: LoanProposal) =>
      request<LoanImpact>({
        capability: 'previewLoan',
        offline: onlineOnly,
        path: routeAddress('loans.preview', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: loanImpactSchema,
        conflict: 'operation',
      }),
    applyLoan: (portfolioId: string, id: string, body: LoanProposal & { token: string }) =>
      request<void>({
        capability: 'applyLoan',
        offline: onlineOnly,
        path: routeAddress('loans.apply', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    listScenarios: (portfolioId: string) =>
      request<PlanScenario[]>({
        capability: 'listScenarios',
        offline: onlineOnly,
        path: routeAddress('scenarios.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: scenarioListSchema,
      }),

    saveScenario: (portfolioId: string, scenarioId: string | undefined, input: object) =>
      request<PlanScenario>({
        capability: 'saveScenario',
        offline: onlineOnly,
        path: scenarioId
          ? routeAddress('scenarios.item.save', {
              params: { portfolioId, id: scenarioId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('scenarios.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: planScenarioSchema,
      }),

    removeScenario: (portfolioId: string, scenarioId: string) =>
      request<void>({
        capability: 'removeScenario',
        offline: onlineOnly,
        path: routeAddress('scenarios.remove', {
          params: { portfolioId, id: scenarioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    compareScenario: (portfolioId: string, scenarioId: string, today: string, horizon: string) =>
      request<ScenarioCompare>({
        capability: 'compareScenario',
        offline: onlineOnly,
        path: routeAddress('scenarios.compare', {
          params: { portfolioId, id: scenarioId },
          query: { today, horizon },
          relativeTo: portfolioRouteMount,
        }),
        schema: scenarioCompareSchema,
      }),

    previewScenarioTemplate: (portfolioId: string, input: ScenarioTemplatePreviewInput) =>
      request<ScenarioTemplatePreview>({
        capability: 'previewScenarioTemplate',
        offline: onlineOnly,
        path: routeAddress('scenarios.template.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: scenarioTemplatePreviewSchema,
      }),

    acceptInvitation: (token: string) =>
      request<{ portfolioId: string }>({
        capability: 'acceptInvitation',
        offline: onlineOnly,
        path: routeAddress('portfolios.accept', { relativeTo: portfolioRouteMount }),
        body: { token },
        schema: acceptResponse,
        conflict: 'accept',
      }),

    createInvitation: (portfolioId: string, input: object) =>
      request<{ token: string; expiresAt: string }>({
        capability: 'createInvitation',
        offline: onlineOnly,
        path: routeAddress('portfolios.invitations.create', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: invitationResponse,
      }),

    revokeInvitations: (portfolioId: string) =>
      request<void>({
        capability: 'revokeInvitations',
        offline: onlineOnly,
        path: routeAddress('portfolios.invitations.revoke', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    leavePortfolio: (portfolioId: string) =>
      request<void>({
        capability: 'leavePortfolio',
        offline: onlineOnly,
        path: routeAddress('portfolios.leave', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    changeMember: (portfolioId: string, memberId: string, input: object) =>
      request<void>({
        capability: 'changeMember',
        offline: onlineOnly,
        path: routeAddress('portfolios.members.change', {
          params: { id: portfolioId, member: memberId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        confirmUnauthorized: true,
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
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: detailedProjectionDayListSchema,
      });
    },

    analytics: (input: { from: string; to: string; today: string; portfolio?: string }) => {
      const read: OfflineReadRequest = {
        kind: 'analytics',
        input: { from: input.from, to: input.to, today: input.today, portfolio: input.portfolio },
      };
      return request<AnalyticsReport>({
        capability: 'analytics',
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: analyticsReportSchema,
      });
    },

    spending: (today: string, through: string) => {
      const read: OfflineReadRequest = { kind: 'spending', today, through };
      return request<SpendingResult>({
        capability: 'spending',
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: spendingResponseSchema,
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
        offline: readRoute(read),
        path: offlineReadPath(read),
        schema: portfolioSpendingResponseSchema,
      });
    },

    purchaseCheck: (
      portfolioId: string,
      input: {
        today: string;
        through: string;
        price: string;
        accountId: string;
        categoryId?: string | null | undefined;
        date?: string | undefined;
        before?: string | undefined;
      },
    ) => {
      const read: OfflineReadRequest = {
        kind: 'purchaseCheck',
        portfolioId,
        today: input.today,
        through: input.through,
        price: input.price,
        accountId: input.accountId,
        categoryId: input.categoryId,
        date: input.date,
        before: input.before,
      };
      return request<PurchaseCheckResponse>({
        capability: 'purchaseCheck',
        offline: readRoute(read),
        path: routeAddress('portfolios.purchaseCheck', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: purchaseCheckResponseSchema,
      });
    },

    savePurchase: (portfolioId: string, input: object, idempotencyKey?: string) =>
      request<{ id: string }>({
        capability: 'savePurchase',
        offline: onlineOnly,
        path: routeAddress('operations.purchasePlan', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
        conflict: 'operation',
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),
  };
}

export const portfolioClient = createPortfolioClient();
export const portfolio = portfolioClient;
