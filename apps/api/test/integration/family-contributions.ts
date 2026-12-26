import { randomUUID } from 'node:crypto';
import {
  exportRowListSchema,
  familyContributionMonthSchema,
  familyLinkSchema,
  familyPledgeSchema,
  groupResponse,
  idResponse,
  invitationResponse,
  offlineSnapshotSchema,
  portfolioPresentSchema,
  projectionDayListSchema,
  registerResponseSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, origin, post } from './http';

const password = 'MintyFlow family contributions 2026';

function cookieOf(response: Response) {
  return response.headers.get('set-cookie')!.split(';')[0]!;
}

async function registerViaInvite(inviter: string, portfolioId: string, role: string, email: string) {
  const invite = await json(await api(inviter, '/' + portfolioId + '/invitations', { role }), invitationResponse);
  const response = await post('/api/auth/register', { email, password, invite: invite.token });
  expect(response.status).toBe(201);
  const { user } = await json(response, registerResponseSchema);
  return { id: user.id, email, cookie: cookieOf(response) };
}

async function addAccount(
  cookie: string,
  portfolio: { id: string; types: { id: string; base: string }[] },
  name: string,
  balance: string,
  opening = '2026-12-01',
) {
  const type = portfolio.types.find((item) => item.base === 'DEBIT')!;
  const response = await api(cookie, '/' + portfolio.id + '/accounts', {
    name,
    typeId: type.id,
    opening,
    balance,
    limit: '0',
  });
  expect(response.status).toBe(204);
  const workspace = await json(await api(cookie, '?date=2027-01-20&today=2026-12-26'), workspaceDataSchema);
  return workspace.portfolios
    .find((item) => item.id === portfolio.id)!
    .accounts.find((item) => item.name === name)!;
}

async function transfer(cookie: string, from: string, to: string, amount: string, date: string, done = true) {
  const response = await api(cookie, '/transfers', { from, to, amount, date, transfer: 'TRANSFER', done });
  expect(response.status).toBe(201);
  return await json(response, groupResponse);
}

function familyMonth(cookie: string, portfolioId: string, month: string) {
  return api(cookie, '/' + portfolioId + '/family-contributions?month=' + month);
}

async function loadMonth(cookie: string, portfolioId: string, month: string) {
  const response = await familyMonth(cookie, portfolioId, month);
  expect(response.status).toBe(200);
  return await json(response, familyContributionMonthSchema);
}

function dayClose(days: { date: string; close: string }[], date: string) {
  const day = days.find((item) => item.date === date);
  expect(day, 'forecast day ' + date).toBeTruthy();
  return day!.close;
}

async function forecast(cookie: string, portfolioId?: string) {
  const url =
    '/forecast?start=2027-01-01&today=2026-12-26&months=2&metric=free' +
    (portfolioId ? '&portfolio=' + portfolioId : '');
  return await json(await api(cookie, url), projectionDayListSchema);
}

export function familyContributionTests(cookie: () => string) {
  test('family month reproduces January example without netting and keeps personal data private', async () => {
    const admin = cookie();
    const suffix = randomUUID().slice(0, 8);
    const hub = await json(await api(admin, '', { name: 'Семейный хаб ' + suffix }), portfolioPresentSchema);
    const anna = await registerViaInvite(admin, hub.id, 'VIEWER', `anna-${suffix}@family.test`);
    const family = await json(await api(anna.cookie, '', { name: 'Семья ' + suffix }), portfolioPresentSchema);
    const personal = await json(
      await api(anna.cookie, '', { name: 'Личное Анны ' + suffix }),
      portfolioPresentSchema,
    );
    const familyAccount = await addAccount(anna.cookie, family, 'Общий счёт', '0');
    const personalAccount = await addAccount(anna.cookie, personal, 'Личный счёт Анны', '10000000');
    const personalIncome = await json(
      await api(anna.cookie, '/' + personal.id + '/operations', {
        kind: 'INCOME',
        amount: '100000',
        date: '2026-12-05',
        accountId: personalAccount.id,
        done: true,
        name: 'Личная зарплата',
        comment: 'личная заметка Анны',
      }),
      idResponse,
    );
    const boris = await registerViaInvite(anna.cookie, family.id, 'MANAGER', `boris-${suffix}@family.test`);
    const vera = await registerViaInvite(anna.cookie, family.id, 'VIEWER', `vera-${suffix}@family.test`);
    const borisPersonal = await json(
      await api(boris.cookie, '', { name: 'Личное Бориса ' + suffix }),
      portfolioPresentSchema,
    );
    const borisAccount = await addAccount(boris.cookie, borisPersonal, 'Личный счёт Бориса', '5000000');
    const borisSecretOperation = await json(
      await api(boris.cookie, '/' + borisPersonal.id + '/operations', {
        kind: 'EXPENSE',
        amount: '100000',
        date: '2026-12-06',
        accountId: borisAccount.id,
        done: true,
        name: 'Личная покупка Бориса',
        comment: 'секрет Бориса',
      }),
      idResponse,
    );

    await transfer(anna.cookie, personalAccount.id, familyAccount.id, '1000000', '2027-01-05');
    await transfer(anna.cookie, personalAccount.id, familyAccount.id, '1500000', '2027-01-15');
    await transfer(boris.cookie, borisAccount.id, familyAccount.id, '2200000', '2027-01-12');

    const familyPath = '/' + family.id + '/family-contributions';
    const initial = await loadMonth(anna.cookie, family.id, '2027-01');
    expect(initial.candidates).toHaveLength(3);
    const annaFirst = initial.candidates.find((item) => item.contributed === '1000000')!;
    const annaSecond = initial.candidates.find((item) => item.contributed === '1500000')!;
    const borisTransfer = initial.candidates.find((item) => item.contributed === '2200000')!;
    expect(annaFirst).toMatchObject({ kind: 'TRANSFER_IN', plannedOutstanding: '0', linked: false });

    const annaPledge = await json(
      await api(anna.cookie, familyPath + '/pledges', {
        month: '2027-01',
        participantId: anna.id,
        promisedAmount: '3000000',
        dueDate: '2027-01-25',
      }),
      familyPledgeSchema,
    );
    expect(annaPledge).toMatchObject({
      portfolioId: family.id,
      month: '2027-01',
      participantId: anna.id,
      promisedAmount: '3000000',
      dueDate: '2027-01-25',
    });
    const repeatedPledge = await json(
      await api(anna.cookie, familyPath + '/pledges', {
        month: '2027-01',
        participantId: anna.id,
        promisedAmount: '3000000',
        dueDate: '2027-01-25',
      }),
      familyPledgeSchema,
    );
    expect(repeatedPledge.id).toBe(annaPledge.id);
    const borisPledge = await json(
      await api(anna.cookie, familyPath + '/pledges', {
        month: '2027-01',
        participantId: boris.id,
        promisedAmount: '2000000',
        dueDate: '2027-01-20',
      }),
      familyPledgeSchema,
    );
    const veraPledge = await json(
      await api(anna.cookie, familyPath + '/pledges', {
        month: '2027-01',
        participantId: vera.id,
        promisedAmount: '0',
        dueDate: null,
      }),
      familyPledgeSchema,
    );

    const firstLink = await json(
      await api(anna.cookie, familyPath + '/links', {
        pledgeId: annaPledge.id,
        operationId: annaFirst.operationId,
        beneficiaryId: anna.id,
      }),
      familyLinkSchema,
    );
    const afterFirst = await loadMonth(anna.cookie, family.id, '2027-01');
    expect(afterFirst.rows.find((row) => row.participantId === anna.id)).toMatchObject({
      promised: '3000000',
      contributed: '1000000',
      remaining: '2000000',
      unplanned: '2000000',
    });
    const relink = await json(
      await api(anna.cookie, familyPath + '/links', {
        pledgeId: annaPledge.id,
        operationId: annaFirst.operationId,
        beneficiaryId: anna.id,
      }),
      familyLinkSchema,
    );
    expect(relink.id).toBe(firstLink.id);
    const afterRelink = await loadMonth(anna.cookie, family.id, '2027-01');
    expect(afterRelink.rows.find((row) => row.participantId === anna.id)).toMatchObject({
      contributed: '1000000',
      remaining: '2000000',
    });
    expect(afterRelink.rows.find((row) => row.participantId === anna.id)!.links).toHaveLength(1);

    await api(anna.cookie, familyPath + '/links', {
      pledgeId: annaPledge.id,
      operationId: annaSecond.operationId,
      beneficiaryId: anna.id,
    });
    expect(
      (
        await api(boris.cookie, familyPath + '/links', {
          pledgeId: borisPledge.id,
          operationId: borisTransfer.operationId,
          beneficiaryId: boris.id,
        })
      ).status,
    ).toBe(201);
    const month = await loadMonth(anna.cookie, family.id, '2027-01');
    expect(month.deadline).toBe('2027-01-25');
    expect(month.rows.find((row) => row.participantId === anna.id)).toMatchObject({
      label: anna.email,
      role: 'OWNER',
      active: true,
      promised: '3000000',
      contributed: '2500000',
      remaining: '500000',
      excess: '0',
      planned: '0',
      unplanned: '500000',
      dueDate: '2027-01-25',
    });
    expect(month.rows.find((row) => row.participantId === anna.id)!.links).toHaveLength(2);
    expect(month.rows.find((row) => row.participantId === boris.id)).toMatchObject({
      label: boris.email,
      role: 'MANAGER',
      active: true,
      promised: '2000000',
      contributed: '2200000',
      remaining: '0',
      excess: '200000',
      planned: '0',
      unplanned: '0',
      dueDate: '2027-01-20',
    });
    expect(month.rows.find((row) => row.participantId === vera.id)).toMatchObject({
      promised: '0',
      contributed: '0',
      remaining: '0',
      excess: '0',
      pledgeId: veraPledge.id,
    });
    expect(month.totals).toEqual({
      promised: '5000000',
      contributed: '4700000',
      remaining: '500000',
      excess: '200000',
      difference: '300000',
      planned: '0',
      unplanned: '500000',
    });
    expect(month.rows.find((row) => row.participantId === anna.id)!.remaining).toBe('500000');
    expect(month.totals.difference).toBe('300000');
    expect(month.totals.excess).toBe('200000');

    // Изменение договорённости и удаление взноса участника без обязательства.
    const updatedPledge = await json(
      await api(anna.cookie, familyPath + '/pledges', {
        id: annaPledge.id,
        month: '2027-01',
        participantId: anna.id,
        promisedAmount: '3100000',
        dueDate: '2027-01-25',
      }),
      familyPledgeSchema,
    );
    expect(updatedPledge).toMatchObject({ id: annaPledge.id, promisedAmount: '3100000' });
    expect((await api(anna.cookie, familyPath + '/pledges/' + veraPledge.id + '/remove', {})).status).toBe(204);
    expect(
      (
        await api(anna.cookie, familyPath + '/pledges', {
          id: annaPledge.id,
          month: '2027-01',
          participantId: anna.id,
          promisedAmount: '3000000',
          dueDate: '2027-01-25',
        })
      ).status,
    ).toBe(201);

    // Наблюдатель видит таблицу, но не меняет договорённости и привязки.
    const viewerMonth = await loadMonth(vera.cookie, family.id, '2027-01');
    expect(viewerMonth.rows.find((row) => row.participantId === anna.id)).toMatchObject({
      promised: '3000000',
      contributed: '2500000',
    });
    expect(
      (
        await api(vera.cookie, familyPath + '/pledges', {
          month: '2027-01',
          participantId: anna.id,
          promisedAmount: '3000000',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(vera.cookie, familyPath + '/links', {
          pledgeId: annaPledge.id,
          operationId: annaFirst.operationId,
          beneficiaryId: anna.id,
        })
      ).status,
    ).toBe(403);
    expect((await api(vera.cookie, familyPath + '/pledges/' + annaPledge.id + '/remove', {})).status).toBe(403);
    expect((await api(vera.cookie, familyPath + '/links/' + firstLink.id + '/remove', {})).status).toBe(403);

    // Личные портфели и заметки не попадают в семейные API, экспорт и офлайн-снимок.
    const workspace = await json(await api(vera.cookie, '?date=2027-01-20&today=2026-12-26'), workspaceDataSchema);
    const projection = await json(
      await api(vera.cookie, '/' + family.id + '/projection?date=2027-01-20&today=2026-12-26'),
      portfolioPresentSchema,
    );
    const exportResponse = await api(vera.cookie, '/exchange/export', {
      from: '2026-12-01',
      to: '2027-02-01',
      portfolios: [family.id],
    });
    expect(exportResponse.ok).toBe(true);
    const exported = await json(exportResponse, exportRowListSchema);
    const trust = await post(
      '/api/auth/devices/trust',
      { password, name: 'Телефон Веры', pin: '123456', days: 7 },
      vera.cookie,
    );
    expect(trust.status).toBe(200);
    const trusted = trust.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    const offlineResponse = await fetch(origin + '/api/portfolios/offline?today=2026-12-26', {
      headers: { cookie: trusted },
    });
    expect(offlineResponse.status).toBe(200);
    const offline = await json(offlineResponse, offlineSnapshotSchema);
    const visible = JSON.stringify({ viewerMonth, workspace, projection, exported, offline });
    for (const secret of [
      personal.id,
      personalAccount.id,
      'Личный счёт Анны',
      'личная заметка Анны',
      personalIncome.id,
      borisPersonal.id,
      'Личный счёт Бориса',
      'секрет Бориса',
      borisSecretOperation.id,
    ]) {
      expect(visible).not.toContain(secret);
    }
    expect(visible).toContain(annaFirst.operationId);

    // Выход участника сохраняет историю закрытого взноса.
    expect((await api(boris.cookie, '/' + family.id + '/leave', {})).status).toBe(204);
    const history = await loadMonth(anna.cookie, family.id, '2027-01');
    expect(history.rows.find((row) => row.participantId === boris.id)).toMatchObject({
      label: boris.email,
      active: false,
      role: null,
      promised: '2000000',
      contributed: '2200000',
      excess: '200000',
    });

    // Отзыв доступа закрывает семейные данные.
    expect((await api(anna.cookie, '/' + family.id + '/members/' + vera.id, { action: 'REVOKE' })).status).toBe(
      204,
    );
    expect((await familyMonth(trusted, family.id, '2027-01')).status).toBe(404);
    expect(
      (
        await api(trusted, familyPath + '/pledges', {
          month: '2027-01',
          participantId: anna.id,
          promisedAmount: '3000000',
        })
      ).status,
    ).toBe(404);
  });

  test('planned transfer is not contributed until confirmed, does not double forecast and returns remainder on cancel', async () => {
    const admin = cookie();
    const suffix = randomUUID().slice(0, 8);
    const hub = await json(await api(admin, '', { name: 'Планы ' + suffix }), portfolioPresentSchema);
    const maria = await registerViaInvite(admin, hub.id, 'VIEWER', `maria-${suffix}@family.test`);
    const family = await json(
      await api(maria.cookie, '', { name: 'Семья Марии ' + suffix }),
      portfolioPresentSchema,
    );
    const personal = await json(
      await api(maria.cookie, '', { name: 'Личное Марии ' + suffix }),
      portfolioPresentSchema,
    );
    const familyAccount = await addAccount(maria.cookie, family, 'Общий', '0');
    const personalAccount = await addAccount(maria.cookie, personal, 'Личный', '10000000');
    const familyPath = '/' + family.id + '/family-contributions';
    const pledge = await json(
      await api(maria.cookie, familyPath + '/pledges', {
        month: '2027-01',
        participantId: maria.id,
        promisedAmount: '3000000',
        dueDate: '2027-01-31',
      }),
      familyPledgeSchema,
    );
    const combinedBefore = await forecast(maria.cookie);
    const beforeDay = dayClose(combinedBefore, '2027-01-10');
    const beforeFebruary = dayClose(combinedBefore, '2027-02-10');
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('0');
    expect(
      (await loadMonth(maria.cookie, family.id, '2027-01')).rows.find((row) => row.participantId === maria.id),
    ).toMatchObject({
      promised: '3000000',
      contributed: '0',
      remaining: '3000000',
      planned: '0',
      unplanned: '3000000',
    });

    const plannedGroup = await transfer(
      maria.cookie,
      personalAccount.id,
      familyAccount.id,
      '3000000',
      '2027-01-10',
      false,
    );
    const withPlan = await loadMonth(maria.cookie, family.id, '2027-01');
    const candidate = withPlan.candidates.find((item) => item.kind === 'TRANSFER_IN')!;
    expect(candidate).toMatchObject({ contributed: '0', plannedOutstanding: '3000000', linked: false });
    const linked = await json(
      await api(maria.cookie, familyPath + '/links', {
        pledgeId: pledge.id,
        operationId: candidate.operationId,
        beneficiaryId: maria.id,
      }),
      familyLinkSchema,
    );
    expect(linked).toMatchObject({ contributed: '0', planned: '3000000' });
    expect(
      (await loadMonth(maria.cookie, family.id, '2027-01')).rows.find((row) => row.participantId === maria.id),
    ).toMatchObject({
      promised: '3000000',
      contributed: '0',
      remaining: '3000000',
      planned: '3000000',
      unplanned: '0',
    });
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('3000000');
    expect(dayClose(await forecast(maria.cookie), '2027-01-10')).toBe(beforeDay);

    const confirmPath = '/transfers/' + plannedGroup.group + '/confirm';
    expect(
      (
        await api(maria.cookie, confirmPath, {
          date: '2027-01-10',
          amount: '1000000',
          remainder: 'KEEP',
        })
      ).status,
    ).toBe(204);
    expect(
      (await loadMonth(maria.cookie, family.id, '2027-01')).rows.find((row) => row.participantId === maria.id),
    ).toMatchObject({
      promised: '3000000',
      contributed: '1000000',
      remaining: '2000000',
      planned: '2000000',
      unplanned: '0',
    });
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('3000000');
    expect(dayClose(await forecast(maria.cookie), '2027-01-10')).toBe(beforeDay);

    expect(
      (
        await api(maria.cookie, confirmPath, {
          date: '2027-01-10',
          amount: '500000',
          expectedPaid: '1000000',
          remainder: 'MOVE',
          nextDate: '2027-02-10',
        })
      ).status,
    ).toBe(204);
    const moved = await loadMonth(maria.cookie, family.id, '2027-01');
    const movedRow = moved.rows.find((row) => row.participantId === maria.id)!;
    expect(movedRow).toMatchObject({
      contributed: '1500000',
      remaining: '1500000',
      planned: '1500000',
      unplanned: '0',
    });
    expect(movedRow.links[0]!.date).toBe('2027-02-10');
    expect(movedRow.links[0]!.actualDates.reduce((sum, item) => sum + BigInt(item.amount), 0n)).toBe(1500000n);
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('1500000');
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-02-10')).toBe('3000000');
    expect(dayClose(await forecast(maria.cookie), '2027-02-10')).toBe(beforeFebruary);

    expect(
      (
        await api(maria.cookie, confirmPath, {
          date: '2027-02-01',
          amount: '1500000',
          expectedPaid: '1500000',
          cancelRemainder: true,
        })
      ).status,
    ).toBe(204);
    expect(
      (await loadMonth(maria.cookie, family.id, '2027-01')).rows.find((row) => row.participantId === maria.id),
    ).toMatchObject({
      promised: '3000000',
      contributed: '1500000',
      remaining: '1500000',
      planned: '0',
      unplanned: '1500000',
    });
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-02-10')).toBe('1500000');
    expect(dayClose(await forecast(maria.cookie), '2027-02-10')).toBe(beforeFebruary);

    const linkedOperationId = movedRow.links[0]!.operationId;
    const lifecyclePath = '/' + family.id + '/operations/lifecycle';
    expect((await api(maria.cookie, lifecyclePath, { action: 'TRASH', ids: [linkedOperationId] })).status).toBe(
      204,
    );
    const trashed = await loadMonth(maria.cookie, family.id, '2027-01');
    expect(trashed.rows.find((row) => row.participantId === maria.id)).toMatchObject({
      promised: '3000000',
      contributed: '0',
      remaining: '3000000',
      planned: '0',
      unplanned: '3000000',
    });
    expect(trashed.rows.find((row) => row.participantId === maria.id)!.links).toEqual([]);
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('0');
    expect((await api(maria.cookie, lifecyclePath, { action: 'RESTORE', ids: [linkedOperationId] })).status).toBe(
      204,
    );
    const restored = await loadMonth(maria.cookie, family.id, '2027-01');
    expect(restored.rows.find((row) => row.participantId === maria.id)).toMatchObject({
      contributed: '1500000',
      remaining: '1500000',
      planned: '0',
      unplanned: '1500000',
    });
    expect(restored.rows.find((row) => row.participantId === maria.id)!.links).toHaveLength(1);
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('1500000');

    const link = restored.rows.find((row) => row.participantId === maria.id)!.links[0]!;
    expect((await api(maria.cookie, familyPath + '/links/' + link.id + '/remove', {})).status).toBe(204);
    expect(
      (await loadMonth(maria.cookie, family.id, '2027-01')).rows.find((row) => row.participantId === maria.id),
    ).toMatchObject({
      promised: '3000000',
      contributed: '0',
      remaining: '3000000',
      planned: '0',
      unplanned: '3000000',
    });
    expect(dayClose(await forecast(maria.cookie, family.id), '2027-01-10')).toBe('1500000');
    expect(
      (
        await api(maria.cookie, familyPath + '/pledges', {
          month: '2027-02',
          participantId: maria.id,
          promisedAmount: '0',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await api(maria.cookie, familyPath + '/pledges', {
          month: '2027-02',
          participantId: maria.id,
          promisedAmount: '1000000',
        })
      ).status,
    ).toBe(201);
    expect((await api(maria.cookie, familyPath + '/pledges/' + pledge.id + '/remove', {})).status).toBe(204);
  });

  test('linking a cross-portfolio transfer requires write rights on both sides', async () => {
    const admin = cookie();
    const suffix = randomUUID().slice(0, 8);
    const hub = await json(await api(admin, '', { name: 'Права ' + suffix }), portfolioPresentSchema);
    const owner = await registerViaInvite(admin, hub.id, 'VIEWER', `owner-${suffix}@family.test`);
    const manager = await registerViaInvite(admin, hub.id, 'VIEWER', `manager-${suffix}@family.test`);
    const family = await json(
      await api(owner.cookie, '', { name: 'Общая семья ' + suffix }),
      portfolioPresentSchema,
    );
    const personal = await json(
      await api(owner.cookie, '', { name: 'Личное владельца ' + suffix }),
      portfolioPresentSchema,
    );
    const familyAccount = await addAccount(owner.cookie, family, 'Общий', '0');
    const personalAccount = await addAccount(owner.cookie, personal, 'Личный', '10000000');
    const invited = await json(
      await api(owner.cookie, '/' + family.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    expect((await api(manager.cookie, '/accept', { token: invited.token })).status).toBe(201);
    const pledge = await json(
      await api(owner.cookie, '/' + family.id + '/family-contributions/pledges', {
        month: '2027-03',
        participantId: owner.id,
        promisedAmount: '3000000',
        dueDate: '2027-03-31',
      }),
      familyPledgeSchema,
    );
    const group = await transfer(
      owner.cookie,
      personalAccount.id,
      familyAccount.id,
      '3000000',
      '2027-03-10',
      false,
    );
    const familyPath = '/' + family.id + '/family-contributions';
    const month = await loadMonth(owner.cookie, family.id, '2027-03');
    const operation = month.candidates.find((item) => item.kind === 'TRANSFER_IN')!;
    const linkBody = { pledgeId: pledge.id, operationId: operation.operationId, beneficiaryId: owner.id };
    const denied = await api(manager.cookie, familyPath + '/links', linkBody);
    expect([403, 404]).toContain(denied.status);
    expect(
      (await loadMonth(manager.cookie, family.id, '2027-03')).rows.find((row) => row.participantId === owner.id),
    ).toMatchObject({
      promised: '3000000',
      contributed: '0',
    });

    const personalInvite = await json(
      await api(owner.cookie, '/' + personal.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    expect((await api(manager.cookie, '/accept', { token: personalInvite.token })).status).toBe(201);
    const linkedResponse = await api(manager.cookie, familyPath + '/links', linkBody);
    expect(linkedResponse.status).toBe(201);
    const linked = await json(linkedResponse, familyLinkSchema);
    expect(linked).toMatchObject({
      pledgeId: pledge.id,
      operationId: operation.operationId,
      beneficiaryId: owner.id,
      planned: '3000000',
    });
    expect(
      (await loadMonth(manager.cookie, family.id, '2027-03')).rows.find((row) => row.participantId === owner.id),
    ).toMatchObject({
      contributed: '0',
      planned: '3000000',
      unplanned: '0',
    });

    // Наблюдатель на личной стороне больше не может менять привязку.
    expect(
      (await api(owner.cookie, '/' + personal.id + '/members/' + manager.id, { action: 'VIEWER' })).status,
    ).toBe(204);
    expect((await api(manager.cookie, familyPath + '/links', linkBody)).status).toBe(403);
    expect((await api(manager.cookie, familyPath + '/links/' + linked.id + '/remove', {})).status).toBe(204);
    expect(group.group).toBeTruthy();
  });
}
