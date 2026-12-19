import { randomUUID } from 'node:crypto';
import {
  idResponse,
  importPreviewResponseSchema,
  invitationResponse,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { json } from './http';

const origin = 'http://web:8080';
const password = 'MintyFlow test fixture 2026';

export function contractTests(cookie: () => string) {
  test('contract validation preserves authentication and documented authorization precedence', async () => {
    const post = (path: string, body: object, session = cookie()) =>
      fetch(origin + '/api/portfolios' + path, {
        method: 'POST',
        headers: { cookie: session, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    // 401 важнее синтаксической валидации: без сессии невалидное тело и query не дают 400.
    expect(
      (
        await fetch(origin + '/api/portfolios', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify({ name: 123 }),
        })
      ).status,
    ).toBe(401);
    expect((await fetch(origin + '/api/portfolios/forecast?start=bad&today=bad')).status).toBe(401);

    // С валидной сессией сначала проверяется контракт (400) до доменных проверок и прав на ресурс.
    expect((await post('', { name: 123 })).status).toBe(400);
    const portfolio = await post('', { name: 'Права и контракты' });
    expect(portfolio.status).toBe(201);
    const { id } = await json(portfolio, portfolioPresentSchema);
    const { token } = await json(await post('/' + id + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `contracts-${randomUUID().slice(0, 8)}@example.test`,
        password,
        invite: token,
      }),
    });
    expect(registered.status).toBe(201);
    const viewer = registered.headers.get('set-cookie')!.split(';')[0];

    expect((await post('/' + id + '/categories', { name: 123 }, viewer)).status).toBe(400);
    expect((await post('/' + id + '/categories', { name: 'Чужая категория' }, viewer)).status).toBe(403);
    // Единственное исключение: permissive-схема batch пропускает неполное тело, чтобы зритель получил 403.
    expect((await post('/' + id + '/operations/batch', { items: [{ id }], action: 'CANCEL' }, viewer)).status).toBe(
      403,
    );
    expect((await post('/' + id + '/operations/batch', { action: 'UNKNOWN', items: [] })).status).toBe(400);
  });

  test('full credit, series and exchange schemas validate input before domain checks and rights', async () => {
    const post = (path: string, body: object, session = cookie()) =>
      fetch(origin + '/api/portfolios' + path, {
        method: 'POST',
        headers: { cookie: session, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const anonymous = (path: string, body: object) =>
      fetch(origin + '/api/portfolios' + path, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    const created = await post('', { name: 'Полные схемы' });
    expect(created.status).toBe(201);
    const portfolio = await json(created, portfolioPresentSchema);
    const id = portfolio.id;
    const root = '/' + id;
    const typeId = (base: string) => portfolio.types.find((type) => type.base === base)!.id;
    for (const account of [
      { name: 'Дебет', typeId: typeId('DEBIT'), opening: '2026-12-01', balance: '30000000', limit: '0' },
      { name: 'Кредит', typeId: typeId('CREDIT'), opening: '2026-12-01', balance: '-1000000', limit: '5000000' },
    ]) {
      expect((await post(root + '/accounts', account)).status).toBe(204);
    }
    const state = async () => {
      const response = await fetch(origin + '/api/portfolios?date=2026-12-12&today=2026-12-12', {
        headers: { cookie: cookie() },
      });
      expect(response.status).toBe(200);
      return (await json(response, workspaceDataSchema)).portfolios.find((item) => item.id === id)!;
    };
    const accounts = (await state()).accounts;
    const accountId = (name: string) => accounts.find((item) => item.name === name)!.id;
    const debit = accountId('Дебет');
    const credit = accountId('Кредит');

    const { token } = await json(await post(root + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `schema-${randomUUID().slice(0, 8)}@example.test`,
        password,
        invite: token,
      }),
    });
    expect(registered.status).toBe(201);
    const viewer = registered.headers.get('set-cookie')!.split(';')[0];

    // Кредит: обязательные поля, диапазоны, даты и связи проверяются контрактом.
    const creditPath = root + '/credit/' + credit;
    const creditBody = { revision: 0, source: debit, start: '2026-12-01' };
    expect((await anonymous(creditPath, { revision: 'bad', start: 'bad' })).status).toBe(401);
    for (const invalid of [
      { ...creditBody, revision: '0' },
      { ...creditBody, start: 'bad' },
      { ...creditBody, start: '9900-01-02' },
      { ...creditBody, manual: [{ due: '2026-11-30', amount: '1000' }] },
      {
        ...creditBody,
        manual: [
          { due: '2026-12-10', amount: '1000' },
          { due: '2026-12-10', amount: '2000' },
        ],
      },
      { ...creditBody, manual: [{ due: '2026-12-10', amount: '0' }] },
      { ...creditBody, planning: 'AUTO', source: '' },
      { ...creditBody, low: '2000', high: '1000' },
      { ...creditBody, draws: [{ group: debit, destination: debit, kind: 'PERCENT', value: '10001' }] },
      { ...creditBody, alerts: ['UNKNOWN'] },
      { ...creditBody, reminders: [0, 366] },
      { ...creditBody, targets: { bad: '2026-12-10' } },
    ]) {
      expect((await post(creditPath, invalid)).status).toBe(400);
    }
    expect((await post(creditPath, { ...creditBody, start: 'bad' }, viewer)).status).toBe(400);
    expect((await post(creditPath, creditBody, viewer)).status).toBe(403);
    expect((await post(creditPath, creditBody)).status).toBe(201);
    expect((await post(creditPath, creditBody)).status).toBe(409);

    const statementPath = creditPath + '/statement';
    const statementBody = {
      revision: 1,
      debt: '1000000',
      available: '4000000',
      minimum: '0',
      interest: '0',
      free: '0',
      due: '2026-12-25',
      grace: '0',
    };
    expect((await anonymous(statementPath, { revision: 'bad' })).status).toBe(401);
    for (const invalid of [
      { ...statementBody, debt: 1000000 },
      { ...statementBody, debt: '0'.repeat(19) },
      { ...statementBody, due: 'bad' },
      { ...statementBody, grace: undefined },
      { ...statementBody, revision: '1' },
    ]) {
      expect((await post(statementPath, invalid)).status).toBe(400);
    }
    expect((await post(statementPath, statementBody, viewer)).status).toBe(403);

    // Серии: полное расписание и параметры плана.
    const seriesPath = root + '/series';
    const schedule = { start: '2027-01-02', unit: 'DAY', count: 3 };
    const seriesBody = { name: 'Регулярный', kind: 'INCOME', amount: '10000', schedule };
    for (const invalidSchedule of [
      { ...schedule, start: 'bad' },
      { ...schedule, start: '9901-01-01' },
      { ...schedule, unit: 'HOUR' },
      { ...schedule, unit: 'DATES' },
      { ...schedule, unit: 'DATES', dates: ['2027-01-01'] },
      { ...schedule, until: '2027-01-01' },
      { ...schedule, until: '2027-02-01' },
      { ...schedule, interval: 0 },
      { ...schedule, count: 0 },
      { ...schedule, weekdays: [] },
      { ...schedule, weekdays: [8] },
      { ...schedule, ordinal: 0 },
      { ...schedule, unit: 'NTH', missing: 'CARRY' },
      { ...schedule, weekend: 'MAYBE' },
      { ...schedule, calendar: 'US' },
    ]) {
      expect((await post(seriesPath + '/preview', { schedule: invalidSchedule })).status).toBe(400);
      expect((await post(seriesPath, { ...seriesBody, schedule: invalidSchedule })).status).toBe(400);
    }
    for (const invalid of [
      { ...seriesBody, name: '   ' },
      { ...seriesBody, kind: 'TRANSFER' },
      { ...seriesBody, amount: '0' },
      { ...seriesBody, amount: '01' },
      { ...seriesBody, comment: '\0' },
      { ...seriesBody, categoryId: 'bad' },
      { ...seriesBody, tags: ['bad,tag'] },
    ]) {
      expect((await post(seriesPath, invalid)).status).toBe(400);
    }
    expect((await anonymous(seriesPath + '/preview', { schedule: { start: 'bad' } })).status).toBe(401);
    expect((await post(seriesPath + '/preview', { schedule: { start: 'bad' } }, viewer)).status).toBe(400);
    expect((await post(seriesPath + '/preview', { schedule }, viewer)).status).toBe(403);
    expect((await post(seriesPath, seriesBody, viewer)).status).toBe(403);
    const createdSeries = await post(seriesPath, seriesBody);
    expect(createdSeries.status).toBe(201);
    const { id: seriesId } = await json(createdSeries, idResponse);

    const changePath = seriesPath + '/' + seriesId + '/change';
    for (const invalid of [
      { revision: 1, action: 'PAUSE' },
      { revision: 1, action: 'PAUSE', from: 'bad' },
      { revision: 1, action: 'PAUSE', from: '2027-02-02', until: '2027-02-01' },
      { revision: 1, action: 'RESET', scope: 'ALL' },
      { revision: 1, action: 'EDIT', scope: 'FUTURE' },
      { revision: 1, action: 'EDIT', scope: 'ONE', slot: '2027-01-02', amount: '0' },
      { revision: 1, action: 'EDIT', scope: 'ONE', slot: '2027-01-02', date: 'bad' },
      { revision: 1, action: 'UNKNOWN', scope: 'ONE', slot: '2027-01-02' },
    ]) {
      expect((await post(changePath, invalid)).status).toBe(400);
    }
    const pause = { revision: 1, action: 'PAUSE', from: '2027-02-01' };
    expect((await post(changePath, { ...pause, from: 'bad' }, viewer)).status).toBe(400);
    expect((await post(changePath, pause, viewer)).status).toBe(403);
    expect((await post(changePath, pause)).status).toBe(201);

    // Импорт и экспорт: строки, выбор, подтверждение и период.
    const importPath = root + '/operations/import';
    const row = { kind: 'INCOME', date: '2027-01-10', amount: '10000', accountId: debit };
    expect((await anonymous(importPath, { rows: [] })).status).toBe(401);
    for (const invalid of [
      { rows: [] },
      { rows: [{ ...row, kind: 'TRANSFER' }] },
      { rows: [{ ...row, date: 'bad' }] },
      { rows: [{ ...row, amount: '0' }] },
      { rows: [{ ...row, amount: '01' }] },
      { rows: [{ ...row, accountId: 'bad' }] },
      { rows: [{ ...row, splits: [] }] },
      { rows: [row], selected: [1] },
      { rows: [row], selected: [] },
      { rows: [row], selected: [0, 0] },
      { rows: [row], confirm: 'token' },
    ]) {
      expect((await post(importPath, invalid)).status).toBe(400);
    }
    expect((await post(importPath, { rows: [{ ...row, amount: 10000 }] }, viewer)).status).toBe(400);
    expect((await post(importPath, { rows: [row] }, viewer)).status).toBe(403);
    const preview = await post(importPath, { rows: [row] });
    expect(preview.ok).toBe(true);
    expect((await json(preview, importPreviewResponseSchema)).token).toMatch(/^[a-f0-9]{64}$/);
    expect((await post(importPath, { rows: [row], confirm: 'wrong', selected: [0] })).status).toBe(409);

    const exportPath = '/exchange/export';
    const exportBody = { from: '2026-12-01', to: '2026-12-31', portfolios: [id] };
    expect((await anonymous(exportPath, { portfolios: [] })).status).toBe(401);
    for (const invalid of [
      { ...exportBody, from: 'bad' },
      { ...exportBody, to: 'bad' },
      { ...exportBody, portfolios: [] },
      { ...exportBody, portfolios: ['bad'] },
      { ...exportBody, from: '2027-01-02', to: '2027-01-01' },
      { ...exportBody, accounts: ['bad'] },
      { ...exportBody, categories: ['bad'] },
    ]) {
      expect((await post(exportPath, invalid)).status).toBe(400);
    }
  });
}
