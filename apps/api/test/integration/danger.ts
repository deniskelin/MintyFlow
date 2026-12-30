import { randomUUID } from 'node:crypto';
import {
  adminUsersSchema,
  dangerOverviewSchema,
  dataArchiveJobSchema,
  historyRowListSchema,
  idResponse,
  invitationResponse,
  movePreviewSchema,
  portfolioPresentSchema,
  scenarioListSchema,
  registerResponseSchema,
  snapshotListSchema,
  statementComparisonSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { withTestDatabase } from './database';
import { api, json, origin, post } from './http';

const password = 'MintyFlow test fixture 2026';

function sessionCookie(response: Response) {
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  expect(cookie.startsWith('mintyflow_session=')).toBe(true);
  return cookie;
}

async function session(cookie: string) {
  const response = await fetch(origin + '/api/auth/session', { headers: { cookie } });
  expect(response.status).toBe(200);
  return (await response.json()) as { user: { id: string; email: string | null; isAdmin: boolean } | null };
}

async function hub(admin: string) {
  return await json(
    await api(admin, '', { name: 'Приглашения ' + randomUUID().slice(0, 8) }),
    portfolioPresentSchema,
  );
}

async function invite(inviter: string, portfolioId: string, email: string, role = 'MANAGER') {
  const link = await json(await api(inviter, '/' + portfolioId + '/invitations', { role }), invitationResponse);
  const response = await post('/api/auth/register', { email, password, invite: link.token });
  expect(response.status).toBe(201);
  const { user } = await json(response, registerResponseSchema);
  return { cookie: sessionCookie(response), user };
}

async function join(cookie: string, inviter: string, portfolioId: string, role = 'VIEWER') {
  const link = await json(await api(inviter, '/' + portfolioId + '/invitations', { role }), invitationResponse);
  expect((await api(cookie, '/accept', { token: link.token })).status).toBe(201);
}

const overview = async (cookie: string) =>
  await json(await fetch(origin + '/api/auth/danger', { headers: { cookie } }), dangerOverviewSchema);

const danger = (cookie: string, action: 'reset' | 'delete-account', body: object) =>
  fetch(origin + '/api/auth/danger/' + action, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const workspace = async (cookie: string) =>
  await json(await fetch(origin + '/api/portfolios', { headers: { cookie } }), workspaceDataSchema);

function operate(cookie: string, portfolioId: string) {
  return (path = '', body?: object) => api(cookie, '/' + portfolioId + path, body);
}

type ForeignAccountState = {
  creditAuthorId: string | null;
  statementUserIds: (string | null)[];
};

type ForeignPortfolioState = {
  lastMove: { userId?: string } | null;
  calendarDismissed: string[];
  calendarSeen: string[];
  account: ForeignAccountState;
};

async function foreignPortfolioState(portfolioId: string, accountName: string): Promise<ForeignPortfolioState> {
  return await withTestDatabase(async (pool) => {
    const portfolio = await pool.query<{
      lastMove: unknown;
      calendarDismissed: string[];
      calendarSeen: string[];
    }>('SELECT "lastMove", "calendarDismissed", "calendarSeen" FROM "Portfolio" WHERE id = $1', [portfolioId]);
    const account = await pool.query<{ credit: unknown; statements: unknown }>(
      `SELECT a."credit", a."statements"
       FROM "Account" a
       JOIN "AccountType" t ON t.id = a."typeId"
       WHERE t."portfolioId" = $1 AND a."name" = $2`,
      [portfolioId, accountName],
    );
    const p = portfolio.rows[0];
    const a = account.rows[0];
    if (!p || !a) throw new Error('Foreign portfolio or account is missing');
    const credit =
      a.credit && typeof a.credit === 'object' && !Array.isArray(a.credit)
        ? (a.credit as { authorId?: unknown })
        : null;
    const statements = Array.isArray(a.statements) ? (a.statements as unknown[]) : [];
    const lastMove =
      p.lastMove && typeof p.lastMove === 'object' && !Array.isArray(p.lastMove)
        ? (p.lastMove as { userId?: string })
        : null;
    return {
      lastMove,
      calendarDismissed: p.calendarDismissed,
      calendarSeen: p.calendarSeen,
      account: {
        creditAuthorId: typeof credit?.authorId === 'string' ? credit.authorId : null,
        statementUserIds: statements.map((entry) => {
          if (!entry || typeof entry !== 'object' || !('userId' in entry)) return null;
          const userId = (entry as { userId?: unknown }).userId;
          return typeof userId === 'string' ? userId : null;
        }),
      },
    };
  });
}

export function dangerTests(cookie: () => string) {
  test('danger overview and reset transfer shared portfolios, permanently remove the rest and keep the account', async () => {
    const admin = cookie();
    const inviter = await hub(admin);
    const suffix = randomUUID().slice(0, 8);
    const email = `reset-${suffix}@family.test`;
    const owner = await invite(admin, inviter.id, email);
    const memberOne = await invite(admin, inviter.id, `reset-m1-${suffix}@family.test`);
    const memberTwo = await invite(admin, inviter.id, `reset-m2-${suffix}@family.test`);

    const create = async (name: string) =>
      await json(await api(owner.cookie, '', { name }), portfolioPresentSchema);
    const personal = await create('Личный активный');
    const archived = await create('Личный архив');
    const trashed = await create('Личный в корзине');
    const shared = await create('Семейный активный');
    const sharedArchived = await create('Семейный архив');
    const sharedDrop = await create('Семейный удаляемый');
    for (const [portfolio, accountName] of [[shared, 'Общий']] as const) {
      const target = operate(owner.cookie, portfolio.id);
      await target('/accounts', {
        name: accountName,
        typeId: portfolio.types.find((type) => type.base === 'DEBIT')!.id,
        opening: '2026-12-01',
        balance: '100000',
        limit: '0',
      });
    }
    const personalTypes = personal.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await operate(owner.cookie, personal.id)('/accounts', {
          name: 'Кошелёк',
          typeId: personalTypes,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const personalAccount = (await workspace(owner.cookie)).portfolios.find((item) => item.id === personal.id)!
      .accounts[0]!.id;
    await operate(owner.cookie, personal.id)('/operations', {
      kind: 'EXPENSE',
      date: '2026-12-10',
      amount: '5000',
      accountId: personalAccount,
    });
    expect((await operate(owner.cookie, archived.id)('/lifecycle', { action: 'ARCHIVE' })).status).toBe(204);
    expect(
      (await operate(owner.cookie, trashed.id)('/lifecycle', { action: 'TRASH', name: trashed.name })).status,
    ).toBe(204);
    await join(memberOne.cookie, owner.cookie, shared.id, 'MANAGER');
    await join(memberTwo.cookie, owner.cookie, shared.id, 'VIEWER');
    await join(memberTwo.cookie, owner.cookie, sharedArchived.id, 'MANAGER');
    expect((await operate(owner.cookie, sharedArchived.id)('/lifecycle', { action: 'ARCHIVE' })).status).toBe(204);
    await join(memberOne.cookie, owner.cookie, sharedDrop.id, 'VIEWER');
    await api(owner.cookie, '/' + shared.id + '/invitations', { role: 'VIEWER' });

    // Пользователь остаётся управляющим в чужом портфеле и его запись там сохраняется после сброса.
    const foreignOwner = await invite(admin, inviter.id, `reset-foreign-${suffix}@family.test`);
    const foreignOwnerPortfolio = await json(
      await api(foreignOwner.cookie, '', { name: 'Портфель владельца' }),
      portfolioPresentSchema,
    );
    await join(owner.cookie, foreignOwner.cookie, foreignOwnerPortfolio.id, 'MANAGER');
    const foreignOp = await json(
      await api(owner.cookie, '/' + foreignOwnerPortfolio.id + '/operations', {
        kind: 'INCOME',
        date: '2026-12-10',
        amount: '1000',
        name: 'Чужой доход',
      }),
      idResponse,
    );
    expect((await api(owner.cookie, '/selection', { ids: [personal.id, shared.id] })).status).toBe(204);

    const info = await overview(owner.cookie);
    expect(info).toMatchObject({
      isLastAdmin: false,
      requiresPassword: true,
      phrases: { reset: 'СБРОСИТЬ', deleteAccount: email },
      summary: { portfolios: 6, active: 3, archived: 2, trashed: 1, accounts: 2, operations: 1 },
    });
    expect(info.shared.map((item) => item.id).sort()).toEqual([shared.id, sharedArchived.id, sharedDrop.id].sort());
    const sharedInfo = info.shared.find((item) => item.id === shared.id)!;
    expect(sharedInfo.archived).toBe(false);
    expect(sharedInfo.members.map((item) => item.id).sort()).toEqual([memberOne.user.id, memberTwo.user.id].sort());
    expect(sharedInfo.members.find((item) => item.id === memberOne.user.id)!.email).toBe(memberOne.user.email);
    expect(sharedInfo.members.find((item) => item.id === memberTwo.user.id)!.email).toBe(memberTwo.user.email);
    expect(info.shared.find((item) => item.id === sharedArchived.id)!.archived).toBe(true);
    expect(info.shared.find((item) => item.id === sharedDrop.id)).toBeTruthy();

    const body = {
      phrase: 'СБРОСИТЬ',
      password,
      transfers: [
        { portfolioId: shared.id, recipientId: memberOne.user.id },
        { portfolioId: sharedArchived.id, recipientId: memberTwo.user.id },
      ],
    };
    expect(
      (
        await fetch(origin + '/api/auth/danger/reset', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(401);
    expect((await danger(owner.cookie, 'reset', { ...body, phrase: 'не та фраза' })).status).toBe(400);
    expect((await danger(owner.cookie, 'reset', { ...body, password: 'wrong' })).status).toBe(401);
    for (const transfers of [
      [...body.transfers, body.transfers[0]!],
      [...body.transfers, { portfolioId: trashed.id, recipientId: memberOne.user.id }],
      [...body.transfers, { portfolioId: personal.id, recipientId: memberOne.user.id }],
      [...body.transfers, { portfolioId: shared.id, recipientId: randomUUID() }],
    ]) {
      expect((await danger(owner.cookie, 'reset', { ...body, transfers })).status).toBe(400);
    }
    expect((await overview(owner.cookie)).summary).toMatchObject({ portfolios: 5 + 1 });
    const exportResponse = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: owner.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    expect(exportResponse.status).toBe(201);
    const exportJob = await json(exportResponse, dataArchiveJobSchema);
    let exportStatus = exportJob.status;
    for (let attempt = 0; attempt < 100 && !['READY', 'FAILED'].includes(exportStatus); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const jobResponse = await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}`, {
        headers: { cookie: owner.cookie },
      });
      exportStatus = (await json(jobResponse, dataArchiveJobSchema)).status;
    }
    expect(exportStatus).toBe('READY');
    const success = await danger(owner.cookie, 'reset', { ...body, phrase: ' сбросить ' });
    expect(success.status).toBe(204);
    const remainingJobs = await withTestDatabase(async (pool) => {
      const result = await pool.query<{ count: string }>(
        'SELECT count(*) FROM "DataArchiveJob" WHERE "userId" = $1::uuid',
        [owner.user.id],
      );
      return Number(result.rows[0]?.count ?? 0);
    });
    expect(remainingJobs).toBe(0);
    const downloadAfterReset = await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}/download`, {
      headers: { cookie: owner.cookie },
    });
    expect(downloadAfterReset.status).toBe(404);

    const after = await workspace(owner.cookie);
    expect(after.onboarded).toBe(false);
    expect(after.trash).toEqual([]);
    expect(after.allSelected).toBe(true);
    expect(after.portfolios.map((item) => item.id).sort()).toEqual(
      [shared.id, sharedArchived.id, foreignOwnerPortfolio.id, inviter.id].sort(),
    );
    expect(after.portfolios.find((item) => item.id === inviter.id)!.role).toBe('MANAGER');
    expect(after.portfolios.find((item) => item.id === shared.id)!.role).toBe('MANAGER');
    expect(after.portfolios.find((item) => item.id === sharedArchived.id)!.role).toBe('MANAGER');
    expect(after.portfolios.find((item) => item.id === foreignOwnerPortfolio.id)!.role).toBe('MANAGER');
    for (const id of [personal.id, archived.id, trashed.id, sharedDrop.id]) {
      expect((await api(owner.cookie, '/' + id + '/settings', { name: 'Нельзя' })).status).toBe(404);
    }
    expect((await api(owner.cookie, '/' + foreignOwnerPortfolio.id + '/operations/history')).status).toBe(200);
    const foreignHistory = await json(
      await api(owner.cookie, '/' + foreignOwnerPortfolio.id + '/operations/history'),
      historyRowListSchema,
    );
    expect(foreignHistory.find((item) => item.id === foreignOp.id)!.author).toBe(email);
    const foreignForOwner = await workspace(foreignOwner.cookie);
    expect(foreignForOwner.portfolios.some((item) => item.id === foreignOwnerPortfolio.id)).toBe(true);
    expect(foreignForOwner.portfolios.find((item) => item.id === foreignOwnerPortfolio.id)!.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ email, role: 'MANAGER' })]),
    );
    expect((await session(owner.cookie)).user).toMatchObject({ email, isAdmin: false });

    const moved = await workspace(memberOne.cookie);
    expect(moved.portfolios.find((item) => item.id === shared.id)).toMatchObject({ role: 'OWNER', invites: 0 });
    expect(moved.portfolios.find((item) => item.id === shared.id)!.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ email, role: 'MANAGER' })]),
    );
    expect(moved.portfolios.some((item) => item.id === sharedDrop.id)).toBe(false);
    const movedArchive = await workspace(memberTwo.cookie);
    expect(movedArchive.portfolios.find((item) => item.id === sharedArchived.id)).toMatchObject({
      role: 'OWNER',
      archived: true,
    });
    // После сброса вход и пароль не изменились.
    const login = await post('/api/auth/login', { email, password });
    expect(login.status).toBe(200);
  });

  test('account deletion transfers or removes owned portfolios, anonymizes authorship and frees the email', async () => {
    const admin = cookie();
    const inviter = await hub(admin);
    const suffix = randomUUID().slice(0, 8);
    const email = `delete-${suffix}@family.test`;
    const leaving = await invite(admin, inviter.id, email);
    const successor = await invite(admin, inviter.id, `delete-b-${suffix}@family.test`);

    const create = async (cookieValue: string, name: string) =>
      await json(await api(cookieValue, '', { name }), portfolioPresentSchema);
    const personal = await create(leaving.cookie, 'Личный');
    const transferred = await create(leaving.cookie, 'Передаваемый');
    const dropped = await create(leaving.cookie, 'Удаляемый общий');
    await join(successor.cookie, leaving.cookie, transferred.id, 'MANAGER');
    await join(successor.cookie, leaving.cookie, dropped.id, 'VIEWER');
    await api(leaving.cookie, '/' + transferred.id + '/invitations', { role: 'VIEWER' });

    const foreign = await create(successor.cookie, 'Портфель наследника');
    await join(leaving.cookie, successor.cookie, foreign.id, 'MANAGER');
    const foreignTypes = foreign.types.find((type) => type.base === 'DEBIT')!.id;
    expect(
      (
        await operate(leaving.cookie, foreign.id)('/accounts', {
          name: 'Общий счёт',
          typeId: foreignTypes,
          opening: '2026-12-01',
          balance: '500000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    const foreignAccount = (await workspace(successor.cookie)).portfolios.find((item) => item.id === foreign.id)!
      .accounts[0]!.id;
    const operationId = await json(
      await operate(leaving.cookie, foreign.id)('/operations', {
        kind: 'EXPENSE',
        name: 'Общий расход',
        date: '2026-12-11',
        amount: '10000',
        accountId: foreignAccount,
      }),
      idResponse,
    );
    expect(
      (
        await operate(leaving.cookie, foreign.id)('/operations/' + operationId.id + '/confirm', {
          accountId: foreignAccount,
          date: '2026-12-11',
          amount: '10000',
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await operate(leaving.cookie, foreign.id)('/series', {
          name: 'Регулярный доход',
          kind: 'INCOME',
          amount: '1000',
          schedule: { start: '2027-01-10', unit: 'DAY', count: 1 },
        })
      ).status,
    ).toBe(201);
    expect(
      (await operate(leaving.cookie, foreign.id)('/snapshots', { name: 'Снимок', today: '2026-12-12' })).status,
    ).toBe(201);
    expect(
      (await operate(leaving.cookie, foreign.id)('/scenarios', { name: 'Сценарий', changes: [] })).status,
    ).toBe(201);

    const before = await json(
      await operate(successor.cookie, foreign.id)('/operations/history'),
      historyRowListSchema,
    );
    const beforeRow = before.find((item) => item.id === operationId.id)!;
    expect(beforeRow.author).toBe(email);
    expect(beforeRow.payments[0]!.author).toBe(email);
    expect(beforeRow.changes.every((item) => item.author === email)).toBe(true);

    const body = {
      phrase: email,
      password,
      transfers: [{ portfolioId: transferred.id, recipientId: successor.user.id }],
    };
    expect((await danger(leaving.cookie, 'delete-account', { ...body, phrase: 'Не та фраза' })).status).toBe(400);
    expect((await danger(leaving.cookie, 'delete-account', { ...body, password: 'wrong' })).status).toBe(401);
    expect((await session(leaving.cookie)).user).toMatchObject({ email });

    const deleted = await danger(leaving.cookie, 'delete-account', { ...body, phrase: ' ' + email.toUpperCase() });
    expect(deleted.status).toBe(204);
    expect(deleted.headers.get('set-cookie')).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await session(leaving.cookie)).user).toBeNull();

    const successorState = await workspace(successor.cookie);
    expect(successorState.portfolios.find((item) => item.id === transferred.id)).toMatchObject({
      role: 'OWNER',
      invites: 0,
    });
    expect(successorState.portfolios.find((item) => item.id === transferred.id)!.members).toEqual([]);
    expect(successorState.portfolios.some((item) => item.id === dropped.id)).toBe(false);
    expect(successorState.portfolios.some((item) => item.id === foreign.id)).toBe(true);
    expect(successorState.portfolios.find((item) => item.id === foreign.id)!.members).toEqual([]);
    expect((await api(successor.cookie, '/' + personal.id + '/settings', { name: 'Нельзя' })).status).toBe(404);

    const after = await json(
      await operate(successor.cookie, foreign.id)('/operations/history'),
      historyRowListSchema,
    );
    const afterRow = after.find((item) => item.id === operationId.id)!;
    expect(afterRow.author).toBe('Удалённый участник');
    expect(afterRow.payments[0]!.author).toBe('Удалённый участник');
    expect(afterRow.changes.every((item) => item.author === 'Удалённый участник')).toBe(true);
    expect((await operate(successor.cookie, foreign.id)('/snapshots')).status).toBe(200);
    expect(
      (await json(await operate(successor.cookie, foreign.id)('/snapshots'), snapshotListSchema)).length,
    ).toBeGreaterThan(0);
    expect(
      (await json(await operate(successor.cookie, foreign.id)('/scenarios'), scenarioListSchema)).length,
    ).toBeGreaterThan(0);

    expect((await post('/api/auth/login', { email, password })).status).toBe(401);
    const again = await invite(admin, inviter.id, email);
    expect(again.user.email).toBe(email);
  });

  test('account deletion cleans calendar, last move and credit JSON references in foreign portfolios', async () => {
    const admin = cookie();
    const inviter = await hub(admin);
    const suffix = randomUUID().slice(0, 8);
    const leaving = await invite(admin, inviter.id, `cleanup-leaving-${suffix}@family.test`);
    const successor = await invite(admin, inviter.id, `cleanup-owner-${suffix}@family.test`);
    const foreign = await json(
      await api(successor.cookie, '', { name: 'Портфель с общими данными' }),
      portfolioPresentSchema,
    );
    await join(leaving.cookie, successor.cookie, foreign.id, 'MANAGER');
    const call = operate(leaving.cookie, foreign.id);
    const debitType = foreign.types.find((type) => type.base === 'DEBIT')!.id;
    const creditType = foreign.types.find((type) => type.base === 'CREDIT')!.id;
    expect(
      (
        await call('/accounts', {
          name: 'Дебет',
          typeId: debitType,
          opening: '2026-12-01',
          balance: '100000',
          limit: '0',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call('/accounts', {
          name: 'Кредит',
          typeId: creditType,
          opening: '2026-12-01',
          balance: '-100000',
          limit: '500000',
        })
      ).ok,
    ).toBe(true);
    const initial = await workspace(successor.cookie);
    const initialForeign = initial.portfolios.find((item) => item.id === foreign.id)!;
    const debit = initialForeign.accounts.find((account) => account.name === 'Дебет')!;
    const credit = initialForeign.accounts.find((account) => account.name === 'Кредит')!;

    for (const member of [successor.cookie, leaving.cookie]) {
      expect((await api(member, '/' + foreign.id + '/calendar', { action: 'SEEN' })).status).toBe(201);
      expect((await api(member, '/' + foreign.id + '/calendar', { action: 'DISMISS' })).status).toBe(201);
    }

    const planned = await json(
      await call('/operations', {
        kind: 'EXPENSE',
        name: 'Перенос для проверки',
        date: '2026-12-13',
        amount: '1000',
        accountId: debit.id,
      }),
      idResponse,
    );
    const move = {
      id: planned.id,
      from: '2026-12-13',
      to: '2026-12-14',
      scope: 'ONE',
      start: '2026-12-01',
      today: '2026-12-12',
      months: 1,
    };
    const movePath = '/' + foreign.id + '/calendar/move';
    const preview = await json(await api(leaving.cookie, movePath, move), movePreviewSchema);
    expect((await api(leaving.cookie, movePath, { ...move, confirm: preview.token })).ok).toBe(true);

    const creditPath = '/' + foreign.id + '/credit/' + credit.id;
    expect(
      (
        await api(leaving.cookie, creditPath, {
          revision: 0,
          source: debit.id,
          start: '2026-12-01',
          cap: '500000',
          manual: [{ due: '2026-12-25', amount: '100000' }],
        })
      ).status,
    ).toBe(201);
    const beforeStatement = await workspace(successor.cookie);
    const creditAccount = beforeStatement.portfolios
      .find((item) => item.id === foreign.id)!
      .accounts.find((account) => account.id === credit.id)!;
    const statement = {
      revision: creditAccount.creditRevision,
      debt: '100000',
      available: '400000',
      minimum: '0',
      interest: '0',
      free: '400000',
      due: '2026-12-25',
      grace: '0',
      charged: false,
    };
    const comparison = await json(
      await api(leaving.cookie, creditPath + '/statement', statement),
      statementComparisonSchema,
    );
    expect(
      (
        await api(leaving.cookie, creditPath + '/statement', {
          ...statement,
          confirm: true,
          expected: comparison.previous,
        })
      ).status,
    ).toBe(201);

    const beforeDb = await foreignPortfolioState(foreign.id, 'Кредит');
    expect(beforeDb.calendarSeen.sort()).toEqual([leaving.user.id, successor.user.id].sort());
    expect(beforeDb.calendarDismissed.sort()).toEqual([leaving.user.id, successor.user.id].sort());
    expect(beforeDb.lastMove?.userId).toBe(leaving.user.id);
    expect(beforeDb.account.creditAuthorId).toBe(leaving.user.id);
    expect(beforeDb.account.statementUserIds).toContain(leaving.user.id);

    const beforeDelete = await workspace(successor.cookie);
    const foreignBefore = beforeDelete.portfolios.find((item) => item.id === foreign.id)!;
    const balancesBefore = foreignBefore.accounts.map((account) => ({
      id: account.id,
      balance: account.balance,
      limit: account.limit,
      statements: account.statements.length,
    }));
    const creditsBefore = foreignBefore.credits;

    const deleted = await danger(leaving.cookie, 'delete-account', {
      phrase: leaving.user.email,
      password,
      transfers: [],
    });
    expect(deleted.status).toBe(204);

    const afterDb = await foreignPortfolioState(foreign.id, 'Кредит');
    expect(afterDb.lastMove).toBeNull();
    expect(afterDb.calendarSeen).toEqual([successor.user.id]);
    expect(afterDb.calendarDismissed).toEqual([successor.user.id]);
    expect(afterDb.account.creditAuthorId).toBeNull();
    expect(afterDb.account.statementUserIds).toEqual([null]);
    expect(JSON.stringify(afterDb)).not.toContain(leaving.user.id);

    // Портфель и кредитный отчёт другого участника читаются по контракту после очистки ссылок.
    const after = await workspace(successor.cookie);
    const foreignAfter = after.portfolios.find((item) => item.id === foreign.id)!;
    expect(
      foreignAfter.accounts.map((account) => ({
        id: account.id,
        balance: account.balance,
        limit: account.limit,
        statements: account.statements.length,
      })),
    ).toEqual(balancesBefore);
    expect(foreignAfter.credits).toEqual(creditsBefore);
    expect(foreignAfter.accounts.find((account) => account.id === credit.id)!.statements).toHaveLength(1);
  });

  test('active archive jobs block reset and deletion while a running export is removed on reset', async () => {
    const admin = cookie();
    const inviter = await hub(admin);
    const suffix = randomUUID().slice(0, 8);
    const owner = await invite(admin, inviter.id, `archive-reset-${suffix}@family.test`);
    const exportResponse = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: owner.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    expect(exportResponse.status).toBe(201);
    const exportJob = await json(exportResponse, dataArchiveJobSchema);
    let exportStatus = exportJob.status;
    for (let attempt = 0; attempt < 100 && !['READY', 'FAILED'].includes(exportStatus); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const jobResponse = await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}`, {
        headers: { cookie: owner.cookie },
      });
      exportStatus = (await json(jobResponse, dataArchiveJobSchema)).status;
    }
    expect(exportStatus).toBe('READY');
    const archive = Buffer.from(
      await (
        await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}/download`, {
          headers: { cookie: owner.cookie },
        })
      ).arrayBuffer(),
    );
    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: owner.cookie, origin, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(previewResponse.status, await previewResponse.clone().text()).toBe(201);
    const preview = (await previewResponse.json()) as { jobId: string; token: string };
    await withTestDatabase(async (pool) => {
      await pool.query(`UPDATE "DataArchiveJob" SET status = 'APPLYING' WHERE id = $1::uuid`, [preview.jobId]);
      await pool.query(
        `UPDATE "DataArchiveJob" SET status = 'RUNNING', "leaseOwner" = 'running-export', "leaseUntil" = now() + interval '1 minute' WHERE id = $1::uuid`,
        [exportJob.id],
      );
    });
    const resetBody = { phrase: 'СБРОСИТЬ', password, transfers: [] };
    expect((await danger(owner.cookie, 'reset', resetBody)).status).toBe(409);
    expect(
      (
        await danger(owner.cookie, 'delete-account', {
          phrase: owner.user.email,
          password,
          transfers: [],
        })
      ).status,
    ).toBe(409);

    await withTestDatabase(async (pool) => {
      await pool.query(`UPDATE "DataArchiveJob" SET status = 'CANCELLED' WHERE id = $1::uuid`, [preview.jobId]);
    });
    const reset = await danger(owner.cookie, 'reset', resetBody);
    expect(reset.status).toBe(204);
    const remainingJobs = await withTestDatabase(async (pool) => {
      const result = await pool.query<{ count: string }>(
        'SELECT count(*) FROM "DataArchiveJob" WHERE "userId" = $1::uuid',
        [owner.user.id],
      );
      return Number(result.rows[0]?.count ?? 0);
    });
    expect(remainingJobs).toBe(0);
    const downloadAfterReset = await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}/download`, {
      headers: { cookie: owner.cookie },
    });
    expect(downloadAfterReset.status).toBe(404);
  });

  test('admins list users, assign or revoke roles with confirmation and guard the last administrator', async () => {
    const adminCookie = cookie();
    const adminUser = (await session(adminCookie)).user!;
    const inviter = await hub(adminCookie);
    const suffix = randomUUID().slice(0, 8);
    const a = await invite(adminCookie, inviter.id, `admin-a-${suffix}@family.test`);
    const b = await invite(adminCookie, inviter.id, `admin-b-${suffix}@family.test`);

    const adminUsers = async (cookieValue: string) =>
      fetch(origin + '/api/auth/admin/users', { headers: { cookie: cookieValue } });
    const role = (cookieValue: string, id: string, body: object) =>
      fetch(origin + '/api/auth/admin/users/' + id + '/role', {
        method: 'POST',
        headers: { cookie: cookieValue, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    expect(await overview(adminCookie)).toMatchObject({ isLastAdmin: true });
    expect((await adminUsers(b.cookie)).status).toBe(403);
    expect((await role(b.cookie, b.user.id, { isAdmin: true, password })).status).toBe(403);
    const listed = await json(await adminUsers(adminCookie), adminUsersSchema);
    expect(listed.users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: adminUser.id, isAdmin: true }),
        expect.objectContaining({ id: a.user.id, email: a.user.email, isAdmin: false }),
        expect.objectContaining({ id: b.user.id, email: b.user.email, isAdmin: false }),
      ]),
    );
    expect(typeof listed.requiresPassword).toBe('boolean');
    expect(typeof listed.totp).toBe('boolean');

    expect((await role(adminCookie, a.user.id, { isAdmin: true, password })).status).toBe(204);
    expect((await session(a.cookie)).user).toMatchObject({ isAdmin: true });
    expect((await adminUsers(a.cookie)).status).toBe(200);
    expect((await role(a.cookie, b.user.id, { isAdmin: true, password: 'wrong' })).status).toBe(401);

    expect((await role(a.cookie, adminUser.id, { isAdmin: false, password })).status).toBe(204);
    expect((await session(adminCookie)).user).toMatchObject({ isAdmin: false });
    expect((await adminUsers(adminCookie)).status).toBe(403);
    expect(await overview(a.cookie)).toMatchObject({ isLastAdmin: true });
    expect((await role(a.cookie, a.user.id, { isAdmin: false, password })).status).toBe(409);
    const lastAdminDeletion = await danger(a.cookie, 'delete-account', {
      phrase: a.user.email,
      password,
      transfers: [],
    });
    expect(lastAdminDeletion.status).toBe(409);
    expect((await session(a.cookie)).user).toMatchObject({ id: a.user.id, isAdmin: true });

    expect((await role(a.cookie, adminUser.id, { isAdmin: true, password })).status).toBe(204);
    expect((await session(adminCookie)).user).toMatchObject({ isAdmin: true });
    expect((await session(a.cookie)).user).toMatchObject({ isAdmin: true });
    expect((await adminUsers(adminCookie)).status).toBe(200);
    expect((await adminUsers(a.cookie)).status).toBe(200);
  });
}
