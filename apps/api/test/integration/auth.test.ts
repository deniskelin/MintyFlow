import { telegramBridgeTests } from './telegram-bridge.js';
import { loanAmendmentTests } from './loan-amendments';
import { randomUUID } from 'node:crypto';
import { beforeAll, expect, test } from 'vitest';
import { TOTP } from 'otpauth';
import { withTestDatabase } from './database';
import {
  DEFAULT_DEVICE_IDLE_MINUTES,
  DEFAULT_TRUST_DAYS,
  MAX_DEVICE_IDLE_MINUTES,
  MAX_TRUST_DAYS,
  deviceListSchema,
  offlineSnapshotSchema,
  preferencesResponseSchema,
  grantSchema,
  recoveryCodesResponseSchema,
  registerResponseSchema,
  renewResponseSchema,
  securityResponseSchema,
  sessionSchema,
  timezoneResponseSchema,
  totpStartResponseSchema,
  trustedSessionSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { exchangeTests } from './exchange';
import { iconColorTests } from './icon-colors';
import { portfolioTests } from './portfolios';
import { projectionTests } from './projection';
import { contractTests } from './contracts';
import { syncTests } from './sync';
import { portfolioWriteTests } from './portfolio-write';
import { portfolioWriteModuleTests } from './portfolio-write-module';
import { sharingTests } from './sharing';
import { accountTests } from './accounts';
import { archiveTests } from './archive';
import { dataArchiveTests } from './data-archive';
import { operationTests } from './operations';
import { loanLoadTests } from './loan-load';
import { prepaymentTests } from './loan-prepayment';
import { loanPlanTests } from './loan-plan';
import { transferTests } from './transfers';
import { partialTests } from './partial';
import { forecastTests } from './forecast';
import { purchaseTests } from './purchase';
import { gapRepairTests } from './gap-repair';
import { toolsTests } from './tools';
import { creditTests } from './credit';
import { seriesTests } from './series';
import { subscriptionTests } from './subscriptions';
import { historyTests } from './history';
import { planTests } from './plan';
import { snapshotTests } from './snapshots';
import { scenarioTests } from './scenarios';
import { envelopeTests } from './envelopes';
import { goalTests } from './goals';
import { familyContributionTests } from './family-contributions';
import { telegramTests } from './telegram';
import { telegramActionTests } from './telegram-actions';
import { notificationSettingsTests } from './notification-settings';
import { portfolioNotificationTests } from './portfolio-notifications';
import { dangerTests } from './danger';
import { paymentOwnerTests } from './payment-owner';
import { adminTests } from './admin';
import { demoTests } from './demo';
import { deviceTests } from './devices';
import { json, jsonObject, origin, post as postJson } from './http';

const password = 'MintyFlow test fixture 2026';

function post(path: string, data: object, cookie = '', requestOrigin = origin) {
  return postJson('/api/auth/' + path, data, cookie, requestOrigin);
}

async function session(cookie = '') {
  const result = await fetch(origin + '/api/auth/session', { headers: { cookie } });
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  return await json(result, sessionSchema);
}

function sessionCookie(response: Response) {
  const cookie = response.headers.get('set-cookie')!;
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Strict');
  return cookie.split(';')[0]!;
}

let responses: Response[];
let admin: { email: string; isAdmin: boolean };
beforeAll(async () => {
  expect(await session()).toMatchObject({ user: null, registrationOpen: true });
  responses = await Promise.all(
    ['one@example.test', 'two@example.test'].map((email) => post('register', { email, password })),
  );
  admin = (await json(responses.find((r) => r.ok)!.clone(), registerResponseSchema)).user;
});

test('only one concurrent registration becomes administrator and closes public signup', async () => {
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  const winner = responses.find((r) => r.ok)!;
  expect(await json(winner, registerResponseSchema)).toMatchObject({
    user: { isAdmin: true },
    registrationOpen: false,
  });
  expect((await post('register', { email: 'third@example.test', password })).status).toBe(409);
});

test('preferences are scoped to the current account and protected against stale imports', async () => {
  const cookie = sessionCookie(responses.find((r) => r.ok)!);
  const get = () => fetch(origin + '/api/auth/preferences', { headers: { cookie } });
  const initial = await json(await get(), preferencesResponseSchema);
  expect(initial).toMatchObject({ revision: 0, preferences: null });
  const update = { ...initial, preferences: { favorites: ['cards'], hidden: ['debt'] } };
  expect((await post('preferences', update)).status).toBe(401);
  expect((await post('preferences', { ...update, userId: crypto.randomUUID() }, cookie)).status).toBe(403);
  expect((await post('preferences', { ...update, preferences: { pin: '1234' } }, cookie)).status).toBe(400);
  expect((await post('preferences', update, cookie)).status).toBe(200);
  expect((await post('preferences', { ...update, preferences: {} }, cookie)).status).toBe(409);
  expect(await json(await get(), preferencesResponseSchema)).toEqual({ ...update, revision: 1 });
  const readPalette = async () =>
    json(
      await fetch(origin + '/api/auth/preferences', { headers: { cookie, 'X-Minty-Palette': '1' } }),
      preferencesResponseSchema,
    );
  expect(
    (await post('preferences', { ...update, revision: 1, preferences: { paletteId: 'unknown' } }, cookie)).status,
  ).toBe(400);
  expect(
    (await post('preferences', { ...update, revision: 1, preferences: { paletteId: 'iris' } }, cookie)).status,
  ).toBe(200);
  expect((await json(await get(), preferencesResponseSchema)).preferences).toEqual({});
  expect((await post('preferences', { ...update, revision: 2 }, cookie)).status).toBe(200);
  expect((await readPalette()).preferences).toEqual({ ...update.preferences, paletteId: 'iris' });
});

portfolioTests(() => sessionCookie(responses.find((r) => r.ok)!));
projectionTests(() => sessionCookie(responses.find((r) => r.ok)!));
contractTests(() => sessionCookie(responses.find((r) => r.ok)!));
syncTests(() => sessionCookie(responses.find((r) => r.ok)!));
portfolioWriteTests(() => sessionCookie(responses.find((r) => r.ok)!));
portfolioWriteModuleTests(() => sessionCookie(responses.find((r) => r.ok)!));
sharingTests(() => sessionCookie(responses.find((r) => r.ok)!));
accountTests(() => sessionCookie(responses.find((r) => r.ok)!));
archiveTests(() => sessionCookie(responses.find((r) => r.ok)!));
dataArchiveTests(() => sessionCookie(responses.find((r) => r.ok)!));
operationTests(() => sessionCookie(responses.find((r) => r.ok)!));
loanLoadTests(() => sessionCookie(responses.find((r) => r.ok)!));
prepaymentTests(() => sessionCookie(responses.find((r) => r.ok)!));
loanAmendmentTests(() => sessionCookie(responses.find((r) => r.ok)!));
loanPlanTests(() => sessionCookie(responses.find((r) => r.ok)!));
transferTests(() => sessionCookie(responses.find((r) => r.ok)!));
partialTests(() => sessionCookie(responses.find((r) => r.ok)!));
forecastTests(() => sessionCookie(responses.find((r) => r.ok)!));
purchaseTests(() => sessionCookie(responses.find((r) => r.ok)!));
gapRepairTests(() => sessionCookie(responses.find((r) => r.ok)!));
toolsTests(() => sessionCookie(responses.find((r) => r.ok)!));
historyTests(() => sessionCookie(responses.find((r) => r.ok)!));
seriesTests(() => sessionCookie(responses.find((r) => r.ok)!));
subscriptionTests(() => sessionCookie(responses.find((r) => r.ok)!));
creditTests(() => sessionCookie(responses.find((r) => r.ok)!));
exchangeTests(() => sessionCookie(responses.find((r) => r.ok)!));
planTests(() => sessionCookie(responses.find((r) => r.ok)!));
snapshotTests(() => sessionCookie(responses.find((r) => r.ok)!));
scenarioTests(() => sessionCookie(responses.find((r) => r.ok)!));
envelopeTests(() => sessionCookie(responses.find((r) => r.ok)!));
goalTests(() => sessionCookie(responses.find((r) => r.ok)!));
familyContributionTests(() => sessionCookie(responses.find((r) => r.ok)!));
telegramBridgeTests();
telegramTests(() => sessionCookie(responses.find((r) => r.ok)!));
telegramActionTests(() => sessionCookie(responses.find((r) => r.ok)!));
notificationSettingsTests(() => sessionCookie(responses.find((r) => r.ok)!));
portfolioNotificationTests(() => sessionCookie(responses.find((r) => r.ok)!));
paymentOwnerTests(() => sessionCookie(responses.find((r) => r.ok)!));
dangerTests(() => sessionCookie(responses.find((r) => r.ok)!));
adminTests(() => sessionCookie(responses.find((r) => r.ok)!));
demoTests(() => sessionCookie(responses.find((r) => r.ok)!), password);
deviceTests(() => sessionCookie(responses.find((r) => r.ok)!));
iconColorTests(() => sessionCookie(responses.find((r) => r.ok)!));

test('login rejects an incorrect password without issuing a session', async () => {
  const result = await post('login', { email: admin.email, password: password + '!' });
  expect(result.status).toBe(401);
  expect(result.headers.has('set-cookie')).toBe(false);
});

test('login creates a separate session and logout revokes only its token', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  expect(admin).not.toHaveProperty('passwordHash');
  const result = await post('login', { email: ' ' + admin.email.toUpperCase() + ' ', password });
  expect(result.status).toBe(200);
  expect((await json(result, grantSchema)).user).toEqual(admin);
  const second = sessionCookie(result);
  expect(second).not.toBe(first);
  expect((await session(second)).user).toEqual(admin);
  expect((await post('logout', {}, second, 'https://other.example')).status).toBe(403);
  expect((await session(second)).user).toEqual(admin);
  const logout = await post('logout', {}, second);
  expect(logout.status).toBe(204);
  expect(logout.headers.get('set-cookie')).toMatch(/Expires=Thu, 01 Jan 1970/);
  expect(await session(second)).toMatchObject({ user: null, registrationOpen: false });
  expect((await session(first)).user).toEqual(admin);
});

test('user timezone is stored on the user and returned by every session', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  const change = (timezone: unknown, cookie = first, requestOrigin = origin) =>
    fetch(origin + '/api/auth/timezone', {
      method: 'POST',
      headers: { origin: requestOrigin, 'content-type': 'application/json', cookie },
      body: JSON.stringify({ timezone }),
    });
  expect((await session(first)).user?.timezone).toBe('Europe/Moscow');
  const saved = await change('Asia/Vladivostok');
  expect(saved.status).toBe(200);
  expect((await json(saved, timezoneResponseSchema)).user).toMatchObject({ timezone: 'Asia/Vladivostok' });
  expect((await session(first)).user?.timezone).toBe('Asia/Vladivostok');
  expect((await change('Mars/Olympus')).status).toBe(400);
  expect((await session(first)).user?.timezone).toBe('Asia/Vladivostok');
  expect((await change('UTC', '', origin)).status).toBe(401);
  expect((await change('UTC', first, 'https://other.example')).status).toBe(403);
  expect((await change('Europe/Moscow')).status).toBe(200);
  expect((await session(first)).user?.timezone).toBe('Europe/Moscow');
});

test('invalid input and foreign origins are rejected', async () => {
  expect((await post('register', { email: admin.email, password: 'short' })).status).toBe(400);
  expect((await post('login', { email: 'unknown@example.test', password })).status).toBe(401);
  for (const action of ['register', 'login']) {
    expect((await post(action, { email: admin.email, password }, '', 'https://other.example')).status).toBe(403);
  }
});

test('email change routes require a session, validate input and confirm the current password', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  expect((await post('email/request', { email: 'new@example.test' })).status).toBe(401);
  expect((await post('email/request', { email: 'bad', password }, first)).status).toBe(400);
  expect(
    (await post('email/request', { email: 'new@example.test', password: 'wrong password' }, first)).status,
  ).toBe(401);
  expect((await post('email/confirm', { code: '123' }, first)).status).toBe(400);
  expect((await post('email/confirm', { code: '12345678' }, first)).status).toBe(400);
});

test('attempts for the same normalized email are limited before password verification', async () => {
  const credentials = { email: 'limit@example.test', password };
  for (let i = 0; i < 10; i++) {
    expect((await post('login', credentials)).status).toBe(401);
  }
  const result = await post('login', { ...credentials, email: 'LIMIT@example.test' });
  expect(result.status).toBe(429);
  expect(result.headers.has('set-cookie')).toBe(false);
});

test('a session alone cannot enroll a factor or generate rescue codes', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  for (const action of ['passkeys/enroll', 'totp/start', 'recovery-codes']) {
    expect((await post(action, { password })).status).toBe(401);
    expect((await post(action, {}, first)).status).toBe(401);
  }
});

test('TOTP and backup codes are single-use, including concurrent submissions', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  const account = { email: admin.email, password };
  const other = sessionCookie(await post('login', account));
  const start = await post('totp/start', { password }, first);
  expect(start.status).toBe(201);
  const otp = new TOTP({ secret: (await json(start, totpStartResponseSchema)).secret });
  const enabled = await post('totp/enable', { code: otp.generate() }, first);
  expect(enabled.status).toBe(201);
  const { codes } = await json(enabled, recoveryCodesResponseSchema);
  expect(new Set(codes).size).toBe(10);
  expect((await session(other)).user).toBeNull();
  const missing = await post('login', account);
  expect(missing.status).toBe(401);
  expect(await jsonObject(missing)).toMatchObject({ code: 'factor_required' });
  expect(missing.headers.has('set-cookie')).toBe(false);
  const next = otp.generate({ timestamp: Date.now() + 30000 });
  for (const code of [next, codes[0]]) {
    const pair = await Promise.all([1, 2].map(() => post('login', { ...account, code })));
    expect(pair.map((r) => r.status).sort()).toEqual([200, 401]);
  }
  const status = await fetch(origin + '/api/auth/security', { headers: { cookie: first } });
  expect(await json(status, securityResponseSchema)).toEqual({ keys: [], backups: 9, totp: true });
  const rotated = await post('recovery-codes', { password, code: codes[1] }, first);
  expect(rotated.status).toBe(201);
  expect((await post('totp/disable', { password, code: codes[2] }, first)).status).toBe(401);
  const fresh = (await json(rotated, recoveryCodesResponseSchema)).codes;
  expect((await post('totp/disable', { password, code: fresh[0] }, first)).status).toBe(204);
});

test('passkey metadata is returned in security settings and its label can be renamed', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  const passkeyId = 'passkey-' + randomUUID();
  const aaguid = 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd';
  await withTestDatabase(async (pool) => {
    const owner = await pool.query<{ id: string }>('SELECT id FROM "User" WHERE email = $1', [admin.email]);
    await pool.query(
      `INSERT INTO "Passkey"
        ("id", "userId", "rpId", "publicKey", "counter", "aaguid", "backedUp", "deviceType", "transports", "platform", "browser", "lastUsedAt")
       VALUES ($1, $2, $3, $4, 0, $5, true, 'multiDevice', $6, $7, $8, $9)`,
      [
        passkeyId,
        owner.rows[0]!.id,
        'web',
        'public-key',
        aaguid,
        ['internal', 'hybrid'],
        'iPad',
        'Safari',
        '2026-12-30T10:00:00.000Z',
      ],
    );
  });
  const security = () =>
    fetch(origin + '/api/auth/security', { headers: { cookie: first } }).then((response) =>
      json(response, securityResponseSchema),
    );
  try {
    const listed = (await security()).keys;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: passkeyId,
      rpId: 'web',
      label: null,
      aaguid,
      backedUp: true,
      deviceType: 'multiDevice',
      transports: ['internal', 'hybrid'],
      platform: 'iPad',
      browser: 'Safari',
      lastUsedAt: '2026-12-30T10:00:00.000Z',
    });
    expect(Date.parse(listed[0]!.createdAt)).toBeGreaterThan(0);
    expect((await post('passkeys/rename', { id: passkeyId, label: '  Ключ   iPad  ' }, first)).status).toBe(204);
    expect((await security()).keys[0]!.label).toBe('Ключ iPad');
    expect((await post('passkeys/rename', { id: passkeyId, label: '' }, first)).status).toBe(204);
    expect((await security()).keys[0]!.label).toBeNull();
    expect((await post('passkeys/rename', { id: passkeyId, label: 'x'.repeat(61) }, first)).status).toBe(400);
    expect((await post('passkeys/rename', { id: passkeyId, label: 'Чужой' }, '')).status).toBe(401);
  } finally {
    await withTestDatabase((pool) => pool.query('DELETE FROM "Passkey" WHERE id = $1', [passkeyId]));
  }
});

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}

test('an untrusted session lives seven days and is not renewed through the trusted route', async () => {
  const cookie = sessionCookie(responses.find((r) => r.ok)!);
  const current = await session(cookie);
  expect(current.user).toEqual(admin);
  const expiresAt = 'expiresAt' in current ? current.expiresAt : undefined;
  expect(Math.round((Date.parse(expiresAt!) - Date.now()) / 86400000)).toBe(7);
  const renewed = await post('session/renew', {}, cookie);
  expect(renewed.status).toBe(200);
  const { expiresAt: next } = await json(renewed, renewResponseSchema);
  expect(Math.round((Date.parse(next) - Date.now()) / 86400000)).toBe(7);
  expect(sessionCookie(renewed)).toBe(cookie);
  expect((await session(cookie)).user).toEqual(admin);
  expect((await post('devices/renew', {}, cookie)).status).toBe(401);
});

test('revoking a different device prevents access, renewal and PIN unlock', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  const second = sessionCookie(await post('login', { email: admin.email, password }));
  const settings = { password, name: 'Laptop', pin: '012345', days: 7, idleMinutes: 5 };
  const trusted = await post('devices/trust', settings, second);
  expect(trusted.status).toBe(200);
  expect((await json(trusted, trustedSessionSchema)).idleMinutes).toBe(5);
  const device = cookies(trusted);
  const renewed = await post('devices/renew', {}, device);
  expect(renewed.status).toBe(200);
  expect(sessionCookie(renewed)).toBe(sessionCookie(trusted));
  expect((await post('session/renew', {}, device)).status).toBe(401);
  const result = await fetch(origin + '/api/auth/devices', { headers: { cookie: first } });
  const { devices } = await json(result, deviceListSchema);
  const laptop = devices.find((d) => d.deviceName === settings.name)!;
  expect(laptop).not.toHaveProperty('pinHash');
  expect(laptop).not.toHaveProperty('deviceHash');
  expect((await post('devices/revoke', { id: laptop.id }, first)).status).toBe(204);
  expect((await session(device)).user).toBeNull();
  expect((await post('devices/renew', {}, device)).status).toBe(401);
  expect((await post('devices/unlock', { pin: settings.pin }, device)).status).toBe(401);
  expect((await session(first)).user).toEqual(admin);
});

test('a PIN unlocks only its device and the fifth error revokes trust atomically', async () => {
  const first = sessionCookie(responses.find((r) => r.ok)!);
  const pin = '012345';
  const settings = { password, pin, name: 'Test phone' };
  expect((await fetch(origin + '/api/portfolios/offline', { headers: { cookie: first } })).status).toBe(401);
  expect((await post('devices/trust', { ...settings, pin: '12345' }, first)).status).toBe(400);
  expect((await post('devices/trust', { ...settings, days: MAX_TRUST_DAYS + 1 }, first)).status).toBe(400);
  expect(
    (await post('devices/trust', { ...settings, idleMinutes: MAX_DEVICE_IDLE_MINUTES + 1 }, first)).status,
  ).toBe(400);
  const result = await post('devices/trust', settings, first);
  expect(result.status).toBe(200);
  const state = await json(result, trustedSessionSchema);
  expect(state.idleMinutes).toBe(DEFAULT_DEVICE_IDLE_MINUTES);
  expect(Math.round((Date.parse(state.trustedUntil) - Date.now()) / 86400000)).toBe(DEFAULT_TRUST_DAYS);
  const cookie = cookies(result);
  const offline = await post('devices/offline', { password, pin }, cookie);
  expect(offline.status).toBe(200);
  expect(await offline.json()).toMatchObject({ idleMinutes: DEFAULT_DEVICE_IDLE_MINUTES });
  const snapshotResponse = await fetch(origin + '/api/portfolios/offline?today=2026-12-12', {
    headers: { cookie },
  });
  expect(snapshotResponse.status).toBe(200);
  expect(snapshotResponse.headers.get('cache-control')).toBe('no-store');
  const etag = snapshotResponse.headers.get('etag');
  expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
  const snapshot = await json(snapshotResponse, offlineSnapshotSchema);
  expect(snapshot).toMatchObject({ today: '2026-12-12' });
  expect(typeof snapshot.userId).toBe('string');
  expect(snapshot.version).toBe(etag!.slice(1, -1));
  const withOperations = snapshot.portfolios.find((item) => item.operations.length);
  expect(withOperations).toBeTruthy();
  expect(withOperations!.types[0]).toHaveProperty('rules');
  expect(withOperations!.operations[0]).toHaveProperty('amount');
  expect(typeof withOperations!.operations[0]!.position).toBe('string');
  const workspace = await json(
    await fetch(origin + '/api/portfolios?date=2026-12-12&today=2026-12-12', { headers: { cookie } }),
    workspaceDataSchema,
  );
  expect(snapshot.portfolios.map((item) => item.id)).toEqual(workspace.portfolios.map((item) => item.id));
  expect(snapshot.selection).toEqual(workspace.selection);
  expect(snapshot.allSelected).toBe(workspace.allSelected);
  for (const [index, offlinePortfolio] of snapshot.portfolios.entries()) {
    const onlinePortfolio = workspace.portfolios[index]!;
    expect(offlinePortfolio).toMatchObject({
      id: onlinePortfolio.id,
      name: onlinePortfolio.name,
      color: onlinePortfolio.color,
      icon: onlinePortfolio.icon,
      minimum: onlinePortfolio.minimum,
      archived: onlinePortfolio.archived,
      calendar: onlinePortfolio.calendar,
      series: onlinePortfolio.series,
      templates: onlinePortfolio.templates,
      categories: onlinePortfolio.categories,
      envelopes: onlinePortfolio.envelopes,
      role: onlinePortfolio.role,
      credits: onlinePortfolio.credits,
      ...(onlinePortfolio.members ? { members: onlinePortfolio.members } : {}),
      ...(onlinePortfolio.invites !== undefined ? { invites: onlinePortfolio.invites } : {}),
      ...(onlinePortfolio.hasGoals !== undefined ? { hasGoals: onlinePortfolio.hasGoals } : {}),
    });
    expect(offlinePortfolio).not.toHaveProperty('accounts');
    expect(offlinePortfolio).not.toHaveProperty('rows');
    expect(offlinePortfolio).not.toHaveProperty('totals');
    expect(offlinePortfolio).not.toHaveProperty('cancelledTransfers');
  }
  const unchanged = await fetch(origin + '/api/portfolios/offline?today=2026-12-12', {
    headers: { cookie, 'if-none-match': etag! },
  });
  expect(unchanged.status).toBe(304);
  expect((await fetch(origin + '/api/portfolios/offline', { headers: { cookie: first } })).status).toBe(401);
  expect((await session(first)).user).toBeNull();
  expect((await post('devices/lock', {}, cookie)).status).toBe(204);
  expect(await session(cookie)).toMatchObject({ user: null, locked: true });
  expect((await post('devices/renew', {}, cookie)).status).toBe(401);
  expect((await post('devices/unlock', { pin }, first)).status).toBe(401);
  const opened = await post('devices/unlock', { pin }, cookie);
  expect(opened.status).toBe(200);
  expect((await json(opened, trustedSessionSchema)).trustedUntil).toBe(state.trustedUntil);
  const active = cookies(opened);
  expect((await session(active)).user).toEqual(admin);
  expect((await post('devices/lock', {}, active)).status).toBe(204);
  const tries = await Promise.all(
    Array.from({ length: 5 }, () => post('devices/unlock', { pin: '333333' }, active)),
  );
  expect(tries.every((r) => r.status === 401)).toBe(true);
  expect((await post('devices/unlock', { pin }, active)).status).toBe(401);
  expect(await session(active)).not.toMatchObject({ locked: true });
});
