import {
  accountSchema,
  analyticsReportSchema,
  detailedProjectionDayListSchema,
  goalViewListSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { test, expect } from 'vitest';
import { api, json, origin, post, sessionCookie } from './http';

export function accountTests(cookie: () => string) {
  test('Валютный остаток переоценивается, факт и перевод сохраняют курс', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Валюты' }), portfolioPresentSchema);
    const path = '/' + id + '/accounts';
    const at = async (date: string) =>
      (await json(await call('?date=' + date), workspaceDataSchema)).portfolios.find((p) => p.id === id)!;
    const opening = '2025-01-01';
    const create = {
      name: 'Доллары',
      typeId: types.find((t) => t.base === 'DEBIT')!.id,
      balance: '2',
      opening,
      currency: 'USD',
    };
    expect((await call(path, create)).status).toBe(400);
    expect((await call(path, { ...create, micros: '90500000' })).status).toBe(200);
    expect((await call(path, { ...create, name: 'Рубли', currency: 'RUB', balance: '0' })).status).toBe(200);
    const p = await at(opening);
    const usd = p.accounts.find((a) => a.currency === 'USD')!;
    const rub = p.accounts.find((a) => a.currency === 'RUB')!;
    expect(p.totals.net).toBe('181');
    const endpoint = path + '/' + usd.id;
    const input = {
      name: 'Обмен',
      since: opening,
      movement: { kind: 'TRANSFER_OUT', minor: '1', other: rub.id, received: '91', revision: 1 },
    };
    const { token } = await json(await call('/' + id + '/invitations', { role: 'VIEWER' }), invitationResponse);
    const invited = await post('/api/auth/register', {
      email: 'currency-viewer@example.test',
      password: 'Currency viewer account 2026',
      invite: token,
    });
    expect((await api(sessionCookie(invited), endpoint, input)).status).toBe(403);
    const other = await json(await call('', { name: 'Другая валюта' }), portfolioPresentSchema);
    expect((await call('/' + other.id + '/accounts/' + usd.id, input)).status).toBe(404);
    expect(
      (
        await call(endpoint, {
          ...input,
          since: '2099-12-31',
          micros: '50000000',
          movement: { kind: 'RATE', revision: 1 },
        })
      ).status,
    ).toBe(400);
    expect((await call(endpoint, input)).status).toBe(204);
    expect((await call(endpoint, input)).status).toBe(409);
    expect((await at(opening)).totals.net).toBe('182');
    const leg = (await at(opening)).accounts.find((a) => a.id === usd.id)!.fx!.entries[1]!;
    expect((await call('/' + id + '/operations/lifecycle', { action: 'TRASH', ids: [leg.peer] })).status).toBe(400);
    const since = '2025-01-02';
    expect(
      (await call(endpoint, { name: 'Курс', since, micros: '92000000', movement: { kind: 'RATE', revision: 3 } }))
        .status,
    ).toBe(204);
    expect((await at(opening)).totals.net).toBe('182');
    const after = await at(since);
    expect(after.totals).toMatchObject({ net: '183', free: '183' });
    expect(after.rows.filter((row) => row.actual).every((row) => row.expense === '0' && row.income === '0')).toBe(
      true,
    );
    expect(after.accounts.find((a) => a.id === usd.id)!.fx!.entries[1]).toMatchObject({
      rub: '-91',
      minor: '-1',
      micros: '90500000',
    });
  });
  test('Общий курс переоценивает два счёта и открытый план, не переписывая факт', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Общая котировка' }), portfolioPresentSchema);
    const root = '/' + id;
    const path = root + '/accounts';
    const opening = '2025-01-01',
      since = '2025-01-02';
    const create = {
      name: 'Первая карта',
      balance: '1000',
      currency: 'USD',
      typeId: types.find((t) => t.base === 'DEBIT')!.id,
      opening,
    };
    const at = async (date: string) =>
      (await json(await call('?date=' + date), workspaceDataSchema)).portfolios.find((p) => p.id === id)!;
    expect((await call(path, { ...create, micros: '90000000' })).status).toBe(200);
    expect((await call(path, { ...create, name: 'Вторая карта' })).status).toBe(200);
    const [a, b] = (await at(opening)).accounts;
    const first = path + '/' + a!.id,
      second = path + '/' + b!.id;
    expect(
      (
        await call(first, {
          name: 'Книга',
          since: opening,
          movement: { kind: 'EXPENSE', minor: '100', revision: 1 },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await call(second, {
          name: 'Абонемент',
          since: '2099-01-01',
          movement: { kind: 'PLAN_EXPENSE', minor: '200', revision: 1 },
        })
      ).status,
    ).toBe(204);
    expect((await at(opening)).totals.net).toBe('171000');
    expect(
      (await call(first, { name: 'Курс', since, micros: '100000000', movement: { kind: 'RATE', revision: 2 } }))
        .status,
    ).toBe(204);
    const after = await at(since);
    expect(after.totals).toMatchObject({ net: '190000', free: '190000' });
    expect(after.accounts.map((a) => a.balance).sort()).toEqual(['100000', '90000']);
    expect((await at(opening)).totals.net).toBe('171000');
    const book = after.accounts.find((x) => x.id === b!.id)!.fx!;
    expect(book.plans![0]).toMatchObject({ minor: '200', rub: '20000', rateDate: since });
    const stats = await json(
      await call('/analytics?portfolio=' + id + '&from=2025-01-01&to=2025-01-31&today=' + since),
      analyticsReportSchema,
    );
    expect(stats.stats).toMatchObject({ expense: '9000', income: '0' });
    const forecast = await json(
      await call('/forecast?portfolio=' + id + '&start=2099-01-01&today=2099-01-01&months=1&metric=free'),
      detailedProjectionDayListSchema,
    );
    expect(forecast[0]!.close).toBe('170000');
    expect(
      (
        await call(root + '/goals', {
          name: 'Отпуск',
          targetAmount: '300000',
          targetDate: '2027-12-01',
          accountIds: [a!.id, b!.id],
          contributions: [],
        })
      ).status,
    ).toBe(201);
    expect((await json(await call(root + '/goals?today=' + since), goalViewListSchema))[0]!.saved).toBe('190000');
    expect(
      (
        await call(second, {
          name: 'Исполнение',
          since: '2026-12-12',
          movement: { kind: 'EXECUTE', planId: book.plans![0]!.id, revision: 4 },
        })
      ).status,
    ).toBe(204);
    expect((await at('2026-12-12')).totals.net).toBe('170000');
  });
  test('account creation returns Account at opening and caches the original snapshot for idempotency', async () => {
    const { id, types } = await json(
      await api(cookie(), '', { name: 'Ответ создания счёта' }),
      portfolioPresentSchema,
    );
    const call = (path: string, data?: object, key?: string) =>
      fetch(origin + '/api/portfolios/' + id + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          cookie: cookie(),
          origin,
          ...(data ? { 'content-type': 'application/json' } : {}),
          ...(key ? { 'idempotency-key': key } : {}),
        },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    const opening = '2025-01-01';
    const input = {
      name: 'Основной счёт',
      typeId: types.find((type) => type.base === 'DEBIT')!.id,
      opening,
      balance: '150000',
      limit: '0',
      free: true,
    };
    const key = 'account-create-idempotent-key';
    const created = await call('/accounts', input, key);
    expect(created.status).toBe(200);
    const account = await json(created, accountSchema);
    const projection = await json(
      await api(cookie(), '?date=' + opening + '&today=' + opening),
      workspaceDataSchema,
    );
    const expected = projection.portfolios
      .find((item) => item.id === id)!
      .accounts.find((item) => item.id === account.id);
    expect(expected).toBeDefined();
    expect(account).toEqual(expected);
    expect(account).toMatchObject({ name: 'Основной счёт', base: 'DEBIT', balance: '150000', limit: '0' });
    expect(account.flags.free).toBe(true);

    const update = await call('/accounts/' + account.id, {
      name: 'Переименованный',
      since: opening,
      renameOnly: true,
    });
    expect(update.status).toBe(204);
    const replay = await call('/accounts', input, key);
    expect(replay.status).toBe(200);
    expect(await json(replay, accountSchema)).toEqual(account);
    expect((await call('/accounts', { ...input, name: 'Другой' }, key)).status).toBe(409);
    const workspace = await json(
      await api(cookie(), '?date=' + opening + '&today=' + opening),
      workspaceDataSchema,
    );
    expect(workspace.portfolios.find((item) => item.id === id)!.accounts).toHaveLength(1);
  });

  test('bank directory is portfolio-scoped and accounts reference banks', async () => {
    const { id, types } = await json(await api(cookie(), '', { name: 'Банки счетов' }), portfolioPresentSchema);
    const root = '/' + id;
    const opening = '2025-01-01';
    const other = await json(await api(cookie(), '', { name: 'Другой банк' }), portfolioPresentSchema);
    const createBank = async (portfolioId: string, name: string) => {
      const response = await api(cookie(), '/' + portfolioId + '/banks', { name });
      return { response, id: response.ok ? (await json(response, idResponse)).id : null };
    };

    const bank = await createBank(id, '  Т-Банк  ');
    expect(bank.response.status).toBe(200);
    expect(bank.id).toBeTruthy();
    expect((await createBank(id, 'т-банк')).response.status).toBe(409);
    expect((await createBank(id, '')).response.status).toBe(400);
    expect((await createBank(id, 'x'.repeat(81))).response.status).toBe(400);
    expect((await createBank(id, 'Банк\u0007')).response.status).toBe(400);
    const otherBank = await createBank(other.id, 'Сбербанк');
    expect(otherBank.response.status).toBe(200);

    const created = await api(cookie(), root + '/accounts', {
      name: 'Кредитка',
      bankId: bank.id,
      typeId: types.find((type) => type.base === 'CREDIT')!.id,
      opening,
      balance: '-100000',
      limit: '500000',
    });
    expect(created.status).toBe(200);
    const account = await json(created, accountSchema);
    expect(account).toMatchObject({
      name: 'Кредитка',
      bank: { id: bank.id, name: 'Т-Банк' },
      base: 'CREDIT',
    });
    const projection = await json(
      await api(cookie(), '?date=' + opening + '&today=' + opening),
      workspaceDataSchema,
    );
    const portfolio = projection.portfolios.find((item) => item.id === id)!;
    expect(portfolio.banks).toEqual([{ id: bank.id, name: 'Т-Банк' }]);
    expect(portfolio.accounts.find((item) => item.id === account.id)?.bank).toEqual({
      id: bank.id,
      name: 'Т-Банк',
    });

    expect((await api(cookie(), root + '/banks/' + bank.id, { name: 'Альфа-Банк' })).status).toBe(204);
    let current = await json(await api(cookie(), '?date=' + opening + '&today=' + opening), workspaceDataSchema);
    expect(
      current.portfolios.find((item) => item.id === id)!.accounts.find((item) => item.id === account.id)!.bank,
    ).toEqual({ id: bank.id, name: 'Альфа-Банк' });

    const endpoint = root + '/accounts/' + account.id;
    expect((await api(cookie(), endpoint, { name: 'Кредитка', since: opening, renameOnly: true })).status).toBe(
      204,
    );
    current = await json(await api(cookie(), '?date=' + opening + '&today=' + opening), workspaceDataSchema);
    expect(
      current.portfolios.find((item) => item.id === id)!.accounts.find((item) => item.id === account.id)!.bank,
    ).toEqual({ id: bank.id, name: 'Альфа-Банк' });

    expect(
      (
        await api(cookie(), endpoint, {
          name: 'Кредитка',
          bankId: otherBank.id,
          since: opening,
          renameOnly: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (await api(cookie(), endpoint, { name: 'Кредитка', bankId: null, since: opening, renameOnly: true })).status,
    ).toBe(204);
    current = await json(await api(cookie(), '?date=' + opening + '&today=' + opening), workspaceDataSchema);
    expect(
      current.portfolios.find((item) => item.id === id)!.accounts.find((item) => item.id === account.id)!.bank,
    ).toBeNull();

    expect(
      (await api(cookie(), endpoint, { name: 'Кредитка', bankId: bank.id, since: opening, renameOnly: true }))
        .status,
    ).toBe(204);
    expect((await api(cookie(), root + '/banks/' + bank.id + '/remove', {})).status).toBe(204);
    current = await json(await api(cookie(), '?date=' + opening + '&today=' + opening), workspaceDataSchema);
    expect(current.portfolios.find((item) => item.id === id)!.banks).toEqual([]);
    expect(
      current.portfolios.find((item) => item.id === id)!.accounts.find((item) => item.id === account.id)!.bank,
    ).toBeNull();
  });

  test('currency and credit account creation responses match the opening projection', async () => {
    const { id, types } = await json(await api(cookie(), '', { name: 'Валюты и лимит' }), portfolioPresentSchema);
    const root = '/' + id;
    const opening = '2025-01-01';
    const usd = await api(cookie(), root + '/accounts', {
      name: 'Доллары',
      typeId: types.find((type) => type.base === 'DEBIT')!.id,
      opening,
      balance: '2',
      currency: 'USD',
      micros: '90500000',
    });
    expect(usd.status).toBe(200);
    const usdAccount = await json(usd, accountSchema);
    expect(usdAccount.currency).toBe('USD');
    expect(usdAccount.fx?.entries[0]).toMatchObject({ kind: 'OPEN', minor: '2', rub: '181' });
    const credit = await api(cookie(), root + '/accounts', {
      name: 'Карта',
      typeId: types.find((type) => type.base === 'CREDIT')!.id,
      opening,
      balance: '-100000',
      limit: '500000',
    });
    expect(credit.status).toBe(200);
    const creditAccount = await json(credit, accountSchema);
    expect(creditAccount).toMatchObject({
      name: 'Карта',
      base: 'CREDIT',
      balance: '-100000',
      limit: '500000',
    });
    const projection = await json(
      await api(cookie(), '?date=' + opening + '&today=' + opening),
      workspaceDataSchema,
    );
    const accounts = projection.portfolios.find((item) => item.id === id)!.accounts;
    expect(usdAccount).toEqual(accounts.find((item) => item.id === usdAccount.id));
    expect(creditAccount).toEqual(accounts.find((item) => item.id === creditAccount.id));
  });

  test('accounts stay in one portfolio and retain dated rules and exact initial balances', async () => {
    const call = (path: string, data?: object) => api(cookie(), path, data);
    const { id, types } = await json(await call('', { name: 'Бюджет' }), portfolioPresentSchema);
    expect(types).toHaveLength(9);
    const { id: other } = await json(await call('', { name: 'Другой' }), portfolioPresentSchema);
    const path = '/' + id;
    const at = async (date: string) =>
      (await json(await call('?date=' + date), workspaceDataSchema)).portfolios.find((item) => item.id === id)!;
    const custom = {
      name: 'Резерв',
      base: 'SAVINGS',
      free: false,
      savings: true,
      net: true,
      icon: '🪙',
      color: '#118855',
      since: '2026-01-01',
    };
    expect((await call(path + '/types', custom)).ok).toBe(true);
    const typeId = (await at(custom.since)).types.find((t) => t.name === custom.name)!.id;
    const create = { name: 'Ремонт', balance: '50000000', opening: custom.since, typeId };
    expect((await call('/' + other + '/accounts', create)).status).toBe(404);
    expect((await call(path + '/accounts', { ...create, currency: 'USD' })).status).toBe(400);
    expect((await call(path + '/accounts', { ...create, opening: '2026-02-29' })).status).toBe(400);
    expect((await call(path + '/accounts', create)).ok).toBe(true);
    expect((await call(path + '/accounts', { ...create, name: 'Отдых', free: false })).ok).toBe(true);
    expect((await call(path + '/types/' + typeId, { ...custom, since: '2026-07-01', free: true })).ok).toBe(true);
    expect((await at('2026-06-30')).totals).toMatchObject({ free: '0', savings: '100000000', net: '100000000' });
    const july = await at('2026-07-01');
    expect(july.totals.free).toBe('50000000');
    const account = july.accounts.find((a) => a.name === 'Отдых')!;
    expect(account.flags.free).toBe(false);
    const endpoint = path + '/accounts/' + account.id;
    expect((await call(endpoint, { ...create, free: null, since: '2025-12-01' })).status).toBe(400);
    expect((await call(endpoint, { ...create, free: null, since: '2026-08-01' })).ok).toBe(true);
    expect((await at('2026-08-01')).totals.free).toBe('100000000');
    expect((await at('2026-07-31')).totals.free).toBe('50000000');
  });
}
