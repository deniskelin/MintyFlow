import type { Request } from 'express';
import type { PortfolioAuditHint } from './portfolio-request.js';

export type PortfolioAudit = {
  category: string;
  action: string;
  entityId?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
};

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function text(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function resultId(result: unknown, key = 'id') {
  return text(record(result)[key]) || undefined;
}

function routeOf(request: Request) {
  const route: unknown = (request as { route?: unknown }).route;
  const path =
    route && typeof route === 'object' && 'path' in route && typeof route.path === 'string'
      ? route.path
      : request.path;
  return path.replace(/\/+$/, '');
}

function param(request: Request, name: string) {
  const value: unknown = request.params?.[name];
  return typeof value === 'string' ? value : '';
}

function nonEmpty(metadata: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (value !== undefined && value !== '') result[key] = value;
  }
  return result;
}

// Маршрут → событие журнала: преобразование запроса и результата мутации в запись аудита.
export function portfolioAudit(
  request: Request,
  result: unknown,
  hint?: PortfolioAuditHint,
): PortfolioAudit | null {
  const path = routeOf(request);
  const body = record(request.body);
  const id = param(request, 'id');
  const event = routeEvent(path, request, body, result, id);
  if (!event) return null;
  const merged: PortfolioAudit = {
    ...event,
    ...(hint?.action ? { action: hint.action } : {}),
    ...(hint?.entityId !== undefined ? { entityId: hint.entityId } : {}),
    ...(hint?.metadata ? { metadata: { ...event.metadata, ...hint.metadata } } : {}),
  };
  if (merged.metadata) {
    const clean = nonEmpty(merged.metadata);
    if (Object.keys(clean).length) merged.metadata = clean;
    else delete merged.metadata;
  }
  return merged;
}

function routeEvent(
  path: string,
  request: Request,
  body: Json,
  result: unknown,
  id: string,
): PortfolioAudit | null {
  switch (path) {
    case '/api/portfolios/:portfolioId/types':
      return { category: 'accounts', action: 'type.create' };
    case '/api/portfolios/:portfolioId/types/:id':
      return { category: 'accounts', action: 'type.update', metadata: { typeId: id } };
    case '/api/portfolios/:portfolioId/accounts':
      return { category: 'accounts', action: 'account.create' };
    case '/api/portfolios/:portfolioId/accounts/:id':
      return { category: 'accounts', action: 'account.update', metadata: { accountId: id } };
    case '/api/portfolios/:portfolioId/calendar':
      return {
        category: 'calendar',
        action: 'calendar.' + text(body.action).toLowerCase(),
        entityId: param(request, 'portfolioId'),
        metadata: { action: body.action },
      };
    case '/api/portfolios/:portfolioId/calendar/move':
      return {
        category: 'calendar',
        action: record(result).restored === true ? 'calendar.move.undo' : 'calendar.move',
        entityId: text(body.id) || undefined,
        metadata: { scope: text(body.scope) || 'ONE' },
      };
    case '/api/portfolios/:portfolioId/envelopes':
      return {
        category: 'portfolio',
        action: 'envelope.save',
        entityId: resultId(result),
        metadata: { month: body.month },
      };
    case '/api/portfolios/:portfolioId/envelopes/:id/remove':
      return { category: 'portfolio', action: 'envelope.remove', entityId: id };
    case '/api/portfolios/:portfolioId/goals':
      return { category: 'portfolio', action: 'goal.create', entityId: resultId(result) };
    case '/api/portfolios/:portfolioId/goals/:id':
      return { category: 'portfolio', action: 'goal.update', entityId: id };
    case '/api/portfolios/:portfolioId/goals/:id/remove':
      return { category: 'portfolio', action: 'goal.remove', entityId: id };
    case '/api/portfolios/:portfolioId/operations':
      return { category: 'operations', action: 'operation.create', entityId: resultId(result) };
    case '/api/portfolios/:portfolioId/operations/order':
      return {
        category: 'operations',
        action: 'operation.order',
        metadata: { first: body.first, second: body.second },
      };
    case '/api/portfolios/:portfolioId/operations/:id/confirm':
      return { category: 'operations', action: 'operation.confirm', entityId: id };
    case '/api/portfolios/:portfolioId/operations/:id/cancel':
      return { category: 'operations', action: 'operation.cancel', entityId: id };
    case '/api/portfolios/:portfolioId/operations/:id/refund':
      return {
        category: 'operations',
        action: 'operation.refund',
        entityId: id,
        metadata: { refundId: resultId(result) },
      };
    case '/api/portfolios/:portfolioId/operations/:id/template':
      return { category: 'operations', action: 'template.create', entityId: resultId(result) };
    case '/api/portfolios/:portfolioId/operations/templates/:id/remove':
      return { category: 'operations', action: 'template.remove', entityId: id };
    case '/api/portfolios/:portfolioId/operations/batch': {
      const items = Array.isArray(body.items) ? body.items : [];
      return {
        category: 'operations',
        action: 'operation.batch',
        metadata: { action: body.action, count: items.length },
      };
    }
    case '/api/portfolios/:portfolioId/operations/lifecycle': {
      const ids = Array.isArray(body.ids) ? body.ids : [];
      return {
        category: 'operations',
        action: body.action === 'RESTORE' ? 'operation.restore' : 'operation.trash',
        metadata: { count: ids.length },
      };
    }
    case '/api/portfolios/:portfolioId/accounts/:id/reconcile':
      return {
        category: 'accounts',
        action: 'account.reconcile',
        entityId: id,
        metadata: { operationId: resultId(result) },
      };
    case '/api/portfolios/:portfolioId/accounts/:id/archive':
      return {
        category: 'accounts',
        action: body.action === 'RESTORE' ? 'account.restore' : 'account.archive',
        entityId: id,
      };
    case '/api/portfolios/:portfolioId/lifecycle': {
      const action = text(body.action);
      return {
        category: 'portfolio',
        action:
          'portfolio.' +
          (['RESTORE', 'ARCHIVE', 'TRASH', 'PURGE'].includes(action) ? action.toLowerCase() : 'lifecycle'),
        entityId: param(request, 'portfolioId'),
        metadata: { action },
      };
    }
    case '/api/portfolios/:portfolioId/loans/:id/apply':
      return { category: 'portfolio', action: 'loan.plan', entityId: id };
    case '/api/portfolios/:portfolioId/scenarios':
      return { category: 'portfolio', action: 'scenario.create', entityId: resultId(result) };
    case '/api/portfolios/:portfolioId/scenarios/:id':
      return { category: 'portfolio', action: 'scenario.update', entityId: id };
    case '/api/portfolios/:portfolioId/scenarios/:id/remove':
      return { category: 'portfolio', action: 'scenario.remove', entityId: id };
    case '/api/portfolios/:portfolioId/snapshots':
      return { category: 'portfolio', action: 'snapshot.create', entityId: resultId(result) };
    case '/api/portfolios/:portfolioId/snapshots/:id/remove':
      return { category: 'portfolio', action: 'snapshot.remove', entityId: id };
    case '/api/portfolios/:portfolioId/series/preview':
      return null;
    case '/api/portfolios/:portfolioId/series':
      return { category: 'series', action: 'series.create', entityId: resultId(result) };
    case '/api/portfolios/:portfolioId/series/:id/change':
      return {
        category: 'series',
        action: 'series.change',
        entityId: id,
        metadata: {
          action: text(body.action),
          scope: text(body.scope) || 'ONE',
        },
      };
    case '/api/portfolios/:portfolioId/credit/:id/statement':
      return { category: 'credit', action: 'credit.reconcile', entityId: id };
    case '/api/portfolios/:portfolioId/credit/:id':
      return { category: 'credit', action: 'credit.save', entityId: id };
    case '/api/portfolios/:id/settings':
      return { category: 'portfolio', action: 'portfolio.settings', entityId: param(request, 'id') };
    case '/api/portfolios/:id/categories': {
      return { category: 'portfolio', action: 'category.create' };
    }
    case '/api/portfolios/:id/categories/:category': {
      const categoryId = param(request, 'category');
      return {
        category: 'portfolio',
        action:
          body.archived === true
            ? 'category.archive'
            : body.archived === false
              ? 'category.restore'
              : 'category.update',
        entityId: categoryId,
      };
    }
    case '/api/portfolios/:id/invitations':
      return { category: 'sharing', action: 'invitation.create', metadata: { role: body.role } };
    case '/api/portfolios/:id/revoke-invitations':
      return { category: 'sharing', action: 'invitation.revoke' };
    case '/api/portfolios/accept':
      return {
        category: 'sharing',
        action: 'invitation.accept',
        metadata: { portfolioId: resultId(result, 'portfolioId') },
      };
    case '/api/portfolios/:id/members/:member':
      return {
        category: 'sharing',
        action: 'member.change',
        metadata: { member: param(request, 'member'), action: body.action },
      };
    case '/api/portfolios/:id/leave':
      return { category: 'sharing', action: 'member.leave' };
    case '/api/portfolios/transfers':
      return {
        category: 'operations',
        action: 'transfer.create',
        entityId: resultId(result, 'group'),
        metadata: { from: body.from, to: body.to },
      };
    case '/api/portfolios/transfers/:group/confirm':
      return {
        category: 'operations',
        action: 'transfer.confirm',
        entityId: param(request, 'group'),
      };
    case '/api/portfolios/:id/operations/import':
      return {
        category: 'exchange',
        action: 'operations.import',
        metadata: { count: record(result).created },
      };
    default:
      return null;
  }
}
