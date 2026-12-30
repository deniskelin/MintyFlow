import { test, expect } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import {
  adminResetPasswordResponseSchema,
  adminTestTelegramResponseSchema,
  adminUserDetailResponseSchema,
  adminUsersPageSchema,
  auditOwnResponseSchema,
  auditPageSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  registerResponseSchema,
  sessionSchema,
  telegramLinkTokenSchema,
} from '@mintyflow/contracts';
import { api, internalOrigin, json, jsonObject, origin, post, sessionCookie } from './http.js';

const adminPassword = 'MintyFlow test fixture 2026';

function internalToken() {
  return createHmac('sha256', 'test-telegram-internal-secret').update('mintyflow:telegram-internal').digest('hex');
}

function internal(path: string, body: object = {}) {
  return fetch(internalOrigin + '/api/internal/telegram/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mintyflow-internal': internalToken() },
    body: JSON.stringify(body),
  });
}

function adminCall(cookie: string, path: string, data?: object) {
  return fetch(origin + '/api/admin' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      origin,
      cookie,
      ...(data ? { 'content-type': 'application/json' } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
}

function localDate(value: string | Date, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

export function adminTests(adminCookie: () => string) {
  test('admin sees users and portfolios, blocks, resets, audits and manages registration', async () => {
    const admin = adminCookie();
    const sessionResponse = await fetch(origin + '/api/auth/session', { headers: { cookie: admin } });
    const adminSession = await json(sessionResponse, sessionSchema);
    expect(adminSession.user).toBeTruthy();
    const adminId = adminSession.user!.id;

    const shared = await json(await api(admin, '', { name: 'Admin Support' }), portfolioPresentSchema);
    const invite = await json(
      await api(admin, '/' + shared.id + '/invitations', { role: 'MANAGER' }),
      invitationResponse,
    );
    const targetEmail = `target-${randomUUID().slice(0, 8)}@example.test`;
    const targetPassword = 'MintyFlow admin target password';
    const registered = await post('/api/auth/register', {
      email: targetEmail,
      password: targetPassword,
      invite: invite.token,
    });
    expect(registered.status).toBe(201);
    const registeredUser = await json(registered.clone(), registerResponseSchema);
    expect(registeredUser.user.isAdmin).toBe(false);
    let targetCookie = sessionCookie(registered);
    const targetSelf = await json(await api(targetCookie, '', { name: 'Target Home' }), portfolioPresentSchema);
    expect(
      (
        await api(targetCookie, '/' + targetSelf.id + '/operations', {
          name: 'Secret Coffee',
          kind: 'EXPENSE',
          amount: '12345',
          date: '2026-12-15',
        })
      ).status,
    ).toBe(201);

    expect((await adminCall(targetCookie, '/users')).status).toBe(403);
    expect((await fetch(origin + '/api/admin/users', { headers: { origin } })).status).toBe(401);

    const list = await json(
      await adminCall(admin, '/users?query=' + encodeURIComponent(targetEmail)),
      adminUsersPageSchema,
    );
    expect(list.registrationOpen).toBe(false);
    expect(list.users).toHaveLength(1);
    const row = list.users[0]!;
    expect(row).toMatchObject({ id: registeredUser.user.id, email: targetEmail, status: 'ACTIVE', isAdmin: false });
    expect(row.portfolios).toBe(2);
    expect(row.telegram).toBeNull();
    expect(list.users.some((item) => item.email === targetEmail)).toBe(true);

    const detail = await json(await adminCall(admin, '/users/' + row.id), adminUserDetailResponseSchema);
    expect(detail.user).toMatchObject({
      id: row.id,
      email: targetEmail,
      status: 'ACTIVE',
      hasPassword: true,
      isAdmin: false,
    });
    expect(detail.portfolios).toHaveLength(2);
    expect(detail.portfolios.find((item) => item.id === targetSelf.id)).toMatchObject({
      id: targetSelf.id,
      role: 'OWNER',
      status: 'ACTIVE',
      owner: { id: row.id },
    });
    expect(detail.portfolios.find((item) => item.id === shared.id)).toMatchObject({
      role: 'MANAGER',
      status: 'ACTIVE',
      owner: { id: adminId },
    });

    // Секретные финансовые поля не попадают в журнал.
    const ownAudit = await json(
      await fetch(origin + '/api/audit?category=operations', { headers: { cookie: targetCookie } }),
      auditOwnResponseSchema,
    );
    const opEvent = ownAudit.events.find((event) => event.action === 'operation.create');
    expect(opEvent).toBeTruthy();
    for (const path of ['/audit', '/registration']) {
      expect((await adminCall(targetCookie, path)).status).toBe(403);
    }
    const globalAudit = await json(await adminCall(admin, '/audit?category=operations'), auditPageSchema);
    expect(globalAudit.events).toContainEqual(opEvent);
    expect(JSON.stringify(globalAudit.events)).not.toContain('Secret Coffee');
    expect(opEvent!.portfolioIds).toContain(targetSelf.id);
    expect(JSON.stringify(opEvent!.metadata)).not.toContain('Secret Coffee');
    expect(JSON.stringify(opEvent!.metadata)).not.toContain('12345');
    expect(ownAudit.availableRange).toEqual({
      from: localDate(ownAudit.events.at(-1)!.createdAt, detail.user.timezone),
      to: localDate(ownAudit.events[0]!.createdAt, detail.user.timezone),
    });
    expect(ownAudit.fullRange).not.toBeNull();
    const outOfRangeAudit = await json(
      await fetch(origin + '/api/audit?from=2999-01-01&to=2999-01-02', { headers: { cookie: targetCookie } }),
      auditOwnResponseSchema,
    );
    expect(outOfRangeAudit.events).toHaveLength(0);
    expect(outOfRangeAudit.availableRange).toEqual(ownAudit.availableRange);
    expect(outOfRangeAudit.fullRange).toEqual(ownAudit.fullRange);
    expect(
      (
        await fetch(origin + '/api/audit?from=2026-12-20&to=2026-12-19', {
          headers: { cookie: targetCookie },
        })
      ).status,
    ).toBe(400);

    // Повтор офлайн-команды с тем же ключом возвращает сохранённый ответ и не дублирует журнал.
    const offlineId = randomUUID();
    const offlineKey = randomUUID();
    const offlineOp = {
      id: offlineId,
      name: 'Повтор офлайн-команды',
      kind: 'EXPENSE',
      amount: '100',
      date: '2026-12-16',
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetch(origin + '/api/portfolios/' + targetSelf.id + '/operations', {
        method: 'POST',
        headers: {
          origin,
          cookie: targetCookie,
          'content-type': 'application/json',
          'idempotency-key': offlineKey,
        },
        body: JSON.stringify(offlineOp),
      });
      expect(response.status).toBe(201);
      expect(await json(response, idResponse)).toEqual({ id: offlineId });
    }
    const afterReplay = await json(
      await fetch(origin + '/api/audit?category=operations', { headers: { cookie: targetCookie } }),
      auditOwnResponseSchema,
    );
    expect(afterReplay.events.filter((event) => event.action === 'operation.create')).toHaveLength(2);

    // Ошибка входа попадает в журнал.
    expect((await post('/api/auth/login', { email: targetEmail, password: 'wrong-password-value' })).status).toBe(
      401,
    );
    const failed = await json(
      await fetch(origin + '/api/audit?category=auth', { headers: { cookie: targetCookie } }),
      auditOwnResponseSchema,
    );
    expect(
      failed.events.some(
        (event) => event.action === 'auth.login' && event.result === 'FAILED' && event.actorId === null,
      ),
    ).toBe(true);

    // Защита от самоблокировки и пустой причины.
    expect(
      (await adminCall(admin, '/users/' + row.id + '/block', { reason: '  ', password: adminPassword })).status,
    ).toBe(400);
    expect(
      (await adminCall(admin, '/users/' + adminId + '/block', { reason: 'self', password: adminPassword })).status,
    ).toBe(409);
    expect(
      (await adminCall(admin, '/users/' + row.id + '/block', { reason: 'Проверка безопасности' })).status,
    ).toBe(401);

    expect(
      (
        await adminCall(admin, '/users/' + row.id + '/block', {
          reason: 'Проверка безопасности',
          password: adminPassword,
        })
      ).status,
    ).toBe(204);
    expect((await fetch(origin + '/api/audit', { headers: { cookie: targetCookie } })).status).toBe(401);
    const blockedLogin = await post('/api/auth/login', { email: targetEmail, password: targetPassword });
    expect(blockedLogin.status).toBe(403);
    expect(await jsonObject(blockedLogin)).toMatchObject({ code: 'blocked', reason: 'Проверка безопасности' });
    const blockedDetail = await json(await adminCall(admin, '/users/' + row.id), adminUserDetailResponseSchema);
    expect(blockedDetail.user).toMatchObject({
      status: 'BLOCKED',
      blockReason: 'Проверка безопасности',
      blockedBy: adminId,
      sessions: 0,
    });
    const blockedAudit = await json(
      await adminCall(admin, '/users/' + row.id + '/audit?category=admin'),
      auditPageSchema,
    );
    const blockEvent = blockedAudit.events.find((event) => event.action === 'admin.user.block');
    expect(blockEvent).toMatchObject({
      actorId: adminId,
      targetUserId: row.id,
      result: 'SUCCESS',
      metadata: { reason: 'Проверка безопасности' },
    });
    expect(blockEvent!.ip).toBeTruthy();
    expect(blockEvent!.userAgent).toBeTruthy();
    expect(blockedAudit.availableRange).not.toBeNull();

    expect(
      (await adminCall(admin, '/users/' + row.id + '/reset-password', { password: adminPassword })).status,
    ).toBe(409);
    expect((await adminCall(admin, '/users/' + row.id + '/unblock', { password: adminPassword })).status).toBe(204);
    const loggedIn = await post('/api/auth/login', { email: targetEmail, password: targetPassword });
    expect(loggedIn.status).toBe(200);
    targetCookie = sessionCookie(loggedIn);

    // Одноразовый код сброса пароля и завершение сессий.
    const reset = await json(
      await adminCall(admin, '/users/' + row.id + '/reset-password', { password: adminPassword }),
      adminResetPasswordResponseSchema,
    );
    expect(reset.token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    const newPassword = 'MintyFlow admin new password';
    expect(
      (
        await post('/api/auth/reset-password', {
          token: reset.token,
          newPassword,
        })
      ).status,
    ).toBe(204);
    expect((await fetch(origin + '/api/audit', { headers: { cookie: targetCookie } })).status).toBe(401);
    expect((await post('/api/auth/login', { email: targetEmail, password: targetPassword })).status).toBe(401);
    const relogin = await post('/api/auth/login', { email: targetEmail, password: newPassword });
    expect(relogin.status).toBe(200);
    targetCookie = sessionCookie(relogin);

    // Telegram: привязка, тестовое сообщение, отвязка администратором.
    const link = await json(await post('/api/telegram/link-token', {}, targetCookie), telegramLinkTokenSchema);
    const telegramId = String(700000000 + Math.floor(Math.random() * 99999999));
    expect(
      (
        await internal('link', {
          token: link.token,
          telegramId,
          chatId: telegramId,
          username: 'admin_target',
        })
      ).status,
    ).toBe(200);
    const linked = await json(await adminCall(admin, '/users/' + row.id), adminUserDetailResponseSchema);
    expect(linked.telegram).toMatchObject({
      telegramId,
      username: 'admin_target',
      botState: 'OK',
    });
    expect(
      (
        await json(
          await adminCall(admin, '/users/' + row.id + '/test-telegram', { password: adminPassword }),
          adminTestTelegramResponseSchema,
        )
      ).queued,
    ).toBe(true);
    expect(
      (await adminCall(admin, '/users/' + row.id + '/unlink-telegram', { password: adminPassword })).status,
    ).toBe(204);
    expect(
      (await json(await adminCall(admin, '/users/' + row.id), adminUserDetailResponseSchema)).telegram,
    ).toBeNull();
    expect(
      (await adminCall(admin, '/users/' + row.id + '/unlink-telegram', { password: adminPassword })).status,
    ).toBe(409);

    // Роли администраторов и защита последнего/себя.
    expect(
      (await adminCall(admin, '/users/' + row.id + '/admin', { admin: true, password: adminPassword })).status,
    ).toBe(204);
    expect((await adminCall(targetCookie, '/users')).status).toBe(200);
    expect(
      (await adminCall(admin, '/users/' + row.id + '/admin', { admin: false, password: adminPassword })).status,
    ).toBe(204);
    expect((await adminCall(targetCookie, '/users')).status).toBe(403);
    expect(
      (await adminCall(admin, '/users/' + adminId + '/admin', { admin: false, password: adminPassword })).status,
    ).toBe(409);

    // Свободная регистрация.
    const openEmail = `open-${randomUUID().slice(0, 8)}@example.test`;
    expect((await adminCall(admin, '/registration', { open: true })).status).toBe(401);
    expect((await adminCall(admin, '/registration', { open: true, password: adminPassword })).status).toBe(204);
    const openRegister = await post('/api/auth/register', {
      email: openEmail,
      password: 'MintyFlow open registration pass',
    });
    expect(openRegister.status).toBe(201);
    expect((await adminCall(admin, '/registration', { open: false, password: adminPassword })).status).toBe(204);
    expect((await json(await adminCall(admin, '/users?limit=1'), adminUsersPageSchema)).registrationOpen).toBe(
      false,
    );

    const adminAudit = await json(
      await fetch(origin + '/api/audit?category=admin', { headers: { cookie: admin } }),
      auditOwnResponseSchema,
    );
    expect(
      adminAudit.events.some((event) => event.action === 'admin.registration' && event.metadata?.open === false),
    ).toBe(true);
    const filtered = await json(
      await adminCall(admin, `/users/${row.id}/audit?portfolio=${targetSelf.id}&category=operations`),
      auditPageSchema,
    );
    expect(
      filtered.events.every(
        (event) => event.portfolioIds.includes(targetSelf.id) && event.category === 'operations',
      ),
    ).toBe(true);
    expect(filtered.events.some((event) => event.action === 'operation.create')).toBe(true);
    expect(filtered.availableRange).not.toBeNull();
    const adminAuditScope = await json(
      await adminCall(
        admin,
        `/users/${row.id}/audit?from=2999-01-01&to=2999-01-02&portfolio=${targetSelf.id}&category=operations`,
      ),
      auditPageSchema,
    );
    expect(adminAuditScope.events).toHaveLength(0);
    expect(adminAuditScope.availableRange).toEqual(filtered.availableRange);
    expect(adminAuditScope.fullRange).toEqual(filtered.fullRange);
  });

  test('audit journal uses user timezone, Russian labels, stable devices and full range', async () => {
    const admin = adminCookie();
    const shared = await json(
      await api(admin, '', { name: 'Audit shared ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    const invite = await json(
      await api(admin, '/' + shared.id + '/invitations', { role: 'VIEWER' }),
      invitationResponse,
    );
    const windowsChrome =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const androidChrome =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    const email = `audit-${randomUUID().slice(0, 8)}@example.test`;
    const userPassword = 'MintyFlow audit journal password';
    const registered = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'user-agent': windowsChrome,
        'x-forwarded-for': '203.0.113.201',
      },
      body: JSON.stringify({ email, password: userPassword, invite: invite.token }),
    });
    expect(registered.status).toBe(201);
    const target = await json(registered.clone(), registerResponseSchema);
    const userId = target.user.id;
    const cookieA = sessionCookie(registered);
    const own = await json(
      await api(cookieA, '', { name: 'Audit home ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    const operation = await json(
      await api(cookieA, '/' + own.id + '/operations', {
        name: 'Audit secret operation',
        kind: 'EXPENSE',
        amount: '12345',
        date: '2026-12-15',
      }),
      idResponse,
    );
    const loginB = await fetch(origin + '/api/auth/login', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'user-agent': androidChrome,
        'x-forwarded-for': '203.0.113.202',
      },
      body: JSON.stringify({ email, password: userPassword }),
    });
    expect(loginB.status).toBe(200);
    const cookieB = sessionCookie(loginB);
    const trustB = await fetch(origin + '/api/auth/devices/trust', {
      method: 'POST',
      headers: {
        origin,
        cookie: cookieB,
        'content-type': 'application/json',
        'user-agent': androidChrome,
      },
      body: JSON.stringify({ password: userPassword, name: 'Аудит-телефон', pin: '123456', days: 7 }),
    });
    expect(trustB.status).toBe(200);

    const ownAudit = async (query = '') =>
      json(
        await fetch(origin + '/api/audit' + query, { headers: { origin, cookie: cookieA } }),
        auditOwnResponseSchema,
      );
    const queryAudit = (params: Record<string, string>) =>
      ownAudit('?' + new URLSearchParams({ limit: '100', ...params }).toString());

    const initial = await ownAudit('?limit=100');
    const operationEvent = initial.events.find(
      (event) => event.action === 'operation.create' && event.entityId === operation.id,
    )!;
    expect(operationEvent).toBeTruthy();
    const securityEvent = initial.events.find((event) => event.action === 'security.device.trust')!;
    expect(securityEvent).toBeTruthy();
    const deviceA = operationEvent.deviceId;
    const deviceB = securityEvent.deviceId;
    expect(deviceA).toBeTruthy();
    expect(deviceB).toBeTruthy();
    expect(deviceA).not.toBe(deviceB);

    const instant = new Date(operationEvent.createdAt);
    const utcDate = instant.toISOString().slice(0, 10);
    const timezone = ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Los_Angeles', 'Asia/Vladivostok'].find(
      (zone) => localDate(instant, zone) !== utcDate,
    )!;
    expect(timezone).toBeTruthy();
    const operationLocalDate = localDate(instant, timezone);
    expect(operationLocalDate).not.toBe(utcDate);
    expect((await post('/api/auth/timezone', { timezone }, cookieA)).status).toBe(200);

    const base = await ownAudit('?limit=100');
    const baseDates = base.events.map((event) => localDate(event.createdAt, timezone)).sort();
    expect(base.fullRange).toEqual({ from: baseDates[0], to: baseDates.at(-1) });
    expect(base.availableRange).toEqual(base.fullRange);
    expect(base.fullRange!.from <= operationLocalDate && operationLocalDate <= base.fullRange!.to).toBe(true);

    const localDay = await queryAudit({ from: operationLocalDate, to: operationLocalDate });
    expect(localDay.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(localDay.events.every((event) => localDate(event.createdAt, timezone) === operationLocalDate)).toBe(
      true,
    );
    const utcDay = await queryAudit({ from: utcDate, to: utcDate });
    expect(utcDay.events.some((event) => event.id === operationEvent.id)).toBe(false);
    expect(utcDay.events.every((event) => localDate(event.createdAt, timezone) === utcDate)).toBe(true);

    const byCategory = await queryAudit({ category: 'operations' });
    expect(byCategory.events.length).toBeGreaterThan(0);
    expect(byCategory.events.every((event) => event.category === 'operations')).toBe(true);
    expect(byCategory.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(byCategory.fullRange).toEqual(base.fullRange);
    const categoryDates = byCategory.events.map((event) => localDate(event.createdAt, timezone)).sort();
    expect(byCategory.availableRange).toEqual({ from: categoryDates[0], to: categoryDates.at(-1) });

    const byPortfolio = await queryAudit({ category: 'operations', portfolio: own.id });
    expect(byPortfolio.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(byPortfolio.fullRange).toEqual(base.fullRange);

    const outOfRange = await queryAudit({
      category: 'operations',
      from: '2999-01-01',
      to: '2999-01-02',
    });
    expect(outOfRange.events).toHaveLength(0);
    expect(outOfRange.fullRange).toEqual(base.fullRange);
    expect(outOfRange.availableRange).toEqual(byCategory.availableRange);
    const wideRange = await queryAudit({ from: '2000-01-01', to: '2999-12-31' });
    expect(wideRange.events.map((event) => event.id).sort()).toEqual(base.events.map((event) => event.id).sort());
    expect(wideRange.fullRange).toEqual(base.fullRange);

    const createdSearch = await queryAudit({ q: 'Создание операции' });
    expect(createdSearch.events.length).toBeGreaterThan(0);
    expect(createdSearch.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(createdSearch.events.every((event) => event.action === 'operation.create')).toBe(true);
    expect(createdSearch.fullRange).toEqual(base.fullRange);
    const lowerSearch = await queryAudit({ q: 'создание операции' });
    expect(lowerSearch.events.some((event) => event.id === operationEvent.id)).toBe(true);
    const securitySearch = await queryAudit({ q: 'Безопасность' });
    expect(securitySearch.events.length).toBeGreaterThan(0);
    expect(securitySearch.events.every((event) => event.category === 'security')).toBe(true);
    expect(securitySearch.events.some((event) => event.action === 'security.device.trust')).toBe(true);
    const combinedSearch = await queryAudit({ q: 'Безопасность', category: 'operations' });
    expect(combinedSearch.events).toHaveLength(0);

    const byCategoryDeviceIds = byCategory.devices.map((device) => device.id);
    expect(byCategoryDeviceIds).toContain(deviceA);
    expect(byCategoryDeviceIds).toContain(deviceB);
    const selectedDevice = await queryAudit({ category: 'operations', device: deviceB! });
    expect(selectedDevice.events).toHaveLength(0);
    expect(selectedDevice.devices.map((device) => device.id)).toContain(deviceA);
    expect(selectedDevice.devices.map((device) => device.id)).toContain(deviceB);
    const security = await queryAudit({ category: 'security' });
    expect(security.devices.map((device) => device.id).sort()).toEqual([deviceA!, deviceB!].sort());

    const adminLocalDay = await json(
      await adminCall(
        admin,
        `/users/${userId}/audit?from=${operationLocalDate}&to=${operationLocalDate}&limit=100`,
      ),
      auditPageSchema,
    );
    expect(adminLocalDay.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(adminLocalDay.fullRange).toEqual(base.fullRange);
    const adminUtcDay = await json(
      await adminCall(admin, `/users/${userId}/audit?from=${utcDate}&to=${utcDate}&limit=100`),
      auditPageSchema,
    );
    expect(adminUtcDay.events.some((event) => event.id === operationEvent.id)).toBe(false);
    const adminByCategory = await json(
      await adminCall(admin, `/users/${userId}/audit?category=operations`),
      auditPageSchema,
    );
    expect(adminByCategory.fullRange).toEqual(base.fullRange);

    expect(base.retentionDays).toBeNull();
    expect(base.events.every((event) => typeof event.actorLabel === 'string' && event.actorLabel.length > 0)).toBe(
      true,
    );
    expect(base.actors).toEqual(expect.arrayContaining([expect.objectContaining({ value: 'self' })]));
    expect(base.targetTypes).toEqual(expect.arrayContaining([expect.objectContaining({ value: 'operation' })]));

    const byTargetType = await queryAudit({ targetType: 'operation' });
    expect(byTargetType.events.length).toBeGreaterThan(0);
    expect(byTargetType.events.every((event) => event.action.startsWith('operation.'))).toBe(true);
    expect(byTargetType.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(byTargetType.targetTypes).toEqual(base.targetTypes);

    const byActorSelf = await queryAudit({ actor: 'self' });
    expect(byActorSelf.events.length).toBeGreaterThan(0);
    expect(byActorSelf.events.every((event) => event.actorId === userId)).toBe(true);
    expect(byActorSelf.events.some((event) => event.id === operationEvent.id)).toBe(true);
    expect(byActorSelf.actors).toBeDefined();

    const byActorSystem = await queryAudit({ actor: 'system' });
    expect(byActorSystem.events.every((event) => event.actorId === null)).toBe(true);

    const searchByActorEmail = await queryAudit({ q: email });
    expect(searchByActorEmail.events.some((event) => event.id === operationEvent.id)).toBe(true);
    const searchByPortfolio = await queryAudit({ q: own.name });
    expect(searchByPortfolio.events.some((event) => event.id === operationEvent.id)).toBe(true);

    const csvResponse = await fetch(origin + '/api/audit/export?category=operations&format=csv', {
      headers: { origin, cookie: cookieA },
    });
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get('content-type')).toContain('text/csv');
    const csvBuffer = Buffer.from(await csvResponse.arrayBuffer());
    expect([...csvBuffer.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = csvBuffer.toString('utf8');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('id;occurredAt;occurredAtLocal;timezone;actorId;actor;actionCode;action;');
    expect(csv).toContain('operation.create');
    expect(csv).toContain(operationEvent.actorLabel);

    const jsonResponse = await fetch(origin + '/api/audit/export?category=operations&format=json', {
      headers: { origin, cookie: cookieA },
    });
    expect(jsonResponse.status).toBe(200);
    const rows = (await jsonResponse.json()) as Record<string, unknown>[];
    const operationRow = rows.find((row) => row.id === operationEvent.id);
    expect(operationRow).toMatchObject({
      actor: operationEvent.actorLabel,
      actionCode: 'operation.create',
      action: 'Создание операции',
      categoryCode: 'operations',
      category: 'Операции',
      targetType: 'Операция',
      targetId: operation.id,
      timezone,
    });
    expect(String(operationRow?.portfolios)).toContain(own.name);
    expect(String(operationRow?.occurredAtLocal)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    expect(
      (
        await fetch(origin + '/api/audit/export?format=csv', {
          headers: { origin, cookie: cookieA },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(origin + '/api/audit/export', {
          headers: { origin, cookie: cookieA },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(origin + '/api/admin/audit/export?format=json', {
          headers: { origin, cookie: cookieA },
        })
      ).status,
    ).toBe(403);
    const adminExport = await fetch(origin + '/api/admin/audit/export?format=json&category=admin', {
      headers: { origin, cookie: admin },
    });
    expect(adminExport.status).toBe(200);
    expect(Array.isArray(await adminExport.json())).toBe(true);
    const adminUserExport = await adminCall(admin, `/users/${userId}/audit/export?format=csv`);
    expect(adminUserExport.status).toBe(200);
    expect([...Buffer.from(await adminUserExport.arrayBuffer()).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
}
