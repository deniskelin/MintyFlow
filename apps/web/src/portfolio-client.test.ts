import { describe, expect, test } from 'vitest';
import { ru } from './ru';
import {
  createMemoryTransport,
  createPortfolioClient,
  PortfolioClientError,
  subscribeSessionLoss,
  type PortfolioTransport,
  type PortfolioTransportRequest,
} from './portfolio-client';

const uuid = '00000000-0000-4000-8000-000000000001';
const now = '2026-12-19T10:00:00.000Z';

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(PortfolioClientError);
    return error as PortfolioClientError;
  }
  throw new Error('Ожидалась ошибка клиента');
}

describe('PortfolioClient', () => {
  test('строит адреса, тела и таймауты сценариев', async () => {
    const requests: PortfolioTransportRequest[] = [];
    const client = createPortfolioClient(
      createMemoryTransport((request) => {
        requests.push(request);
        if (request.url.includes('/envelopes')) {
          return {
            body: {
              id: uuid,
              portfolioId: uuid,
              categoryId: uuid,
              month: '2026-12',
              amount: '10000',
              createdAt: now,
              updatedAt: now,
            },
          };
        }
        if (request.url.includes('/calendar/move')) {
          return { body: { days: [], token: 'token', draws: [], late: false, count: 1 } };
        }
        if (request.url.includes('/forecast')) return { body: [] };
        if (request.url.includes('/export')) return { body: [] };
        if (request.url.includes('/balance')) {
          return { body: { accountId: uuid, date: '2026-12-01', balance: '30000000' } };
        }
        if (request.url.includes('/projection')) {
          return {
            body: {
              id: uuid,
              name: 'Семья',
              color: '#059669',
              minimum: '0',
              archived: false,
              calendar: { loaded: true, available: true, offer: false, changes: [] },
              series: [],
              templates: [],
              categories: [],
              cancelledTransfers: 0,
              rows: [],
              banks: [],
              types: [],
              accounts: [],
              totals: { free: '0', net: '0', savings: '0', borrowed: '0' },
              role: 'OWNER',
              envelopes: [],
              credits: [],
            },
          };
        }
        return { status: 204 };
      }),
    );
    const envelope = await client.saveEnvelope(uuid, { categoryId: uuid, month: '2026-12', amount: '10000' });
    expect(envelope.amount).toBe('10000');
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: '/api/portfolios/' + uuid + '/envelopes',
      timeoutMs: 10000,
      headers: { 'Content-Type': 'application/json' },
    });
    expect(requests[0]!.body).toBe(JSON.stringify({ categoryId: uuid, month: '2026-12', amount: '10000' }));

    await client.previewMove(uuid, { id: uuid, from: '2026-12-01', to: '2026-12-02' });
    expect(requests[1]).toMatchObject({
      method: 'POST',
      url: '/api/portfolios/' + uuid + '/calendar/move',
      timeoutMs: 25000,
    });

    await client.batchOperations(uuid, { action: 'SHIFT', days: 1, items: [] });
    expect(requests[2]).toMatchObject({
      url: '/api/portfolios/' + uuid + '/operations/batch',
      timeoutMs: 25000,
    });

    await client.forecast({ metric: 'free', months: 12, start: '2026-12-01', today: '2026-12-19' });
    expect(requests[3]!.method).toBe('GET');
    expect(requests[3]!.url).toBe(
      '/api/portfolios/forecast?metric=free&months=12&start=2026-12-01&today=2026-12-19',
    );
    expect(requests[3]!.body).toBeUndefined();

    await client.workspace('2026-12-01', '2026-12-19');
    expect(requests[4]!.url).toBe('/api/portfolios?date=2026-12-01&today=2026-12-19');

    await client.exportOperations({ portfolios: [uuid], from: '2026-12-01', to: '2026-12-31' });
    expect(requests[5]).toMatchObject({
      method: 'POST',
      url: '/api/portfolios/exchange/export',
      timeoutMs: 25000,
    });

    const projection = await client.projection(uuid, '2026-12-01', '2026-12-19');
    expect(projection.id).toBe(uuid);
    expect(requests[6]).toMatchObject({
      method: 'GET',
      url: '/api/portfolios/' + uuid + '/projection?date=2026-12-01&today=2026-12-19',
      timeoutMs: 10000,
    });

    const balance = await client.accountBalance(uuid, uuid, '2026-12-01');
    expect(balance).toEqual({ accountId: uuid, date: '2026-12-01', balance: '30000000' });
    expect(requests[7]).toMatchObject({
      method: 'GET',
      url: '/api/portfolios/' + uuid + '/accounts/' + uuid + '/balance?date=2026-12-01',
      timeoutMs: 10000,
    });
  });

  test('передаёт несколько выбранных портфелей повторяющимся query', async () => {
    const other = '00000000-0000-4000-8000-000000000002';
    const requests: PortfolioTransportRequest[] = [];
    const client = createPortfolioClient(
      createMemoryTransport((request) => {
        requests.push(request);
        return { status: 204 };
      }),
    );
    await client.forecast({
      metric: 'free',
      months: 12,
      start: '2026-12-01',
      today: '2026-12-19',
      portfolios: [uuid, other],
    });
    await client.analytics({
      from: '2026-12-01',
      to: '2026-12-31',
      today: '2026-12-19',
      portfolios: [uuid, other],
    });
    await client.spending('2026-12-19', '2026-12-31', [uuid, other]);
    expect(requests.map((request) => request.url)).toEqual([
      '/api/portfolios/forecast?metric=free&months=12&start=2026-12-01&today=2026-12-19&portfolio=' +
        uuid +
        '&portfolio=' +
        other,
      '/api/portfolios/analytics?from=2026-12-01&to=2026-12-31&today=2026-12-19&portfolio=' +
        uuid +
        '&portfolio=' +
        other,
      '/api/portfolios/spending?today=2026-12-19&through=2026-12-31&portfolio=' + uuid + '&portfolio=' + other,
    ]);
  });

  test('previewMove и confirmMove передают выбранные портфели в combined-режиме', async () => {
    const other = '00000000-0000-4000-8000-000000000002';
    const requests: PortfolioTransportRequest[] = [];
    const client = createPortfolioClient(
      createMemoryTransport((request) => {
        requests.push(request);
        return { status: 204 };
      }),
    );
    await client.previewMove(uuid, { id: uuid, combined: true, portfolios: [uuid, other] });
    await client.confirmMove(uuid, { id: uuid, combined: true, portfolios: [uuid, other], confirm: 'token' });
    for (const request of requests) {
      expect(JSON.parse(request.body ?? '{}')).toMatchObject({
        combined: true,
        portfolios: [uuid, other],
      });
    }
    await client.previewMove(uuid, { id: uuid, combined: false });
    expect(JSON.parse(requests[2]!.body ?? '{}')).not.toHaveProperty('portfolios');
  });

  test('строит неизменные URL всех методов через контрактный builder', async () => {
    const requests: PortfolioTransportRequest[] = [];
    const client = createPortfolioClient(
      createMemoryTransport((request) => {
        requests.push(request);
        return { status: 204 };
      }),
    );
    const token = 'a'.repeat(64);
    await client.createPortfolio({});
    await client.updatePortfolio(uuid, {});
    await client.saveCategory(uuid, undefined, {});
    await client.saveCategory(uuid, uuid, {});
    await client.saveAccount(uuid, undefined, {});
    await client.saveAccount(uuid, uuid, {});
    await client.saveAccountType(uuid, undefined, {});
    await client.saveAccountType(uuid, uuid, {});
    await client.createBank(uuid, { name: 'Банк' });
    await client.updateBank(uuid, uuid, { name: 'Банк' });
    await client.removeBank(uuid, uuid);
    await client.reconcileAccount(uuid, uuid, {});
    await client.archiveAccount(uuid, uuid, {});
    await client.intro({ revision: 0, action: 'start' });
    await client.skipOnboarding();
    await client.selectPortfolios([uuid]);
    await client.changeLifecycle(uuid, {});
    await client.createTransfer({});
    await client.confirmTransfer(uuid, {});
    await client.createOperation(uuid, {});
    await client.confirmOperation(uuid, uuid, {});
    await client.cancelOperation(uuid, uuid, {});
    await client.refundOperation(uuid, uuid, {});
    await client.orderOperations(uuid, {});
    await client.batchOperations(uuid, {});
    await client.saveTemplate(uuid, uuid, {});
    await client.removeTemplate(uuid, uuid);
    await client.previewCredit(uuid, uuid, {});
    await client.saveCredit(uuid, uuid, {});
    await client.reconcileCredit(uuid, uuid, {});
    await client.spendCredit(uuid, uuid, {});
    await client.previewSeries(uuid, {});
    await client.createSeries(uuid, {});
    await client.changeSeries(uuid, uuid, {});
    await client.applyCalendar(uuid, 'RU');
    await client.previewMove(uuid, {});
    await client.confirmMove(uuid, {});
    await client.undoMove(uuid, uuid, 'undo');
    await client.history(uuid);
    await client.operationsLifecycle(uuid, {});
    await client.importPreview(uuid, {});
    await client.importConfirm(uuid, {});
    await client.exportOperations({});
    await client.listImportProfiles(uuid);
    await client.listImportRules(uuid);
    await client.saveImportProfile(uuid, undefined, {});
    await client.saveImportRule(uuid, undefined, {});
    await client.saveImportProfile(uuid, uuid, {});
    await client.saveImportRule(uuid, uuid, {});
    await client.orderImportRules(uuid, [uuid]);
    await client.removeImportProfile(uuid, uuid);
    await client.removeImportRule(uuid, uuid);
    await client.listGoals(uuid, '2026-12-19');
    await client.saveGoal(uuid, undefined, {});
    await client.saveGoal(uuid, uuid, {});
    await client.removeGoal(uuid, uuid);
    await client.saveEnvelope(uuid, {});
    await client.removeEnvelope(uuid, uuid);
    await client.listFamilyContributions(uuid, '2026-12');
    await client.saveFamilyPledge(uuid, {});
    await client.removeFamilyPledge(uuid, uuid);
    await client.saveFamilyLink(uuid, {});
    await client.removeFamilyLink(uuid, uuid);
    await client.listSnapshots(uuid);
    await client.createSnapshot(uuid, {});
    await client.removeSnapshot(uuid, uuid);
    await client.compareSnapshot(uuid, uuid, '2026-12-19', '12');
    await client.previewDebts(uuid, { date: '2026-12-01', sourceId: uuid, amount: '1', order: [] });
    await client.applyDebts(uuid, {
      date: '2026-12-01',
      sourceId: uuid,
      amount: '1',
      order: [],
      token,
      strategy: 'manual',
    });
    await client.previewPrepayment(uuid, uuid, { date: '2026-12-01', sourceId: uuid, amount: '1' });
    await client.applyPrepayment(uuid, uuid, {
      date: '2026-12-01',
      sourceId: uuid,
      amount: '1',
      token,
      strategy: 'term',
    });
    await client.loanPlan(uuid, uuid);
    await client.previewLoan(uuid, uuid, {
      revision: 0,
      sourceId: uuid,
      rows: [{ due: '2026-12-01', principal: '1', interest: '0', fee: '0' }],
      reason: 'test',
    });
    await client.applyLoan(uuid, uuid, {
      revision: 0,
      sourceId: uuid,
      rows: [{ due: '2026-12-01', principal: '1', interest: '0', fee: '0' }],
      reason: 'test',
      token,
    });
    await client.listScenarios(uuid);
    await client.saveScenario(uuid, undefined, {});
    await client.saveScenario(uuid, uuid, {});
    await client.removeScenario(uuid, uuid);
    await client.compareScenario(uuid, uuid, '2026-12-19', '12');
    await client.previewScenarioTemplate(uuid, {
      template: { type: 'DELAY_INCOME', operationId: uuid, days: 3 },
      today: '2026-12-19',
      horizon: '12',
    });
    await client.acceptInvitation('token');
    await client.createInvitation(uuid, {});
    await client.revokeInvitations(uuid);
    await client.leavePortfolio(uuid);
    await client.changeMember(uuid, uuid, {});
    await client.forecast({
      metric: 'free',
      months: 12,
      start: '2026-12-01',
      today: '2026-12-19',
      portfolio: uuid,
    });
    await client.analytics({ from: '2026-12-01', to: '2026-12-31', today: '2026-12-19', portfolio: uuid });
    await client.spending('2026-12-19', '2026-12-31');
    await client.portfolioSpending(uuid, '2026-12-19', '2026-12-31', uuid);

    expect(requests.map((request) => request.method + ' ' + request.url)).toEqual([
      'POST /api/portfolios',
      'POST /api/portfolios/' + uuid + '/settings',
      'POST /api/portfolios/' + uuid + '/categories',
      'POST /api/portfolios/' + uuid + '/categories/' + uuid,
      'POST /api/portfolios/' + uuid + '/accounts',
      'POST /api/portfolios/' + uuid + '/accounts/' + uuid,
      'POST /api/portfolios/' + uuid + '/types',
      'POST /api/portfolios/' + uuid + '/types/' + uuid,
      'POST /api/portfolios/' + uuid + '/banks',
      'POST /api/portfolios/' + uuid + '/banks/' + uuid,
      'POST /api/portfolios/' + uuid + '/banks/' + uuid + '/remove',
      'POST /api/portfolios/' + uuid + '/accounts/' + uuid + '/reconcile',
      'POST /api/portfolios/' + uuid + '/accounts/' + uuid + '/archive',
      'POST /api/portfolios/intro',
      'POST /api/portfolios/skip',
      'POST /api/portfolios/selection',
      'POST /api/portfolios/' + uuid + '/lifecycle',
      'POST /api/portfolios/transfers',
      'POST /api/portfolios/transfers/' + uuid + '/confirm',
      'POST /api/portfolios/' + uuid + '/operations',
      'POST /api/portfolios/' + uuid + '/operations/' + uuid + '/confirm',
      'POST /api/portfolios/' + uuid + '/operations/' + uuid + '/cancel',
      'POST /api/portfolios/' + uuid + '/operations/' + uuid + '/refund',
      'POST /api/portfolios/' + uuid + '/operations/order',
      'POST /api/portfolios/' + uuid + '/operations/batch',
      'POST /api/portfolios/' + uuid + '/operations/' + uuid + '/template',
      'POST /api/portfolios/' + uuid + '/operations/templates/' + uuid + '/remove',
      'POST /api/portfolios/' + uuid + '/credit/' + uuid + '/preview',
      'POST /api/portfolios/' + uuid + '/credit/' + uuid,
      'POST /api/portfolios/' + uuid + '/credit/' + uuid + '/statement',
      'POST /api/portfolios/' + uuid + '/credit/' + uuid + '/spend',
      'POST /api/portfolios/' + uuid + '/series/preview',
      'POST /api/portfolios/' + uuid + '/series',
      'POST /api/portfolios/' + uuid + '/series/' + uuid + '/change',
      'POST /api/portfolios/' + uuid + '/calendar',
      'POST /api/portfolios/' + uuid + '/calendar/move',
      'POST /api/portfolios/' + uuid + '/calendar/move',
      'POST /api/portfolios/' + uuid + '/calendar/move',
      'GET /api/portfolios/' + uuid + '/operations/history',
      'POST /api/portfolios/' + uuid + '/operations/lifecycle',
      'POST /api/portfolios/' + uuid + '/operations/import',
      'POST /api/portfolios/' + uuid + '/operations/import',
      'POST /api/portfolios/exchange/export',
      'GET /api/portfolios/' + uuid + '/import-profiles',
      'GET /api/portfolios/' + uuid + '/import-rules',
      'POST /api/portfolios/' + uuid + '/import-profiles',
      'POST /api/portfolios/' + uuid + '/import-rules',
      'POST /api/portfolios/' + uuid + '/import-profiles/' + uuid,
      'POST /api/portfolios/' + uuid + '/import-rules/' + uuid,
      'POST /api/portfolios/' + uuid + '/import-rules/order',
      'POST /api/portfolios/' + uuid + '/import-profiles/' + uuid + '/remove',
      'POST /api/portfolios/' + uuid + '/import-rules/' + uuid + '/remove',
      'GET /api/portfolios/' + uuid + '/goals?today=2026-12-19',
      'POST /api/portfolios/' + uuid + '/goals',
      'POST /api/portfolios/' + uuid + '/goals/' + uuid,
      'POST /api/portfolios/' + uuid + '/goals/' + uuid + '/remove',
      'POST /api/portfolios/' + uuid + '/envelopes',
      'POST /api/portfolios/' + uuid + '/envelopes/' + uuid + '/remove',
      'GET /api/portfolios/' + uuid + '/family-contributions?month=2026-12',
      'POST /api/portfolios/' + uuid + '/family-contributions/pledges',
      'POST /api/portfolios/' + uuid + '/family-contributions/pledges/' + uuid + '/remove',
      'POST /api/portfolios/' + uuid + '/family-contributions/links',
      'POST /api/portfolios/' + uuid + '/family-contributions/links/' + uuid + '/remove',
      'GET /api/portfolios/' + uuid + '/snapshots',
      'POST /api/portfolios/' + uuid + '/snapshots',
      'POST /api/portfolios/' + uuid + '/snapshots/' + uuid + '/remove',
      'GET /api/portfolios/' + uuid + '/snapshots/' + uuid + '/compare?today=2026-12-19&horizon=12',
      'POST /api/portfolios/' + uuid + '/debt-strategies/preview',
      'POST /api/portfolios/' + uuid + '/debt-strategies/apply',
      'POST /api/portfolios/' + uuid + '/loans/' + uuid + '/prepayment/preview',
      'POST /api/portfolios/' + uuid + '/loans/' + uuid + '/prepayment/apply',
      'GET /api/portfolios/' + uuid + '/loans/' + uuid,
      'POST /api/portfolios/' + uuid + '/loans/' + uuid + '/preview',
      'POST /api/portfolios/' + uuid + '/loans/' + uuid + '/apply',
      'GET /api/portfolios/' + uuid + '/scenarios',
      'POST /api/portfolios/' + uuid + '/scenarios',
      'POST /api/portfolios/' + uuid + '/scenarios/' + uuid,
      'POST /api/portfolios/' + uuid + '/scenarios/' + uuid + '/remove',
      'GET /api/portfolios/' + uuid + '/scenarios/' + uuid + '/compare?today=2026-12-19&horizon=12',
      'POST /api/portfolios/' + uuid + '/scenarios/template/preview',
      'POST /api/portfolios/accept',
      'POST /api/portfolios/' + uuid + '/invitations',
      'POST /api/portfolios/' + uuid + '/revoke-invitations',
      'POST /api/portfolios/' + uuid + '/leave',
      'POST /api/portfolios/' + uuid + '/members/' + uuid,
      'GET /api/portfolios/forecast?metric=free&months=12&start=2026-12-01&today=2026-12-19&portfolio=' + uuid,
      'GET /api/portfolios/analytics?from=2026-12-01&to=2026-12-31&today=2026-12-19&portfolio=' + uuid,
      'GET /api/portfolios/spending?today=2026-12-19&through=2026-12-31',
      'GET /api/portfolios/' + uuid + '/spending?today=2026-12-19&through=2026-12-31&before=' + uuid,
    ]);
  });

  test('переводит статусы и конфликты в типизированные ошибки сценария', async () => {
    let status = 409;
    let body: unknown = {};
    const client = createPortfolioClient(
      createMemoryTransport((request) =>
        request.url === '/api/auth/session' ? { status: 200, body: { user: { id: uuid } } } : { status, body },
      ),
    );

    status = 409;
    expect(await failure(() => client.saveCredit(uuid, uuid, {}))).toMatchObject({
      kind: 'card-conflict',
      message: ru.cardConflict,
    });
    expect(await failure(() => client.changeSeries(uuid, uuid, {}))).toMatchObject({
      kind: 'series-conflict',
      message: ru.seriesConflict,
    });
    expect(await failure(() => client.reconcileAccount(uuid, uuid, {}))).toMatchObject({
      kind: 'reconcile-conflict',
      message: ru.reconcileConflict,
    });
    expect(await failure(() => client.archiveAccount(uuid, uuid, {}))).toMatchObject({
      kind: 'archive-conflict',
      message: ru.archiveConflict,
    });
    expect(await failure(() => client.operationsLifecycle(uuid, {}))).toMatchObject({
      kind: 'history-conflict',
      message: ru.historyConflict,
    });
    expect(await failure(() => client.saveTemplate(uuid, uuid, {}))).toMatchObject({
      kind: 'duplicate-template',
      message: ru.duplicateTemplate,
    });
    expect(await failure(() => client.importPreview(uuid, {}))).toMatchObject({
      kind: 'file-stale',
      message: ru.fileStale,
    });
    expect(await failure(() => client.acceptInvitation('token'))).toMatchObject({
      kind: 'already-joined',
      message: ru.alreadyJoined,
    });
    expect(await failure(() => client.createTransfer({}))).toMatchObject({
      kind: 'operation-conflict',
      message: ru.opConflict,
    });

    status = 413;
    expect(await failure(() => client.importConfirm(uuid, {}))).toMatchObject({
      kind: 'file-size',
      message: ru.fileSize,
    });

    status = 422;
    body = { code: 'negative' };
    expect(await failure(() => client.reconcileCredit(uuid, uuid, {}))).toMatchObject({
      kind: 'negative-warning',
      message: ru.negativeWarning,
    });
    body = { code: 'other' };
    expect(await failure(() => client.reconcileCredit(uuid, uuid, {}))).toMatchObject({
      kind: 'negative-blocked',
      message: ru.negativeBlocked,
    });

    status = 401;
    body = undefined;
    expect(await failure(() => client.changeLifecycle(uuid, {}))).toMatchObject({
      kind: 'confirm-error',
      message: ru.confirmError,
    });
    status = 401;
    expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
      kind: 'session-expired',
      message: ru.denied,
    });

    status = 410;
    expect(await failure(() => client.acceptInvitation('token'))).toMatchObject({
      kind: 'expired-invite',
      message: ru.expiredInvite,
    });
    status = 429;
    expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
      kind: 'too-many',
      message: ru.tooMany,
    });
    status = 400;
    expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
      kind: 'bad-data',
      message: ru.badData,
    });
    status = 403;
    expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
      kind: 'denied',
    });
    status = 500;
    expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
      kind: 'connection',
      message: ru.connectionError,
    });
  });

  test('401 отдельно сообщает о потере сессии, а 403 и 404 остаются недоступностью', async () => {
    let status = 401;
    let sessionValid = true;
    const events: string[] = [];
    const unsubscribe = subscribeSessionLoss(() => events.push('lost'));
    const client = createPortfolioClient(
      createMemoryTransport((request) =>
        request.url === '/api/auth/session'
          ? { status: 200, body: { user: sessionValid ? { id: uuid } : null } }
          : { status },
      ),
    );
    try {
      expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
        kind: 'session-expired',
      });
      expect(events).toEqual(['lost']);

      status = 403;
      expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({ kind: 'denied' });
      status = 404;
      expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({ kind: 'denied' });
      expect(events).toEqual(['lost']);

      status = 401;
      expect(await failure(() => client.updatePortfolio(uuid, {}))).toMatchObject({ kind: 'session-expired' });
      expect(events).toEqual(['lost', 'lost']);

      status = 401;
      expect(await failure(() => client.changeLifecycle(uuid, {}))).toMatchObject({ kind: 'confirm-error' });
      expect(await failure(() => client.operationsLifecycle(uuid, {}))).toMatchObject({ kind: 'confirm-error' });
      expect(await failure(() => client.changeMember(uuid, uuid, {}))).toMatchObject({ kind: 'confirm-error' });
      expect(events).toEqual(['lost', 'lost']);

      sessionValid = false;
      expect(await failure(() => client.changeLifecycle(uuid, {}))).toMatchObject({ kind: 'session-expired' });
      expect(await failure(() => client.operationsLifecycle(uuid, {}))).toMatchObject({ kind: 'session-expired' });
      expect(await failure(() => client.changeMember(uuid, uuid, {}))).toMatchObject({ kind: 'session-expired' });
      expect(events).toEqual(['lost', 'lost', 'lost', 'lost', 'lost']);
    } finally {
      unsubscribe();
    }
  });

  test('неудачная проверка сессии при неверном подтверждении не завершает сессию', async () => {
    const events: string[] = [];
    const unsubscribe = subscribeSessionLoss(() => events.push('lost'));
    const failedSessionChecks: PortfolioTransport[] = [
      () => Promise.reject(new Error('network')),
      () => Promise.reject(new Error('timeout')),
      () => Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve(undefined) }),
      () => Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve(undefined) }),
      () =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new Error('bad json')),
        }),
      () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }),
    ];
    try {
      for (const sessionCheck of failedSessionChecks) {
        const client = createPortfolioClient((request) =>
          request.url === '/api/auth/session'
            ? sessionCheck(request)
            : Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve(undefined) }),
        );
        expect(await failure(() => client.changeLifecycle(uuid, {}))).toMatchObject({ kind: 'connection' });
      }
      expect(events).toEqual([]);

      const invalid = createPortfolioClient(
        createMemoryTransport((request) =>
          request.url === '/api/auth/session' ? { status: 401 } : { status: 401 },
        ),
      );
      expect(await failure(() => invalid.changeLifecycle(uuid, {}))).toMatchObject({ kind: 'session-expired' });
      expect(events).toEqual(['lost']);
    } finally {
      unsubscribe();
    }
  });

  test('401 отменяет незавершённые запросы того же клиента', async () => {
    const status = 401;
    const signals: AbortSignal[] = [];
    let release: (() => void) | undefined;
    const client = createPortfolioClient((request) => {
      if (request.signal) signals.push(request.signal);
      if (request.url.includes('/forecast')) {
        return new Promise((_, reject) => {
          release = () => reject(new Error('aborted'));
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(undefined),
      });
    });
    const pending = client.forecast({ metric: 'free', months: 1, start: '2026-12-01', today: '2026-12-19' });
    expect(await failure(() => client.workspace('2026-12-01', '2026-12-19'))).toMatchObject({
      kind: 'session-expired',
    });
    expect(signals[0]?.aborted).toBe(true);
    expect(release).toBeDefined();
    await expect(pending).rejects.toThrow('aborted');
  });

  test('createAccount разбирает ответ Account по схеме контракта', async () => {
    const requests: PortfolioTransportRequest[] = [];
    const account = {
      id: uuid,
      typeId: '00000000-0000-4000-8000-000000000003',
      name: 'Основной',
      bank: null,
      icon: 'wallet',
      color: '#059669',
      currency: 'RUB',
      opening: '2026-12-01',
      overdueIncome: false,
      overdueExpense: true,
      forbidNegative: false,
      archivedOn: null,
      credit: null,
      creditRevision: 0,
      statements: [],
      createdAt: now,
      base: 'DEBIT',
      balance: '150000',
      limit: '0',
      flags: { free: true, savings: false, net: true },
    };
    const client = createPortfolioClient(
      createMemoryTransport((request) => {
        requests.push(request);
        return { body: account };
      }),
    );
    const created = await client.createAccount(uuid, { name: 'Основной' });
    expect(created).toEqual(account);
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: '/api/portfolios/' + uuid + '/accounts',
    });
    await client.updateAccount(uuid, uuid, { name: 'Основной' });
    expect(requests[1]).toMatchObject({
      method: 'POST',
      url: '/api/portfolios/' + uuid + '/accounts/' + uuid,
    });
  });
});
