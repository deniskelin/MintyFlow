import { createHmac, randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  DEFAULT_DEVICE_IDLE_MINUTES,
  DEVICE_PRESENCE_TTL_MS,
  adminUserDetailResponseSchema,
  auditOwnResponseSchema,
  auditPageSchema,
  deviceListSchema,
  idResponse,
  invitationResponse,
  portfolioPresentSchema,
  registerResponseSchema,
  renewResponseSchema,
  sessionSchema,
  telegramLinkTokenSchema,
  trustedSessionSchema,
  updateDeviceResponseSchema,
} from '@mintyflow/contracts';
import { withTestDatabase } from './database';
import { api, internalOrigin, json, jsonObject, origin } from './http';

const password = 'MintyFlow device fixture 2026';
const adminPassword = 'MintyFlow test fixture 2026';
const iphoneSafari =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const windowsChrome =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const androidChrome =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

type Cookies = Record<string, string>;

function call(
  path: string,
  {
    method = 'GET',
    body,
    cookie,
    headers = {},
    base = origin,
  }: { method?: string; body?: object; cookie?: string; headers?: Record<string, string>; base?: string } = {},
) {
  return fetch(base + path, {
    method,
    headers: {
      origin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function cookieMap(response: Response, base: Cookies = {}): Cookies {
  const map = { ...base };
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(';')[0]!;
    const index = pair.indexOf('=');
    if (index < 0) continue;
    const name = pair.slice(0, index);
    const token = pair.slice(index + 1);
    if (token) map[name] = token;
    else delete map[name];
  }
  return map;
}

function cookieHeader(cookies: Cookies) {
  return Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

function clearedCookie(response: Response, name: string) {
  return response.headers
    .getSetCookie()
    .some((value) => value.startsWith(name + '=;') && value.includes('Expires=Thu, 01 Jan 1970'));
}

async function session(cookie: string) {
  const response = await call('/api/auth/session', { cookie });
  expect(response.status).toBe(200);
  return await json(response, sessionSchema);
}

async function devices(cookie: string, userAgent?: string, options: { base?: string; ip?: string } = {}) {
  const response = await call('/api/auth/devices', {
    cookie,
    ...(options.base ? { base: options.base } : {}),
    headers: {
      ...(userAgent ? { 'user-agent': userAgent } : {}),
      ...(options.ip ? { 'x-forwarded-for': options.ip } : {}),
    },
  });
  expect(response.status).toBe(200);
  return await json(response, deviceListSchema);
}

async function invitedUser(adminCookie: string, userAgent: string, ip = '203.0.113.10') {
  const portfolio = await json(
    await api(adminCookie, '', { name: 'Устройства ' + randomUUID().slice(0, 8) }),
    portfolioPresentSchema,
  );
  const invite = await json(
    await api(adminCookie, '/' + portfolio.id + '/invitations', { role: 'VIEWER' }),
    invitationResponse,
  );
  const email = `devices-${randomUUID().slice(0, 8)}@example.test`;
  const response = await call('/api/auth/register', {
    method: 'POST',
    base: internalOrigin,
    body: { email, password, invite: invite.token },
    headers: { 'user-agent': userAgent, 'x-forwarded-for': ip },
  });
  expect(response.status).toBe(201);
  const registered = await json(response.clone(), registerResponseSchema);
  return { email, userId: registered.user.id, response };
}

function adminCall(cookie: string, path: string, data?: object) {
  return call('/api/admin' + path, {
    method: data ? 'POST' : 'GET',
    cookie,
    ...(data ? { body: data } : {}),
  });
}

function internalToken() {
  return createHmac('sha256', 'test-telegram-internal-secret').update('mintyflow:telegram-internal').digest('hex');
}

function internal(path: string, body: object) {
  return fetch(internalOrigin + '/api/internal/telegram/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mintyflow-internal': internalToken() },
    body: JSON.stringify(body),
  });
}

async function ownAudit(cookie: string, query = '') {
  const response = await fetch(origin + '/api/audit' + query, { headers: { origin, cookie } });
  expect(response.status).toBe(200);
  return await json(response, auditOwnResponseSchema);
}

async function adminAudit(cookie: string, userId: string, query = '') {
  const response = await adminCall(cookie, '/users/' + userId + '/audit' + query);
  expect(response.status).toBe(200);
  return await json(response, auditPageSchema);
}

export function deviceTests(adminCookie: () => string) {
  test('persistent device keeps metadata across logout and reuses its browser cookie', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, iphoneSafari);
    const setCookies = registered.headers.getSetCookie();
    for (const name of ['mintyflow_session', 'mintyflow_client']) {
      const value = setCookies.find((item) => item.startsWith(name + '='));
      expect(value, name).toBeTruthy();
      expect(value!).toContain('HttpOnly');
      expect(value!).toContain('SameSite=Strict');
    }
    expect(setCookies.find((item) => item.startsWith('mintyflow_client='))!).toMatch(/Expires=/);

    let cookies = cookieMap(registered);
    const clientToken = cookies.mintyflow_client!;
    const initial = await devices(cookieHeader(cookies), iphoneSafari, {
      base: internalOrigin,
      ip: '203.0.113.10',
    });
    expect(initial.devices).toHaveLength(1);
    const first = initial.devices[0]!;
    expect(initial.current).toBe(first.id);
    expect(first).toMatchObject({
      name: null,
      deviceName: null,
      platform: 'iPhone',
      browser: 'Safari',
      ip: '203.0.113.10',
      isCurrent: true,
      status: 'authorized',
      online: false,
      authorized: true,
      hasPin: false,
      trusted: false,
      trustedUntil: null,
      idleMinutes: DEFAULT_DEVICE_IDLE_MINUTES,
    });
    expect(first.expiresAt).toBeTruthy();
    const raw = await jsonObject(
      await call('/api/auth/devices', {
        base: internalOrigin,
        cookie: cookieHeader(cookies),
        headers: { 'user-agent': iphoneSafari, 'x-forwarded-for': '203.0.113.10' },
      }),
    );
    expect(JSON.stringify(raw)).not.toMatch(/pinHash|clientHash|trustedHash|deviceHash/);

    const trust = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Личный iPhone', pin: '012345', days: 7, idleMinutes: 5 },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': iphoneSafari },
    });
    expect(trust.status).toBe(200);
    const trusted = await json(trust.clone(), trustedSessionSchema);
    expect(trusted.idleMinutes).toBe(5);
    cookies = cookieMap(trust, cookies);
    const trustedToken = cookies.mintyflow_device!;
    expect(trustedToken).toBeTruthy();
    const afterTrust = await devices(cookieHeader(cookies), iphoneSafari);
    expect(afterTrust.current).toBe(first.id);
    expect(afterTrust.devices).toHaveLength(1);
    expect(afterTrust.devices[0]).toMatchObject({
      id: first.id,
      name: 'Личный iPhone',
      deviceName: 'Личный iPhone',
      hasPin: true,
      trusted: true,
      status: 'authorized',
      online: false,
      authorized: true,
      idleMinutes: 5,
      isCurrent: true,
      trustedUntil: trusted.trustedUntil,
    });

    const logout = await call('/api/auth/logout', {
      method: 'POST',
      body: {},
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': iphoneSafari },
    });
    expect(logout.status).toBe(204);
    expect(clearedCookie(logout, 'mintyflow_session')).toBe(true);
    expect(clearedCookie(logout, 'mintyflow_device')).toBe(true);
    expect(clearedCookie(logout, 'mintyflow_client')).toBe(false);
    expect(await session(cookieHeader(cookies))).toMatchObject({ user: null });
    const oldUnlock = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '012345' },
      cookie: `mintyflow_device=${trustedToken}`,
    });
    expect(oldUnlock.status).toBe(401);

    const secondLogin = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': windowsChrome, 'x-forwarded-for': '198.51.100.20' },
    });
    expect(secondLogin.status).toBe(200);
    const secondCookies = cookieMap(secondLogin);
    const secondList = await devices(cookieHeader(secondCookies), windowsChrome);
    expect(secondList.devices).toHaveLength(2);
    expect(secondList.devices.find((device) => device.isCurrent)).toMatchObject({
      platform: 'Windows',
      browser: 'Chrome',
      status: 'authorized',
      online: false,
      authorized: true,
    });
    expect(secondList.devices.find((device) => device.id === first.id)).toMatchObject({
      id: first.id,
      name: 'Личный iPhone',
      platform: 'iPhone',
      browser: 'Safari',
      hasPin: false,
      trusted: false,
      trustedUntil: null,
      online: false,
      authorized: false,
      status: 'offline',
      isCurrent: false,
    });

    // Повторный вход с cookie браузера продолжает ту же запись устройства.
    const relogin = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: `mintyflow_client=${clientToken}`,
      headers: { 'user-agent': iphoneSafari },
    });
    expect(relogin.status).toBe(200);
    const reloginCookies = cookieMap(relogin, { mintyflow_client: clientToken });
    expect(reloginCookies.mintyflow_client).toBe(clientToken);
    const reloginList = await devices(cookieHeader(reloginCookies), iphoneSafari);
    expect(reloginList.current).toBe(first.id);
    expect(reloginList.devices).toHaveLength(2);
    expect(reloginList.devices.find((device) => device.id === first.id)).toMatchObject({
      status: 'authorized',
      online: false,
      authorized: true,
      isCurrent: true,
      hasPin: false,
      trusted: false,
      name: 'Личный iPhone',
    });

    // Одно устройство может иметь несколько активных сессий.
    const again = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: cookieHeader(reloginCookies),
      headers: { 'user-agent': iphoneSafari },
    });
    expect(again.status).toBe(200);
    const againCookies = cookieMap(again, reloginCookies);
    expect((await session(cookieHeader(reloginCookies))).user).toBeTruthy();
    expect((await session(cookieHeader(againCookies))).user).toBeTruthy();
    const multi = await devices(cookieHeader(againCookies), iphoneSafari);
    expect(multi.devices).toHaveLength(2);
    expect(multi.devices.filter((device) => device.id === first.id)).toHaveLength(1);
  });

  test('device presence heartbeat separates online, authorized and expired states', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, windowsChrome, '203.0.113.80');
    let cookies = cookieMap(registered);
    const initial = await devices(cookieHeader(cookies), windowsChrome);
    const device = initial.devices[0]!;
    expect(device).toMatchObject({ status: 'authorized', online: false, authorized: true });
    const expiresAt = device.expiresAt;

    expect((await call('/api/auth/devices/presence', { method: 'POST', body: { online: true } })).status).toBe(401);
    expect(
      (
        await call('/api/auth/devices/presence', {
          method: 'POST',
          body: { online: true },
          cookie: cookieHeader(cookies),
          headers: { origin: 'https://other.example' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('/api/auth/devices/presence', {
          method: 'POST',
          body: { online: 'yes' },
          cookie: cookieHeader(cookies),
        })
      ).status,
    ).toBe(400);

    const online = await call('/api/auth/devices/presence', {
      method: 'POST',
      body: { online: true },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(online.status).toBe(204);
    let current = await devices(cookieHeader(cookies), windowsChrome);
    expect(current.devices[0]).toMatchObject({
      id: device.id,
      status: 'online',
      online: true,
      authorized: true,
      expiresAt,
    });

    // Потеря соединения не завершает сеанс: устройство остаётся авторизованным.
    expect(
      (
        await call('/api/auth/devices/presence', {
          method: 'POST',
          body: { online: false },
          cookie: cookieHeader(cookies),
        })
      ).status,
    ).toBe(204);
    current = await devices(cookieHeader(cookies), windowsChrome);
    expect(current.devices[0]).toMatchObject({
      id: device.id,
      status: 'authorized',
      online: false,
      authorized: true,
    });

    // Без свежего heartbeat присутствие истекает само.
    await call('/api/auth/devices/presence', {
      method: 'POST',
      body: { online: true },
      cookie: cookieHeader(cookies),
    });
    await withTestDatabase(async (pool) => {
      await pool.query(
        'UPDATE "Device" SET "presentAt" = now() - ($1::int * interval \'1 second\') WHERE id = $2',
        [Math.ceil(DEVICE_PRESENCE_TTL_MS / 1000) + 1, device.id],
      );
    });
    current = await devices(cookieHeader(cookies), windowsChrome);
    expect(current.devices[0]).toMatchObject({
      id: device.id,
      status: 'authorized',
      online: false,
      authorized: true,
    });

    // Выход сбрасывает присутствие, поэтому повторный вход начинается как авторизованный.
    await call('/api/auth/devices/presence', {
      method: 'POST',
      body: { online: true },
      cookie: cookieHeader(cookies),
    });
    const logout = await call('/api/auth/logout', {
      method: 'POST',
      body: {},
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(logout.status).toBe(204);
    const afterLogout = cookieMap(logout, cookies);
    const relogin = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: `mintyflow_client=${afterLogout.mintyflow_client}`,
      headers: { 'user-agent': windowsChrome },
    });
    expect(relogin.status).toBe(200);
    cookies = cookieMap(relogin, afterLogout);
    current = await devices(cookieHeader(cookies), windowsChrome);
    expect(current.devices[0]).toMatchObject({
      id: device.id,
      status: 'authorized',
      online: false,
      authorized: true,
    });
  });

  test('unknown device cookie creates a new device, statuses change and revoke forgets the device', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, windowsChrome);
    let cookiesA = cookieMap(registered);
    const initial = await devices(cookieHeader(cookiesA), windowsChrome);
    const deviceA = initial.devices[0]!;
    expect(deviceA).toMatchObject({
      platform: 'Windows',
      browser: 'Chrome',
      status: 'authorized',
      online: false,
      authorized: true,
    });

    const unknownClient = 'A'.repeat(43);
    const loginB = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: `mintyflow_client=${unknownClient}`,
      headers: { 'user-agent': androidChrome, 'x-forwarded-for': '198.51.100.30' },
    });
    expect(loginB.status).toBe(200);
    let cookiesB = cookieMap(loginB);
    expect(cookiesB.mintyflow_client).not.toBe(unknownClient);
    const listB = await devices(cookieHeader(cookiesB), androidChrome);
    expect(listB.devices).toHaveLength(2);
    expect(listB.current).not.toBe(deviceA.id);
    const deviceB = listB.devices.find((device) => device.id === listB.current)!;
    expect(deviceB).toMatchObject({
      platform: 'Android',
      browser: 'Chrome',
      isCurrent: true,
      status: 'authorized',
      online: false,
      authorized: true,
    });

    const unknownUnlock = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '012345' },
      cookie: `mintyflow_device=${'B'.repeat(43)}`,
    });
    expect(unknownUnlock.status).toBe(401);
    expect(await jsonObject(unknownUnlock)).toEqual({ remaining: 0 });

    // Продление обновляет активность, IP и платформу устройства.
    const renew = await call('/api/auth/session/renew', {
      method: 'POST',
      base: internalOrigin,
      body: {},
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': iphoneSafari, 'x-forwarded-for': '198.51.100.77' },
    });
    expect(renew.status).toBe(200);
    await json(renew.clone(), renewResponseSchema);
    cookiesA = cookieMap(renew, cookiesA);
    const afterRenew = await devices(cookieHeader(cookiesB), androidChrome);
    expect(afterRenew.devices.find((device) => device.id === deviceA.id)).toMatchObject({
      platform: 'iPhone',
      browser: 'Safari',
      ip: '198.51.100.77',
    });

    const trustB = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Телефон в блокировке', pin: '654321' },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(trustB.status).toBe(200);
    cookiesB = cookieMap(trustB, cookiesB);
    const lockB = await call('/api/auth/devices/lock', {
      method: 'POST',
      body: {},
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(lockB.status).toBe(204);
    expect(await session(cookieHeader(cookiesB))).toMatchObject({ user: null, locked: true });
    const lockedList = await devices(cookieHeader(cookiesA), iphoneSafari);
    expect(lockedList.devices.find((device) => device.id === deviceB.id)).toMatchObject({
      status: 'locked',
      online: false,
      authorized: false,
      hasPin: true,
      trusted: true,
      isCurrent: false,
    });

    const unlocked = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '654321' },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(unlocked.status).toBe(200);
    await json(unlocked.clone(), trustedSessionSchema);
    cookiesB = cookieMap(unlocked, cookiesB);
    expect((await session(cookieHeader(cookiesB))).user).toBeTruthy();

    const loginC = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': windowsChrome },
    });
    expect(loginC.status).toBe(200);
    const cookiesC = cookieMap(loginC);
    const listC = await devices(cookieHeader(cookiesC), windowsChrome);
    const deviceC = listC.devices.find((device) => device.id === listC.current)!;
    const logoutC = await call('/api/auth/logout', {
      method: 'POST',
      body: {},
      cookie: cookieHeader(cookiesC),
      headers: { 'user-agent': windowsChrome },
    });
    expect(logoutC.status).toBe(204);
    const afterLogoutC = await devices(cookieHeader(cookiesA), iphoneSafari);
    expect(afterLogoutC.devices.find((device) => device.id === deviceC.id)).toMatchObject({
      status: 'offline',
      online: false,
      authorized: false,
      hasPin: false,
      trusted: false,
      isCurrent: false,
    });

    const revokeB = await call('/api/auth/devices/revoke', {
      method: 'POST',
      body: { id: deviceB.id },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': iphoneSafari },
    });
    expect(revokeB.status).toBe(204);
    const afterRevoke = await devices(cookieHeader(cookiesA), iphoneSafari);
    expect(afterRevoke.devices.some((device) => device.id === deviceB.id)).toBe(false);
    expect(afterRevoke.devices.some((device) => device.id === deviceC.id)).toBe(true);
    expect(
      (
        await call('/api/auth/devices/revoke', {
          method: 'POST',
          body: { id: 'not-a-device' },
          cookie: cookieHeader(cookiesA),
        })
      ).status,
    ).toBe(400);
    expect((await session(cookieHeader(cookiesB))).user).toBeNull();
    expect(
      (
        await call('/api/auth/devices/renew', {
          method: 'POST',
          body: {},
          cookie: cookieHeader(cookiesB),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '654321' },
          cookie: cookieHeader(cookiesB),
        })
      ).status,
    ).toBe(401);
  });

  test('PIN is set and changed only on the current device', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, windowsChrome, '203.0.113.40');
    let cookiesA = cookieMap(registered);
    const deviceA = (await devices(cookieHeader(cookiesA), windowsChrome)).devices[0]!;
    const loginB = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': androidChrome, 'x-forwarded-for': '198.51.100.41' },
    });
    expect(loginB.status).toBe(200);
    let cookiesB = cookieMap(loginB);
    const listB = await devices(cookieHeader(cookiesB), androidChrome);
    const deviceB = listB.devices.find((device) => device.id === listB.current)!;
    expect(deviceB.id).not.toBe(deviceA.id);

    const first = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Ноутбук', pin: '111111', days: 30, idleMinutes: 15 },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(first.status).toBe(200);
    cookiesA = cookieMap(first, cookiesA);
    const firstState = await json(first.clone(), trustedSessionSchema);
    expect(firstState.idleMinutes).toBe(15);
    expect(Math.round((Date.parse(firstState.trustedUntil) - Date.now()) / 86400000)).toBe(30);

    // Другой идентификатор в теле игнорируется: PIN меняется только на текущем устройстве.
    const trustB = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: {
        password,
        name: 'Планшет',
        pin: '222222',
        days: 7,
        idleMinutes: 5,
        id: deviceA.id,
        deviceId: deviceA.id,
      },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(trustB.status).toBe(200);
    cookiesB = cookieMap(trustB, cookiesB);
    const afterB = await devices(cookieHeader(cookiesA), windowsChrome);
    expect(afterB.devices.find((device) => device.id === deviceA.id)).toMatchObject({
      name: 'Ноутбук',
      hasPin: true,
      trusted: true,
      idleMinutes: 15,
      trustedUntil: firstState.trustedUntil,
    });
    expect(afterB.devices.find((device) => device.id === deviceB.id)).toMatchObject({
      name: 'Планшет',
      hasPin: true,
      trusted: true,
      idleMinutes: 5,
    });

    const change = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Ноутбук 2', pin: '333333', days: 10, idleMinutes: 20 },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(change.status).toBe(200);
    cookiesA = cookieMap(change, cookiesA);
    const changed = await json(change.clone(), trustedSessionSchema);
    expect(changed.idleMinutes).toBe(20);
    const afterChange = await devices(cookieHeader(cookiesA), windowsChrome);
    expect(afterChange.devices.find((device) => device.id === deviceA.id)).toMatchObject({
      name: 'Ноутбук 2',
      hasPin: true,
      trusted: true,
      idleMinutes: 20,
      trustedUntil: changed.trustedUntil,
    });

    const lockA = await call('/api/auth/devices/lock', {
      method: 'POST',
      body: {},
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(lockA.status).toBe(204);
    cookiesA = cookieMap(lockA, cookiesA);
    const oldPin = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '111111' },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(oldPin.status).toBe(401);
    const newPin = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '333333' },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(newPin.status).toBe(200);
    await json(newPin.clone(), trustedSessionSchema);

    // PIN второго устройства не изменился.
    expect(
      (
        await call('/api/auth/devices/lock', {
          method: 'POST',
          body: {},
          cookie: cookieHeader(cookiesB),
          headers: { 'user-agent': androidChrome },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '222222' },
          cookie: cookieHeader(cookiesB),
          headers: { 'user-agent': androidChrome },
        })
      ).status,
    ).toBe(200);
  });

  test('device info updates separately from PIN and keeps trust terms when PIN changes', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, windowsChrome, '203.0.113.45');
    let cookies = cookieMap(registered);
    const device = (await devices(cookieHeader(cookies), windowsChrome)).devices[0]!;

    const renameOnly = await call('/api/auth/devices/update', {
      method: 'POST',
      body: { password, name: 'Ноутбук до PIN' },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(renameOnly.status).toBe(200);
    const renamedState = await json(renameOnly.clone(), updateDeviceResponseSchema);
    expect(renamedState).toMatchObject({ trustedUntil: null, idleMinutes: DEFAULT_DEVICE_IDLE_MINUTES });
    expect((await devices(cookieHeader(cookies), windowsChrome)).devices[0]).toMatchObject({
      id: device.id,
      name: 'Ноутбук до PIN',
      hasPin: false,
      trusted: false,
    });

    const firstTrust = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Ноутбук', pin: '111111', days: 30, idleMinutes: 15 },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(firstTrust.status).toBe(200);
    cookies = cookieMap(firstTrust, cookies);

    const update = await call('/api/auth/devices/update', {
      method: 'POST',
      body: { password, name: 'Ноутбук 2', days: 10, idleMinutes: 20 },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(update.status).toBe(200);
    const updated = await json(update.clone(), updateDeviceResponseSchema);
    expect(updated.idleMinutes).toBe(20);
    expect(Math.round((Date.parse(updated.trustedUntil!) - Date.now()) / 86400000)).toBe(10);
    expect((await devices(cookieHeader(cookies), windowsChrome)).devices[0]).toMatchObject({
      name: 'Ноутбук 2',
      hasPin: true,
      trusted: true,
      idleMinutes: 20,
      trustedUntil: updated.trustedUntil,
    });
    expect(
      (
        await call('/api/auth/devices/update', {
          method: 'POST',
          body: { password: 'wrong-password', name: 'Чужое имя' },
          cookie: cookieHeader(cookies),
        })
      ).status,
    ).toBe(401);

    const changePin = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Ноутбук 2', pin: '222222' },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(changePin.status).toBe(200);
    cookies = cookieMap(changePin, cookies);
    const changed = await json(changePin.clone(), trustedSessionSchema);
    expect(changed.idleMinutes).toBe(20);
    expect(changed.trustedUntil).toBe(updated.trustedUntil);

    const lock = await call('/api/auth/devices/lock', {
      method: 'POST',
      body: {},
      cookie: cookieHeader(cookies),
    });
    expect(lock.status).toBe(204);
    cookies = cookieMap(lock, cookies);
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '111111' },
          cookie: cookieHeader(cookies),
        })
      ).status,
    ).toBe(401);
    const unlock = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '222222' },
      cookie: cookieHeader(cookies),
    });
    expect(unlock.status).toBe(200);
    cookies = cookieMap(unlock, cookies);

    const audit = await ownAudit(cookieHeader(cookies), '?category=security');
    expect(audit.events.some((event) => event.action === 'security.device.update')).toBe(true);
    expect(email).toBeTruthy();
  });

  test('forgetting any device clears sessions and trust; current forget also clears cookies', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, windowsChrome, '203.0.113.50');
    let cookiesA = cookieMap(registered);
    const deviceA = (await devices(cookieHeader(cookiesA), windowsChrome)).devices[0]!;
    const clientA = cookiesA.mintyflow_client!;

    // У одного устройства может быть несколько сессий.
    const againA = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: `mintyflow_client=${clientA}`,
      headers: { 'user-agent': windowsChrome },
    });
    expect(againA.status).toBe(200);
    const cookiesA2 = cookieMap(againA, cookiesA);
    expect(cookiesA2.mintyflow_client).toBe(clientA);

    const trustA = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Забываемый ноутбук', pin: '111111', days: 30 },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(trustA.status).toBe(200);
    cookiesA = cookieMap(trustA, cookiesA);
    const deviceTokenA = cookiesA.mintyflow_device!;

    const loginB = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': androidChrome, 'x-forwarded-for': '198.51.100.51' },
    });
    expect(loginB.status).toBe(200);
    let cookiesB = cookieMap(loginB);
    const deviceB = (await devices(cookieHeader(cookiesB), androidChrome)).devices.find(
      (device) => device.id !== deviceA.id,
    )!;
    const trustB = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Забываемый телефон', pin: '222222', days: 30 },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(trustB.status).toBe(200);
    cookiesB = cookieMap(trustB, cookiesB);
    const deviceTokenB = cookiesB.mintyflow_device!;

    const forgetA = await call('/api/auth/devices/revoke', {
      method: 'POST',
      body: { id: deviceA.id },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(forgetA.status).toBe(204);
    expect(clearedCookie(forgetA, 'mintyflow_session')).toBe(false);
    expect(clearedCookie(forgetA, 'mintyflow_device')).toBe(false);
    expect((await session(cookieHeader(cookiesA))).user).toBeNull();
    expect((await session(cookieHeader(cookiesA2))).user).toBeNull();
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '111111' },
          cookie: `mintyflow_device=${deviceTokenA}`,
        })
      ).status,
    ).toBe(401);

    // Повторное забывание идемпотентно и не дублирует журнал.
    expect(
      (
        await call('/api/auth/devices/revoke', {
          method: 'POST',
          body: { id: deviceA.id },
          cookie: cookieHeader(cookiesB),
        })
      ).status,
    ).toBe(204);
    const afterForget = await devices(cookieHeader(cookiesB), androidChrome);
    expect(afterForget.devices).toHaveLength(1);
    expect(afterForget.devices.some((device) => device.id === deviceA.id)).toBe(false);
    const audit = await json(
      await call('/api/audit?category=security', { cookie: cookieHeader(cookiesB) }),
      auditOwnResponseSchema,
    );
    expect(
      audit.events.filter((event) => event.action === 'security.device.revoke' && event.entityId === deviceA.id),
    ).toHaveLength(1);

    // Повторный вход с браузера забытого устройства создаёт новую запись, а не оживляет старую.
    const reloginA = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: `mintyflow_client=${clientA}`,
      headers: { 'user-agent': windowsChrome, 'x-forwarded-for': '198.51.100.60' },
    });
    expect(reloginA.status).toBe(200);
    const cookiesA3 = cookieMap(reloginA);
    expect(cookiesA3.mintyflow_client).not.toBe(clientA);
    const listA3 = await devices(cookieHeader(cookiesA3), windowsChrome);
    const deviceA3 = listA3.devices.find((device) => device.id === listA3.current)!;
    expect(deviceA3.id).not.toBe(deviceA.id);
    expect(deviceA3).toMatchObject({
      name: null,
      hasPin: false,
      trusted: false,
      isCurrent: true,
    });
    expect(listA3.devices.some((device) => device.id === deviceA.id)).toBe(false);

    const forgetB = await call('/api/auth/devices/revoke', {
      method: 'POST',
      body: { id: deviceB.id },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome },
    });
    expect(forgetB.status).toBe(204);
    expect(clearedCookie(forgetB, 'mintyflow_session')).toBe(true);
    expect(clearedCookie(forgetB, 'mintyflow_device')).toBe(true);
    expect((await session(cookieHeader(cookiesB))).user).toBeNull();
    expect(
      (
        await call('/api/auth/devices/renew', {
          method: 'POST',
          body: {},
          cookie: cookieHeader(cookiesB),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '222222' },
          cookie: `mintyflow_device=${deviceTokenB}`,
        })
      ).status,
    ).toBe(401);

    expect(
      (
        await call('/api/auth/devices/revoke', {
          method: 'POST',
          body: { id: deviceB.id },
          cookie: cookieHeader(cookiesA3),
        })
      ).status,
    ).toBe(204);
    const afterCurrentForget = await devices(cookieHeader(cookiesA3), windowsChrome);
    expect(afterCurrentForget.devices.some((device) => device.id === deviceB.id)).toBe(false);
  });

  test('admin revoke-sessions, block and account deletion clear device trust and PIN', async () => {
    const admin = adminCookie();
    const { email, userId, response: registered } = await invitedUser(admin, windowsChrome);
    let cookies = cookieMap(registered);
    const trust = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Рабочий компьютер', pin: '123456', days: 30 },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(trust.status).toBe(200);
    cookies = cookieMap(trust, cookies);
    const before = await json(await adminCall(admin, '/users/' + userId), adminUserDetailResponseSchema);
    expect(before.user.sessions).toBe(1);
    expect(before.user.trustedDevices).toBe(1);

    const revokeSessions = await adminCall(admin, '/users/' + userId + '/revoke-sessions', {
      password: adminPassword,
    });
    expect(revokeSessions.status).toBe(204);
    expect((await call('/api/auth/devices', { cookie: cookieHeader(cookies) })).status).toBe(401);
    const revoked = await json(await adminCall(admin, '/users/' + userId), adminUserDetailResponseSchema);
    expect(revoked.user.sessions).toBe(0);
    expect(revoked.user.trustedDevices).toBe(0);

    // Запись устройства остаётся в списке как не в сети после нового входа.
    const relogin = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: `mintyflow_client=${cookies.mintyflow_client}`,
      headers: { 'user-agent': windowsChrome },
    });
    expect(relogin.status).toBe(200);
    cookies = cookieMap(relogin, { mintyflow_client: cookies.mintyflow_client! });
    const afterAdminRevoke = await devices(cookieHeader(cookies), windowsChrome);
    expect(afterAdminRevoke.devices).toHaveLength(1);
    expect(afterAdminRevoke.devices[0]).toMatchObject({
      name: 'Рабочий компьютер',
      hasPin: false,
      trusted: false,
      status: 'authorized',
      online: false,
      authorized: true,
    });

    const trustAgain = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Рабочий компьютер', pin: '123456', days: 30 },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(trustAgain.status).toBe(200);
    cookies = cookieMap(trustAgain, cookies);
    const block = await adminCall(admin, '/users/' + userId + '/block', {
      reason: 'Проверка устройств',
      password: adminPassword,
    });
    expect(block.status).toBe(204);
    const blocked = await json(await adminCall(admin, '/users/' + userId), adminUserDetailResponseSchema);
    expect(blocked.user).toMatchObject({ status: 'BLOCKED', sessions: 0, trustedDevices: 0 });
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '123456' },
          cookie: cookieHeader(cookies),
        })
      ).status,
    ).toBe(401);
    expect((await adminCall(admin, '/users/' + userId + '/unblock', { password: adminPassword })).status).toBe(204);

    // Удаление аккаунта удаляет устройство и снимает доверие.
    const relogin2 = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(relogin2.status).toBe(200);
    cookies = cookieMap(relogin2, cookies);
    const trustBeforeDelete = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Удаляемое устройство', pin: '123456' },
      cookie: cookieHeader(cookies),
      headers: { 'user-agent': windowsChrome },
    });
    expect(trustBeforeDelete.status).toBe(200);
    cookies = cookieMap(trustBeforeDelete, cookies);
    const deleted = await call('/api/auth/danger/delete-account', {
      method: 'POST',
      body: { phrase: email, password, transfers: [] },
      cookie: cookieHeader(cookies),
    });
    expect(deleted.status).toBe(204);
    expect(clearedCookie(deleted, 'mintyflow_session')).toBe(true);
    expect(clearedCookie(deleted, 'mintyflow_client')).toBe(true);
    expect(clearedCookie(deleted, 'mintyflow_device')).toBe(true);
    expect(
      (
        await call('/api/auth/devices/unlock', {
          method: 'POST',
          body: { pin: '123456' },
          cookie: cookieHeader(cookies),
        })
      ).status,
    ).toBe(401);
    expect((await call('/api/auth/session', { cookie: cookieHeader(cookies) })).status).toBe(200);
    expect(await session(cookieHeader(cookies))).toMatchObject({ user: null });
  });

  test('audit events bind to session devices and support device, none and forgotten filters', async () => {
    const admin = adminCookie();
    const { email, userId, response: registered } = await invitedUser(admin, windowsChrome, '203.0.113.10');
    const cookiesA = cookieMap(registered);
    const first = await devices(cookieHeader(cookiesA), windowsChrome);
    const deviceA = first.current;
    const adminDevices = await devices(admin);
    const adminDeviceId = adminDevices.current;
    const adminSession = await session(admin);
    const adminId = adminSession.user!.id;

    const own = await json(
      await api(cookieHeader(cookiesA), '', { name: 'Журнал устройств ' + randomUUID().slice(0, 8) }),
      portfolioPresentSchema,
    );
    const opA = await json(
      await api(cookieHeader(cookiesA), '/' + own.id + '/operations', {
        name: 'Секретная операция',
        kind: 'EXPENSE',
        amount: '77700',
        date: '2026-12-15',
      }),
      idResponse,
    );

    const loginB = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': iphoneSafari, 'x-forwarded-for': '198.51.100.40' },
    });
    expect(loginB.status).toBe(200);
    let cookiesB = cookieMap(loginB);
    const deviceB = (await devices(cookieHeader(cookiesB), iphoneSafari)).current;
    expect(deviceB).not.toBe(deviceA);
    const trustB = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Забытый телефон', pin: '123456', days: 7 },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': iphoneSafari, 'x-forwarded-for': '198.51.100.40' },
    });
    expect(trustB.status).toBe(200);
    cookiesB = cookieMap(trustB, cookiesB);
    const opB = await json(
      await api(cookieHeader(cookiesB), '/' + own.id + '/operations', {
        name: 'Операция с телефона',
        kind: 'EXPENSE',
        amount: '88800',
        date: '2026-12-15',
      }),
      idResponse,
    );

    // Неудачный вход без cookie устройства и событие Telegram-бота остаются без устройства.
    expect(
      (
        await call('/api/auth/login', {
          method: 'POST',
          body: { email, password: 'wrong-password-value' },
          headers: { 'user-agent': windowsChrome },
        })
      ).status,
    ).toBe(401);
    const link = await json(
      await call('/api/telegram/link-token', {
        method: 'POST',
        body: {},
        cookie: cookieHeader(cookiesA),
        headers: { 'user-agent': windowsChrome },
      }),
      telegramLinkTokenSchema,
    );
    const telegramId = String(700000000 + Math.floor(Math.random() * 99999999));
    expect(
      (await internal('link', { token: link.token, telegramId, chatId: telegramId, username: 'audit_target' }))
        .status,
    ).toBe(200);

    const journal = await ownAudit(cookieHeader(cookiesA), '?limit=100');
    expect(journal.devices.find((item) => item.id === deviceA)).toMatchObject({
      platform: 'Windows',
      browser: 'Chrome',
      forgotten: false,
    });
    expect(journal.devices.find((item) => item.id === deviceB)).toMatchObject({
      name: 'Забытый телефон',
      platform: 'iPhone',
      browser: 'Safari',
      forgotten: false,
    });

    const eventA = journal.events.find(
      (event) => event.action === 'operation.create' && event.entityId === opA.id,
    )!;
    expect(eventA).toMatchObject({
      deviceId: deviceA,
      device: { id: deviceA, platform: 'Windows', browser: 'Chrome', forgotten: false },
      ip: null,
      userAgent: null,
    });
    expect(JSON.stringify(eventA)).not.toContain('Секретная операция');
    expect(JSON.stringify(eventA)).not.toContain('77700');

    const eventB = journal.events.find(
      (event) => event.action === 'operation.create' && event.entityId === opB.id,
    )!;
    expect(eventB).toMatchObject({
      deviceId: deviceB,
      device: { id: deviceB, platform: 'iPhone', browser: 'Safari', name: 'Забытый телефон', forgotten: false },
      ip: null,
      userAgent: null,
    });
    const loginEventB = journal.events.find(
      (event) => event.action === 'auth.login' && event.result === 'SUCCESS' && event.deviceId === deviceB,
    );
    expect(loginEventB).toBeTruthy();
    const registerEvent = journal.events.find((event) => event.action === 'auth.register')!;
    expect(registerEvent.deviceId).toBe(deviceA);

    const failedLogin = journal.events.find((event) => event.action === 'auth.login' && event.result === 'FAILED')!;
    expect(failedLogin).toMatchObject({
      actorId: null,
      targetUserId: userId,
      deviceId: null,
      device: null,
    });
    const botEvent = journal.events.find((event) => event.action === 'telegram.link')!;
    expect(botEvent).toMatchObject({ actorId: userId, deviceId: null, device: null });

    const byDeviceA = await ownAudit(cookieHeader(cookiesA), '?device=' + deviceA + '&category=operations');
    expect(byDeviceA.events.length).toBeGreaterThan(0);
    expect(byDeviceA.events.every((event) => event.deviceId === deviceA)).toBe(true);
    expect(byDeviceA.events.some((event) => event.entityId === opA.id)).toBe(true);
    expect(byDeviceA.events.some((event) => event.entityId === opB.id)).toBe(false);

    const byDeviceB = await ownAudit(cookieHeader(cookiesA), '?device=' + deviceB);
    expect(byDeviceB.events.length).toBeGreaterThan(0);
    expect(byDeviceB.events.every((event) => event.deviceId === deviceB)).toBe(true);
    expect(byDeviceB.events.some((event) => event.entityId === opB.id)).toBe(true);

    const withoutDevice = await ownAudit(cookieHeader(cookiesA), '?device=none');
    expect(withoutDevice.events.length).toBeGreaterThan(0);
    expect(withoutDevice.events.every((event) => event.deviceId === null && event.device === null)).toBe(true);
    expect(withoutDevice.events.some((event) => event.action === 'auth.login' && event.result === 'FAILED')).toBe(
      true,
    );
    expect(withoutDevice.events.some((event) => event.action === 'telegram.link')).toBe(true);
    expect(withoutDevice.devices.some((item) => item.id === deviceA)).toBe(true);

    expect(
      (await fetch(origin + '/api/audit?device=bad', { headers: { origin, cookie: cookieHeader(cookiesA) } }))
        .status,
    ).toBe(400);
    expect(
      (await fetch(origin + '/api/audit?device=' + randomUUID(), { headers: { cookie: cookieHeader(cookiesA) } }))
        .status,
    ).toBe(200);

    const multiCategories = await ownAudit(
      cookieHeader(cookiesA),
      '?category=operations,security&categoryMatch=any&limit=100',
    );
    expect(multiCategories.events.length).toBeGreaterThan(0);
    expect(
      multiCategories.events.every((event) => event.category === 'operations' || event.category === 'security'),
    ).toBe(true);
    const allCategories = await ownAudit(cookieHeader(cookiesA), '?category=operations,security&categoryMatch=all');
    expect(allCategories.events).toHaveLength(0);
    const multiDevices = await ownAudit(cookieHeader(cookiesA), '?device=' + deviceA + ',none&limit=100');
    expect(multiDevices.events.some((event) => event.deviceId === deviceA)).toBe(true);
    expect(multiDevices.events.some((event) => event.deviceId === null)).toBe(true);
    const failedResults = await ownAudit(cookieHeader(cookiesA), '?result=FAILED&limit=100');
    expect(failedResults.events.length).toBeGreaterThan(0);
    expect(failedResults.events.every((event) => event.result === 'FAILED')).toBe(true);
    const searched = await ownAudit(cookieHeader(cookiesA), '?q=operation.create&limit=100');
    expect(searched.events.length).toBeGreaterThan(0);
    expect(searched.events.every((event) => event.action === 'operation.create')).toBe(true);
    for (const query of [
      'category=operations,bad',
      'device=bad,none',
      'result=FAILED,OTHER',
      'categoryMatch=maybe',
    ]) {
      expect(
        (await fetch(origin + '/api/audit?' + query, { headers: { origin, cookie: cookieHeader(cookiesA) } }))
          .status,
      ).toBe(400);
    }

    // Забывание устройства сохраняет привязку старых событий и обезличивает подпись.
    const revokeB = await call('/api/auth/devices/revoke', {
      method: 'POST',
      body: { id: deviceB },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome, 'x-forwarded-for': '203.0.113.10' },
    });
    expect(revokeB.status).toBe(204);
    const forgotten = await ownAudit(cookieHeader(cookiesA), '?device=forgotten');
    expect(forgotten.events.length).toBeGreaterThan(0);
    expect(forgotten.events.every((event) => event.device?.forgotten === true && event.device.name === null)).toBe(
      true,
    );
    expect(forgotten.events.every((event) => event.ip === null && event.userAgent === null)).toBe(true);
    expect(forgotten.events.every((event) => !('deviceName' in (event.metadata ?? {})))).toBe(true);
    expect(JSON.stringify(forgotten.events)).not.toContain('Забытый телефон');
    expect(forgotten.events.some((event) => event.entityId === opB.id)).toBe(true);
    expect(forgotten.events.every((event) => event.deviceId === deviceB)).toBe(true);
    const afterForget = await ownAudit(cookieHeader(cookiesA), '?device=' + deviceB);
    expect(afterForget.events.every((event) => event.device?.forgotten === true)).toBe(true);
    expect(afterForget.events.some((event) => event.entityId === opB.id)).toBe(true);
    expect(afterForget.devices.find((item) => item.id === deviceB)).toMatchObject({
      platform: 'iPhone',
      browser: 'Safari',
      name: null,
      forgotten: true,
    });
    const revokeEvent = (await ownAudit(cookieHeader(cookiesA), '?category=security')).events.find(
      (event) => event.action === 'security.device.revoke',
    )!;
    expect(revokeEvent).toMatchObject({ deviceId: deviceA, entityId: deviceB });
    expect(revokeEvent.ip).toBeTruthy();
    expect(revokeEvent.userAgent).toBeTruthy();

    // Админский журнал показывает устройства из видимых событий пользователя, включая устройство администратора.
    expect(
      (
        await adminCall(admin, '/users/' + userId + '/block', {
          reason: 'Проверка журнала устройств',
          password: adminPassword,
        })
      ).status,
    ).toBe(204);
    const adminJournal = await adminAudit(admin, userId, '?limit=100');
    const blockEvent = adminJournal.events.find((event) => event.action === 'admin.user.block')!;
    expect(blockEvent).toMatchObject({
      actorId: adminId,
      targetUserId: userId,
      deviceId: adminDeviceId,
      device: { id: adminDeviceId, forgotten: false },
    });
    expect(blockEvent.ip).toBeTruthy();
    expect(blockEvent.userAgent).toBeTruthy();
    expect(adminJournal.devices.map((item) => item.id).sort()).toEqual([deviceA, deviceB, adminDeviceId].sort());
    expect(adminJournal.devices.find((item) => item.id === deviceB)).toMatchObject({
      forgotten: true,
      name: null,
      platform: 'iPhone',
      browser: 'Safari',
    });

    const adminJournalByAdminDevice = await adminAudit(admin, userId, '?device=' + adminDeviceId);
    expect(adminJournalByAdminDevice.events.length).toBe(1);
    expect(adminJournalByAdminDevice.events[0]).toMatchObject({
      action: 'admin.user.block',
      deviceId: adminDeviceId,
    });
    const adminJournalForgotten = await adminAudit(admin, userId, '?device=forgotten&category=operations');
    expect(adminJournalForgotten.events.length).toBeGreaterThan(0);
    expect(adminJournalForgotten.events.every((event) => event.device?.forgotten === true)).toBe(true);
    expect(adminJournalForgotten.events.some((event) => event.entityId === opB.id)).toBe(true);
    const adminJournalNone = await adminAudit(admin, userId, '?device=none');
    expect(adminJournalNone.events.every((event) => event.deviceId === null && event.device === null)).toBe(true);
    expect(adminJournalNone.events.some((event) => event.action === 'telegram.link')).toBe(true);

    // В личном журнале видны действия администратора, но список фильтра содержит только устройства пользователя.
    expect((await adminCall(admin, '/users/' + userId + '/unblock', { password: adminPassword })).status).toBe(204);
    const relogin = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      cookie: 'mintyflow_client=' + cookiesA.mintyflow_client,
      headers: { 'user-agent': windowsChrome, 'x-forwarded-for': '203.0.113.10' },
    });
    expect(relogin.status).toBe(200);
    const cookiesA2 = cookieMap(relogin, cookiesA);
    const personalAfterAdmin = await ownAudit(cookieHeader(cookiesA2), '?limit=100');
    const adminAction = personalAfterAdmin.events.find((event) => event.action === 'admin.user.block')!;
    expect(adminAction).toMatchObject({
      actorId: adminId,
      targetUserId: userId,
      deviceId: adminDeviceId,
      device: { id: adminDeviceId },
    });
    expect(personalAfterAdmin.devices.some((item) => item.id === deviceA)).toBe(true);
    expect(personalAfterAdmin.devices.some((item) => item.id === deviceB)).toBe(true);
    expect(personalAfterAdmin.devices.some((item) => item.id === adminDeviceId)).toBe(false);
    const adminActions = await ownAudit(cookieHeader(cookiesA2), '?actor=admins&limit=100');
    expect(adminActions.events.length).toBeGreaterThan(0);
    expect(adminActions.events.every((event) => event.actorId === adminId)).toBe(true);
    expect(adminActions.events.some((event) => event.action === 'admin.user.block')).toBe(true);
    expect(adminActions.events[0]?.actorLabel).toContain('Администратор · ');
  });

  test('revoking sessions keeps devices, PIN and trust and records audit events', async () => {
    const admin = adminCookie();
    const { email, response: registered } = await invitedUser(admin, windowsChrome, '203.0.113.70');
    const cookiesA = cookieMap(registered);
    const deviceA = (await devices(cookieHeader(cookiesA), windowsChrome)).current;

    const loginB = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': androidChrome, 'x-forwarded-for': '198.51.100.71' },
    });
    expect(loginB.status).toBe(200);
    let cookiesB = cookieMap(loginB);
    const deviceB = (await devices(cookieHeader(cookiesB), androidChrome)).current;
    expect(deviceB).not.toBe(deviceA);
    const trustB = await call('/api/auth/devices/trust', {
      method: 'POST',
      body: { password, name: 'Телефон для сеанса', pin: '654321', days: 30 },
      cookie: cookieHeader(cookiesB),
      headers: { 'user-agent': androidChrome, 'x-forwarded-for': '198.51.100.71' },
    });
    expect(trustB.status).toBe(200);
    cookiesB = cookieMap(trustB, cookiesB);
    const deviceCookieB = cookiesB.mintyflow_device!;

    const loginC = await call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      headers: { 'user-agent': iphoneSafari, 'x-forwarded-for': '198.51.100.72' },
    });
    expect(loginC.status).toBe(200);
    const cookiesC = cookieMap(loginC);
    const deviceC = (await devices(cookieHeader(cookiesC), iphoneSafari)).current;
    expect(deviceC).not.toBe(deviceA);
    expect(deviceC).not.toBe(deviceB);

    // Устройство B реально подключено, поэтому до отзыва оно «В сети».
    expect(
      (
        await call('/api/auth/devices/presence', {
          method: 'POST',
          body: { online: true },
          cookie: cookieHeader(cookiesB),
          headers: { 'user-agent': androidChrome },
        })
      ).status,
    ).toBe(204);
    const beforeSingle = await devices(cookieHeader(cookiesA), windowsChrome);
    expect(beforeSingle.devices.find((device) => device.id === deviceB)).toMatchObject({
      status: 'online',
      online: true,
      authorized: true,
    });

    const currentRevoke = await call('/api/auth/devices/sessions/revoke', {
      method: 'POST',
      body: { id: deviceA },
      cookie: cookieHeader(cookiesA),
    });
    expect(currentRevoke.status).toBe(400);
    expect(
      (
        await call('/api/auth/devices/sessions/revoke', {
          method: 'POST',
          body: {},
          cookie: cookieHeader(cookiesA),
        })
      ).status,
    ).toBe(400);

    const singleRevoke = await call('/api/auth/devices/sessions/revoke', {
      method: 'POST',
      body: { id: deviceB },
      cookie: cookieHeader(cookiesA),
    });
    expect(singleRevoke.status).toBe(204);
    expect((await session(cookieHeader(cookiesA))).user).toBeTruthy();
    expect((await session(cookieHeader(cookiesB))).user).toBeNull();
    const afterSingle = await devices(cookieHeader(cookiesA), windowsChrome);
    expect(afterSingle.devices.find((device) => device.id === deviceB)).toMatchObject({
      id: deviceB,
      name: 'Телефон для сеанса',
      hasPin: true,
      trusted: true,
      status: 'locked',
      online: false,
      authorized: false,
    });
    expect(afterSingle.devices.find((device) => device.id === deviceB)?.ip).toBeTruthy();
    expect(afterSingle.devices.find((device) => device.id === deviceB)?.trustedUntil).toBeTruthy();

    // Доверие и PIN сохранились: вход по PIN на этом устройстве снова открывает сеанс.
    const unlockB = await call('/api/auth/devices/unlock', {
      method: 'POST',
      body: { pin: '654321' },
      cookie: `mintyflow_device=${deviceCookieB}`,
      headers: { 'user-agent': androidChrome },
    });
    expect(unlockB.status).toBe(200);
    cookiesB = cookieMap(unlockB);
    expect((await session(cookieHeader(cookiesB))).user).toBeTruthy();

    const singleAudit = await ownAudit(cookieHeader(cookiesA), '?category=security&limit=100');
    const singleEvent = singleAudit.events.find(
      (event) => event.action === 'security.session.revoke' && event.entityId === deviceB,
    );
    expect(singleEvent).toMatchObject({
      actorId: (await session(cookieHeader(cookiesA))).user!.id,
      targetUserId: (await session(cookieHeader(cookiesA))).user!.id,
      deviceId: deviceA,
    });

    const bulkRevoke = await call('/api/auth/devices/sessions/revoke', {
      method: 'POST',
      body: { others: true },
      cookie: cookieHeader(cookiesA),
      headers: { 'user-agent': windowsChrome },
    });
    expect(bulkRevoke.status).toBe(204);
    expect((await session(cookieHeader(cookiesA))).user).toBeTruthy();
    expect((await session(cookieHeader(cookiesB))).user).toBeNull();
    expect((await session(cookieHeader(cookiesC))).user).toBeNull();
    const afterBulk = await devices(cookieHeader(cookiesA), windowsChrome);
    expect(afterBulk.devices.map((device) => device.id).sort()).toEqual([deviceA, deviceB, deviceC].sort());
    expect(afterBulk.devices.find((device) => device.id === deviceB)).toMatchObject({
      name: 'Телефон для сеанса',
      hasPin: true,
      trusted: true,
      status: 'locked',
    });
    expect(afterBulk.devices.find((device) => device.id === deviceC)).toMatchObject({
      status: 'offline',
      online: false,
      authorized: false,
    });

    const bulkAudit = await ownAudit(cookieHeader(cookiesA), '?category=security&limit=100');
    const bulkEvent = bulkAudit.events.find(
      (event) =>
        event.action === 'security.session.revoke' &&
        event.metadata &&
        typeof event.metadata === 'object' &&
        'count' in event.metadata &&
        event.metadata.count === 2,
    );
    expect(bulkEvent).toMatchObject({ deviceId: deviceA, entityId: null });
  });
}
