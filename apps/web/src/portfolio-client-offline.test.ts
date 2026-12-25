import { beforeEach, describe, expect, test, vi } from 'vitest';
import { offlineFinance, offlineRuntimeSnapshot } from './offline';
import { enqueueOfflineCommand } from './offline-queue';
import type { OfflineCommandRequest } from './offline-projection';
import {
  createMemoryTransport,
  createPortfolioClient,
  PortfolioClientError,
  type PortfolioClient,
} from './portfolio-client';
import { ru } from './ru';

vi.mock('./offline', () => ({
  offlineFinance: vi.fn(),
  offlineRuntimeSnapshot: vi.fn(),
  syncOfflineCache: vi.fn(() => Promise.resolve(false)),
}));

vi.mock('./offline-queue', () => ({
  enqueueOfflineCommand: vi.fn(),
  syncOfflineOutbox: vi.fn(() => Promise.resolve()),
}));

const portfolioId = '00000000-0000-4000-8000-000000000001';
const accountId = '00000000-0000-4000-8000-000000000002';
const operationId = '00000000-0000-4000-8000-000000000003';
const groupId = '00000000-0000-4000-8000-000000000004';

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(PortfolioClientError);
    return error as PortfolioClientError;
  }
  throw new Error('Ожидалась ошибка клиента');
}

const unsupportedCalls: [string, (client: PortfolioClient) => Promise<unknown>][] = [
  ['сохранение счёта', (client) => client.saveAccount(portfolioId, undefined, { name: 'Новый' })],
  ['сохранение типа счёта', (client) => client.saveAccountType(portfolioId, undefined, { base: 'DEBIT' })],
  ['история операций', (client) => client.history(portfolioId)],
  ['массовые операции', (client) => client.batchOperations(portfolioId, {})],
];

const supportedCommands: {
  name: string;
  call: (client: PortfolioClient) => Promise<unknown>;
  result: unknown;
  request: OfflineCommandRequest;
}[] = [
  {
    name: 'создание операции',
    call: (client) => client.createOperation(portfolioId, { date: '2026-12-12', amount: '5000', kind: 'EXPENSE' }),
    result: { id: operationId },
    request: {
      kind: 'operation.create',
      portfolioId,
      input: { date: '2026-12-12', amount: '5000', kind: 'EXPENSE' },
    },
  },
  {
    name: 'подтверждение операции',
    call: (client) => client.confirmOperation(portfolioId, operationId, { date: '2026-12-12', amount: '4000' }),
    result: { id: operationId },
    request: {
      kind: 'operation.confirm',
      portfolioId,
      operationId,
      input: { date: '2026-12-12', amount: '4000' },
    },
  },
  {
    name: 'отмена плана операции',
    call: (client) => client.cancelOperation(portfolioId, operationId, { expectedPaid: '0' }),
    result: undefined,
    request: {
      kind: 'operation.cancel',
      portfolioId,
      operationId,
      input: { expectedPaid: '0' },
    },
  },
  {
    name: 'возврат',
    call: (client) => client.refundOperation(portfolioId, operationId, { date: '2026-12-12', amount: '2000' }),
    result: { id: operationId },
    request: {
      kind: 'operation.refund',
      portfolioId,
      operationId,
      input: { date: '2026-12-12', amount: '2000' },
    },
  },
  {
    name: 'создание перевода',
    call: (client) =>
      client.createTransfer({ from: accountId, to: portfolioId, date: '2026-12-12', amount: '5000' }),
    result: { group: groupId },
    request: {
      kind: 'transfer.create',
      input: { from: accountId, to: portfolioId, date: '2026-12-12', amount: '5000' },
    },
  },
  {
    name: 'подтверждение перевода',
    call: (client) => client.confirmTransfer(groupId, { date: '2026-12-12', amount: '5000' }),
    result: undefined,
    request: {
      kind: 'transfer.confirm',
      groupId,
      input: { date: '2026-12-12', amount: '5000' },
    },
  },
];

describe('PortfolioClient в офлайн-режиме', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(offlineRuntimeSnapshot).mockReturnValue({} as never);
  });

  test.each(unsupportedCalls)(
    'недоступное офлайн-действие «%s» завершается типизированной ошибкой без сети и очереди',
    async (_name, call) => {
      const transport = vi.fn(() => ({ status: 204 }));
      const client = createPortfolioClient(createMemoryTransport(transport));
      const error = await failure(() => call(client));
      expect(error).toMatchObject({ kind: 'offline-unavailable', message: ru.offlineUnavailable });
      expect(transport).not.toHaveBeenCalled();
      expect(offlineFinance).not.toHaveBeenCalled();
      expect(enqueueOfflineCommand).not.toHaveBeenCalled();
    },
  );

  test('поддерживаемое чтение идёт в локальный расчёт с явным дескриптором', async () => {
    vi.mocked(offlineFinance).mockReturnValue({
      accountId,
      date: '2026-12-01',
      balance: '30000000',
    });
    const transport = vi.fn(() => ({ status: 204 }));
    const client = createPortfolioClient(createMemoryTransport(transport));
    await expect(client.accountBalance(portfolioId, accountId, '2026-12-01')).resolves.toEqual({
      accountId,
      date: '2026-12-01',
      balance: '30000000',
    });
    expect(offlineFinance).toHaveBeenCalledWith({
      kind: 'accountBalance',
      portfolioId,
      accountId,
      date: '2026-12-01',
    });
    expect(enqueueOfflineCommand).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  test.each(supportedCommands)(
    'поддерживаемая офлайн-команда «$name» ставится в очередь с явным дескриптором',
    async ({ call, result, request }) => {
      vi.mocked(enqueueOfflineCommand).mockResolvedValue(result);
      const transport = vi.fn(() => ({ status: 204 }));
      const client = createPortfolioClient(createMemoryTransport(transport));
      await call(client);
      expect(enqueueOfflineCommand).toHaveBeenCalledTimes(1);
      expect(enqueueOfflineCommand).toHaveBeenCalledWith(request);
      expect(offlineFinance).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    },
  );

  test('вне офлайн-режима онлайн-действие по-прежнему идёт через транспорт', async () => {
    vi.mocked(offlineRuntimeSnapshot).mockReturnValue(null);
    const transport = vi.fn(() => ({ status: 204 }));
    const client = createPortfolioClient(createMemoryTransport(transport));
    await client.saveAccount(portfolioId, undefined, { name: 'Новый' });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(enqueueOfflineCommand).not.toHaveBeenCalled();
    expect(offlineFinance).not.toHaveBeenCalled();
  });
});
