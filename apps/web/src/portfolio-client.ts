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
  accountSchema,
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
  importProfileListSchema,
  importProfileSchema,
  importRuleListSchema,
  importRuleSchema,
  type ImportConfirmResponse,
  type ImportPreviewResponse,
  type ImportProfile,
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
  type Account,
  type AccountBalance,
  type CreditReport,
  type EnvelopeBatch,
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
import { offlineCapabilities } from './offline-capability';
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
  | 'session-expired'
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
  signal?: AbortSignal;
};

export type PortfolioTransportResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type PortfolioTransport = (request: PortfolioTransportRequest) => Promise<PortfolioTransportResponse>;

const activeRequests = new Set<AbortController>();
const sessionLossListeners = new Set<() => void>();

export function subscribeSessionLoss(listener: () => void): () => void {
  sessionLossListeners.add(listener);
  return () => {
    sessionLossListeners.delete(listener);
  };
}

export function abortPortfolioRequests(): void {
  for (const controller of activeRequests) controller.abort();
}

function notifySessionLoss(): void {
  for (const listener of [...sessionLossListeners]) listener();
}

export const fetchTransport: PortfolioTransport = (request) => {
  const timeout = AbortSignal.timeout(request.timeoutMs);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  return fetch(request.url, {
    method: request.method,
    headers: request.headers,
    ...(request.body !== undefined ? { body: request.body } : {}),
    signal,
  });
};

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

type RequestRoute =
  | { readonly offline: 'read'; readonly request: OfflineReadRequest }
  | { readonly offline: 'command'; readonly request: OfflineCommandRequest }
  | { readonly offline: 'online-only'; readonly path: string };

type RequestOptions<T> = RequestRoute & {
  method?: 'GET' | 'POST';
  schema: ResponseSchema<T> | null;
  body?: object;
  timeoutMs?: number;
  conflict?: ConflictKind;
  fileSize?: boolean;
  confirmUnauthorized?: boolean;
  idempotencyKey?: string;
};

export type PortfolioClient = ReturnType<typeof createPortfolioClient>;

type SessionCheck = 'valid' | 'invalid' | 'unknown';

export function createPortfolioClient(transport: PortfolioTransport = fetchTransport) {
  async function sessionState(signal: AbortSignal): Promise<SessionCheck> {
    try {
      const response = await transport({
        method: 'GET',
        url: '/api/auth/session',
        headers: {},
        timeoutMs: 5000,
        signal,
      });
      if (response.status === 401) return 'invalid';
      if (!response.ok) return 'unknown';
      const payload: unknown = await response.json().catch(() => undefined);
      if (typeof payload !== 'object' || payload === null || !('user' in payload)) return 'unknown';
      const user = (payload as { user?: unknown }).user;
      if (user === null) return 'invalid';
      return user === undefined ? 'unknown' : 'valid';
    } catch {
      return 'unknown';
    }
  }

  async function request<T>(options: RequestOptions<T>): Promise<T> {
    if (offlineRuntimeSnapshot()) {
      if (options.offline === 'online-only') {
        throw new PortfolioClientError('offline-unavailable', ru.offlineUnavailable);
      }
      const result =
        options.offline === 'command'
          ? await enqueueOfflineCommand(options.request)
          : offlineFinance(options.request);
      if (result === undefined) return undefined as T;
      return options.schema ? options.schema.parse(result) : (undefined as T);
    }
    const path =
      options.offline === 'command'
        ? offlineCommandPath(options.request)
        : options.offline === 'read'
          ? offlineReadPath(options.request)
          : options.path;
    const body = options.offline === 'command' ? options.request.input : options.body;
    const method = options.method ?? (body === undefined ? 'GET' : 'POST');
    const controller = new AbortController();
    activeRequests.add(controller);
    try {
      const response = await transport({
        method,
        url: portfolioRouteMount + path,
        headers:
          body === undefined
            ? {}
            : {
                'Content-Type': 'application/json',
                ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
              },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        timeoutMs: options.timeoutMs ?? 10000,
        signal: controller.signal,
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
        const session = await sessionState(controller.signal);
        if (session === 'invalid') {
          abortPortfolioRequests();
          notifySessionLoss();
          throw new PortfolioClientError('session-expired', ru.denied);
        }
        if (session === 'valid') throw new PortfolioClientError('confirm-error', ru.confirmError);
        throw new PortfolioClientError('connection', ru.connectionError);
      }
      if (response.status === 401) {
        abortPortfolioRequests();
        notifySessionLoss();
        throw new PortfolioClientError('session-expired', ru.denied);
      }
      if (response.status === 429) {
        throw new PortfolioClientError('too-many', ru.tooMany);
      }
      if (response.status === 400) {
        throw new PortfolioClientError('bad-data', ru.badData);
      }
      if (response.status === 403 || response.status === 404) {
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
    } finally {
      activeRequests.delete(controller);
    }
  }

  return {
    workspace: (date: string, today: string) =>
      request<WorkspaceData>({
        ...offlineCapabilities.workspace.route(date, today),
        schema: workspaceDataSchema,
      }),

    projection: (portfolioId: string, date: string, today: string) =>
      request<Portfolio>({
        ...offlineCapabilities.projection.route(portfolioId, date, today),
        schema: portfolioPresentSchema,
      }),

    accountBalance: (portfolioId: string, accountId: string, date: string) =>
      request<AccountBalance>({
        ...offlineCapabilities.accountBalance.route(portfolioId, accountId, date),
        schema: accountBalanceResponseSchema,
      }),

    createPortfolio: (input: object) =>
      request<Portfolio>({
        ...offlineCapabilities.createPortfolio,
        path: routeAddress('portfolios.create', { relativeTo: portfolioRouteMount }),
        body: input,
        schema: portfolioPresentSchema,
      }),

    updatePortfolio: (portfolioId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.updatePortfolio,
        path: routeAddress('portfolios.settings.save', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
      }),

    saveCategory: (portfolioId: string, categoryId: string | undefined, input: object) =>
      request<void>({
        ...offlineCapabilities.saveCategory,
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

    createAccount: (portfolioId: string, input: object) =>
      request<Account>({
        ...offlineCapabilities.saveAccount,
        path: routeAddress('portfolios.accounts.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: accountSchema,
      }),

    updateAccount: (portfolioId: string, accountId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.saveAccount,
        path: routeAddress('portfolios.accounts.item.save', {
          params: { portfolioId, id: accountId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
      }),

    saveAccount: (portfolioId: string, accountId: string | undefined, input: object) =>
      accountId
        ? request<void>({
            ...offlineCapabilities.saveAccount,
            path: routeAddress('portfolios.accounts.item.save', {
              params: { portfolioId, id: accountId },
              relativeTo: portfolioRouteMount,
            }),
            body: input,
            schema: null,
          })
        : request<Account>({
            ...offlineCapabilities.saveAccount,
            path: routeAddress('portfolios.accounts.save', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
            body: input,
            schema: accountSchema,
          }),

    saveAccountType: (portfolioId: string, typeId: string | undefined, input: object) =>
      request<void>({
        ...offlineCapabilities.saveAccountType,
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

    createBank: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        ...offlineCapabilities.createBank,
        path: routeAddress('portfolios.banks.create', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: idResponse,
      }),

    updateBank: (portfolioId: string, bankId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.updateBank,
        path: routeAddress('portfolios.banks.update', {
          params: { portfolioId, id: bankId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
      }),

    removeBank: (portfolioId: string, bankId: string) =>
      request<void>({
        ...offlineCapabilities.removeBank,
        path: routeAddress('portfolios.banks.remove', {
          params: { portfolioId, id: bankId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    reconcileAccount: (portfolioId: string, accountId: string, input: object) =>
      request<{ id: string }>({
        ...offlineCapabilities.reconcileAccount,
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
        ...offlineCapabilities.archiveAccount,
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
        ...offlineCapabilities.intro,
        path: routeAddress('portfolios.intro', { relativeTo: portfolioRouteMount }),
        body,
        schema: null,
      }),
    skipOnboarding: () =>
      request<void>({
        ...offlineCapabilities.skipOnboarding,
        path: routeAddress('portfolios.skip', { relativeTo: portfolioRouteMount }),
        body: {},
        schema: null,
      }),

    selectPortfolios: (ids: string[] | undefined) =>
      request<void>({
        ...offlineCapabilities.selectPortfolios,
        path: routeAddress('portfolios.selection.save', { relativeTo: portfolioRouteMount }),
        body: { ids },
        schema: null,
      }),

    changeLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.changeLifecycle,
        path: routeAddress('portfolios.lifecycle', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        confirmUnauthorized: true,
      }),

    createTransfer: (input: object) =>
      request<{ group: string }>({
        ...offlineCapabilities.createTransfer.route(input),
        schema: groupResponse,
        conflict: 'operation',
      }),

    confirmTransfer: (groupId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.confirmTransfer.route(groupId, input),
        schema: null,
        conflict: 'operation',
      }),

    createOperation: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        ...offlineCapabilities.createOperation.route(portfolioId, input),
        schema: idResponse,
        conflict: 'operation',
      }),

    confirmOperation: (portfolioId: string, operationId: string, input: object) =>
      request<{ id: string }>({
        ...offlineCapabilities.confirmOperation.route(portfolioId, operationId, input),
        schema: idResponse,
        conflict: 'operation',
      }),

    cancelOperation: (portfolioId: string, operationId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.cancelOperation.route(portfolioId, operationId, input),
        schema: null,
        conflict: 'operation',
      }),

    refundOperation: (portfolioId: string, operationId: string, input: object) =>
      request<{ id: string }>({
        ...offlineCapabilities.refundOperation.route(portfolioId, operationId, input),
        schema: idResponse,
        conflict: 'operation',
      }),

    setOperationPayer: (portfolioId: string, operationId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.setOperationPayer,
        path: routeAddress('operations.payer', {
          params: { portfolioId, id: operationId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'operation',
      }),

    editOperation: (portfolioId: string, operationId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.editOperation,
        path: routeAddress('operations.edit', {
          params: { portfolioId, id: operationId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        conflict: 'operation',
      }),

    orderOperations: (portfolioId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.orderOperations,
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
        ...offlineCapabilities.batchOperations,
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
        ...offlineCapabilities.saveTemplate,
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
        ...offlineCapabilities.removeTemplate,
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
        ...offlineCapabilities.previewCredit,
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
        ...offlineCapabilities.saveCredit,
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
        ...offlineCapabilities.reconcileCredit,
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
        ...offlineCapabilities.spendCredit,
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
        ...offlineCapabilities.previewSeries,
        path: routeAddress('series.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { schedule },
        schema: occurrenceListSchema,
      }),

    createSeries: (portfolioId: string, input: object) =>
      request<{ id: string }>({
        ...offlineCapabilities.createSeries,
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
        ...offlineCapabilities.changeSeries,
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
        ...offlineCapabilities.listSubscriptions,
        path: routeAddress('subscriptions.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: subscriptionListSchema,
      }),

    acceptSubscription: (portfolioId: string, key: string) =>
      request<SubscriptionAcceptResponse>({
        ...offlineCapabilities.acceptSubscription,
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
        ...offlineCapabilities.dismissSubscription,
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
        ...offlineCapabilities.restoreSubscription,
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
        ...offlineCapabilities.applyCalendar,
        path: routeAddress('calendar.apply', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { action },
        schema: okResponse,
      }),

    previewMove: (portfolioId: string, input: object) =>
      request<MovePreview>({
        ...offlineCapabilities.previewMove,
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
        ...offlineCapabilities.confirmMove,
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
        ...offlineCapabilities.previewGapRepair,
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
        ...offlineCapabilities.applyGapRepair,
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
        ...offlineCapabilities.undoMove,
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
        ...offlineCapabilities.history,
        path: routeAddress('operations.history', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: historyRowListSchema,
      }),

    operationsLifecycle: (portfolioId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.operationsLifecycle,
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
        ...offlineCapabilities.importPreview,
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
        ...offlineCapabilities.importConfirm,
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
        ...offlineCapabilities.exportOperations,
        path: routeAddress('portfolios.exchange.export', { relativeTo: portfolioRouteMount }),
        body: input,
        schema: exportRowListSchema,
        timeoutMs: 25000,
      }),

    listImportProfiles: (portfolioId: string) =>
      request<ImportProfile[]>({
        ...offlineCapabilities.listImportProfiles,
        path: routeAddress('importProfiles.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: importProfileListSchema,
      }),

    saveImportProfile: (portfolioId: string, profileId: string | undefined, input: object) =>
      request<ImportProfile>({
        ...offlineCapabilities.saveImportProfile,
        path: profileId
          ? routeAddress('importProfiles.update', {
              params: { portfolioId, id: profileId },
              relativeTo: portfolioRouteMount,
            })
          : routeAddress('importProfiles.create', {
              params: { portfolioId },
              relativeTo: portfolioRouteMount,
            }),
        body: input,
        schema: importProfileSchema,
      }),

    removeImportProfile: (portfolioId: string, profileId: string) =>
      request<void>({
        ...offlineCapabilities.removeImportProfile,
        path: routeAddress('importProfiles.remove', {
          params: { portfolioId, id: profileId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listImportRules: (portfolioId: string) =>
      request<ImportRule[]>({
        ...offlineCapabilities.listImportRules,
        path: routeAddress('importRules.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: importRuleListSchema,
      }),

    saveImportRule: (portfolioId: string, ruleId: string | undefined, input: object) =>
      request<ImportRule>({
        ...offlineCapabilities.saveImportRule,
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
        ...offlineCapabilities.orderImportRules,
        path: routeAddress('importRules.order', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: { ids },
        schema: importRuleListSchema,
      }),

    removeImportRule: (portfolioId: string, ruleId: string) =>
      request<void>({
        ...offlineCapabilities.removeImportRule,
        path: routeAddress('importRules.remove', {
          params: { portfolioId, id: ruleId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listFamilyContributions: (portfolioId: string, month: string) =>
      request<FamilyContributionMonth>({
        ...offlineCapabilities.listFamilyContributions,
        path: routeAddress('familyContributions.list', {
          params: { portfolioId },
          query: { month },
          relativeTo: portfolioRouteMount,
        }),
        schema: familyContributionMonthSchema,
      }),

    saveFamilyPledge: (portfolioId: string, input: object) =>
      request<FamilyPledge>({
        ...offlineCapabilities.saveFamilyPledge,
        path: routeAddress('familyContributions.pledge.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: familyPledgeSchema,
      }),

    removeFamilyPledge: (portfolioId: string, pledgeId: string) =>
      request<void>({
        ...offlineCapabilities.removeFamilyPledge,
        path: routeAddress('familyContributions.pledge.remove', {
          params: { portfolioId, id: pledgeId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    saveFamilyLink: (portfolioId: string, input: object) =>
      request<FamilyLink>({
        ...offlineCapabilities.saveFamilyLink,
        path: routeAddress('familyContributions.link.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: familyLinkSchema,
      }),

    removeFamilyLink: (portfolioId: string, linkId: string) =>
      request<void>({
        ...offlineCapabilities.removeFamilyLink,
        path: routeAddress('familyContributions.link.remove', {
          params: { portfolioId, id: linkId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listGoals: (portfolioId: string, today: string) =>
      request<GoalView[]>({
        ...offlineCapabilities.listGoals,
        path: routeAddress('goals.list', {
          params: { portfolioId },
          query: { today },
          relativeTo: portfolioRouteMount,
        }),
        schema: goalViewListSchema,
      }),

    saveGoal: (portfolioId: string, goalId: string | undefined, input: object) =>
      request<PlanGoal>({
        ...offlineCapabilities.saveGoal,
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
        ...offlineCapabilities.removeGoal,
        path: routeAddress('goals.remove', {
          params: { portfolioId, id: goalId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    previewGoalSchedule: (portfolioId: string, goalId: string, input: object) =>
      request<GoalScheduleResponse>({
        ...offlineCapabilities.previewGoalSchedule,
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
        ...offlineCapabilities.applyGoalSchedule,
        path: routeAddress('goals.schedule.apply', {
          params: { portfolioId, id: goalId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: goalScheduleApplyResponseSchema,
        conflict: 'operation',
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),

    batchEnvelopes: (portfolioId: string, input: EnvelopeBatch) =>
      request<void>({
        ...offlineCapabilities.batchEnvelopes,
        path: routeAddress('envelopes.batch', { params: { portfolioId }, relativeTo: portfolioRouteMount }),
        body: input,
        schema: null,
      }),
    saveEnvelope: (portfolioId: string, input: object) =>
      request<Envelope>({
        ...offlineCapabilities.saveEnvelope,
        path: routeAddress('envelopes.save', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: envelopeSchema,
      }),

    removeEnvelope: (portfolioId: string, envelopeId: string) =>
      request<void>({
        ...offlineCapabilities.removeEnvelope,
        path: routeAddress('envelopes.remove', {
          params: { portfolioId, id: envelopeId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    listSnapshots: (portfolioId: string) =>
      request<PlanSnapshot[]>({
        ...offlineCapabilities.listSnapshots,
        path: routeAddress('snapshots.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: snapshotListSchema,
      }),

    createSnapshot: (portfolioId: string, input: object) =>
      request<PlanSnapshot>({
        ...offlineCapabilities.createSnapshot,
        path: routeAddress('snapshots.create', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: planSnapshotSchema,
      }),

    removeSnapshot: (portfolioId: string, snapshotId: string) =>
      request<void>({
        ...offlineCapabilities.removeSnapshot,
        path: routeAddress('snapshots.remove', {
          params: { portfolioId, id: snapshotId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    compareSnapshot: (portfolioId: string, snapshotId: string, today: string, horizon: string) =>
      request<SnapshotCompare>({
        ...offlineCapabilities.compareSnapshot,
        path: routeAddress('snapshots.compare', {
          params: { portfolioId, id: snapshotId },
          query: { today, horizon },
          relativeTo: portfolioRouteMount,
        }),
        schema: snapshotCompareSchema,
      }),

    previewDebts: (portfolioId: string, body: DebtInput) =>
      request<DebtReview>({
        ...offlineCapabilities.previewDebts,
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
        ...offlineCapabilities.applyDebts,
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
        ...offlineCapabilities.previewPrepayment,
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
        ...offlineCapabilities.applyPrepayment,
        path: routeAddress('loans.prepayment.apply', {
          params: { portfolioId, id },
          relativeTo: portfolioRouteMount,
        }),
        body,
        schema: null,
        conflict: 'operation',
      }),
    loanPlan: (portfolioId: string, id: string) =>
      request<LoanPlanView>({
        ...offlineCapabilities.loanPlan.route(portfolioId, id),
        schema: loanPlanSchema,
      }),
    previewLoan: (portfolioId: string, id: string, body: LoanProposal) =>
      request<LoanImpact>({
        ...offlineCapabilities.previewLoan,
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
        ...offlineCapabilities.applyLoan,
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
        ...offlineCapabilities.listScenarios,
        path: routeAddress('scenarios.list', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        schema: scenarioListSchema,
      }),

    saveScenario: (portfolioId: string, scenarioId: string | undefined, input: object) =>
      request<PlanScenario>({
        ...offlineCapabilities.saveScenario,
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
        ...offlineCapabilities.removeScenario,
        path: routeAddress('scenarios.remove', {
          params: { portfolioId, id: scenarioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    compareScenario: (portfolioId: string, scenarioId: string, today: string, horizon: string) =>
      request<ScenarioCompare>({
        ...offlineCapabilities.compareScenario,
        path: routeAddress('scenarios.compare', {
          params: { portfolioId, id: scenarioId },
          query: { today, horizon },
          relativeTo: portfolioRouteMount,
        }),
        schema: scenarioCompareSchema,
      }),

    previewScenarioTemplate: (portfolioId: string, input: ScenarioTemplatePreviewInput) =>
      request<ScenarioTemplatePreview>({
        ...offlineCapabilities.previewScenarioTemplate,
        path: routeAddress('scenarios.template.preview', {
          params: { portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: scenarioTemplatePreviewSchema,
      }),

    acceptInvitation: (token: string) =>
      request<{ portfolioId: string }>({
        ...offlineCapabilities.acceptInvitation,
        path: routeAddress('portfolios.accept', { relativeTo: portfolioRouteMount }),
        body: { token },
        schema: acceptResponse,
        conflict: 'accept',
      }),

    createInvitation: (portfolioId: string, input: object) =>
      request<{ token: string; expiresAt: string }>({
        ...offlineCapabilities.createInvitation,
        path: routeAddress('portfolios.invitations.create', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: invitationResponse,
      }),

    revokeInvitations: (portfolioId: string) =>
      request<void>({
        ...offlineCapabilities.revokeInvitations,
        path: routeAddress('portfolios.invitations.revoke', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    leavePortfolio: (portfolioId: string) =>
      request<void>({
        ...offlineCapabilities.leavePortfolio,
        path: routeAddress('portfolios.leave', {
          params: { id: portfolioId },
          relativeTo: portfolioRouteMount,
        }),
        body: {},
        schema: null,
      }),

    changeMember: (portfolioId: string, memberId: string, input: object) =>
      request<void>({
        ...offlineCapabilities.changeMember,
        path: routeAddress('portfolios.members.change', {
          params: { id: portfolioId, member: memberId },
          relativeTo: portfolioRouteMount,
        }),
        body: input,
        schema: null,
        confirmUnauthorized: true,
      }),

    forecast: (input: {
      metric: string;
      months?: number;
      start: string;
      today: string;
      portfolio?: string;
      portfolios?: readonly string[];
    }) =>
      request<ProjectionDay[]>({
        ...offlineCapabilities.forecast.route(input),
        schema: detailedProjectionDayListSchema,
      }),

    analytics: (input: {
      from: string;
      to: string;
      today: string;
      portfolio?: string;
      portfolios?: readonly string[];
    }) =>
      request<AnalyticsReport>({
        ...offlineCapabilities.analytics.route(input),
        schema: analyticsReportSchema,
      }),

    spending: (today: string, through: string, portfolios?: readonly string[]) =>
      request<SpendingResult>({
        ...offlineCapabilities.spending.route(today, through, portfolios),
        schema: spendingResponseSchema,
      }),

    portfolioSpending: (portfolioId: string, today: string, through: string, before?: string) =>
      request<PortfolioSpendingResult>({
        ...offlineCapabilities.portfolioSpending.route(portfolioId, today, through, before),
        schema: portfolioSpendingResponseSchema,
      }),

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
    ) =>
      request<PurchaseCheckResponse>({
        ...offlineCapabilities.purchaseCheck.route(portfolioId, input),
        body: input,
        schema: purchaseCheckResponseSchema,
      }),

    savePurchase: (portfolioId: string, input: object, idempotencyKey?: string) =>
      request<{ id: string }>({
        ...offlineCapabilities.savePurchase,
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
