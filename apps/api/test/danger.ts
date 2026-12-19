import { randomUUID } from 'node:crypto';
import {
  adminUsersSchema,
  dangerOverviewSchema,
  historyRowListSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  scenarioListSchema,
  registerResponseSchema,
  snapshotListSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, post } from './http';

const origin = 'http://web:8080';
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
    const success = await danger(owner.cookie, 'reset', { ...body, phrase: ' сбросить ' });
    expect(success.status).toBe(204);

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
