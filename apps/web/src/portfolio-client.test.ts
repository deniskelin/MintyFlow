import { describe, expect, test } from 'vitest';
import { ru } from './ru';
import {
  createMemoryTransport,
  createPortfolioClient,
  PortfolioClientError,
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
              calendar: { loaded: true, offer: false, changes: [] },
              series: [],
              templates: [],
              categories: [],
              cancelledTransfers: 0,
              rows: [],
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

  test('переводит статусы и конфликты в типизированные ошибки сценария', async () => {
    let status = 409;
    let body: unknown = {};
    const client = createPortfolioClient(createMemoryTransport(() => ({ status, body })));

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
      kind: 'denied',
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
});
