import { BASE_URL } from './config.mjs';
import {
  button,
  deviceButton,
  expect,
  fill,
  openOfflineTab,
  openSettingsSection,
  setDeviceInfo,
  setDevicePin,
  test,
} from './fixtures.mjs';

test('current device edits info and PIN separately, other devices can only be forgotten', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await expect(deviceButton(page, 'Изменить устройство')).toBeVisible();
  await expect(deviceButton(page, 'Установить PIN')).toBeVisible();
  await expect(deviceButton(page, 'Изменить PIN')).toHaveCount(0);
  await expect(deviceButton(page, 'Забыть устройство')).toBeVisible();

  // Название устройства меняется отдельной формой и не требует PIN.
  await setDeviceInfo(page, user, { name: 'Личный ноутбук' });
  await expect(deviceButton(page, 'Установить PIN')).toBeVisible();
  expect(await page.locator('input[name="pin"]').count()).toBe(0);

  await setDevicePin(page, user, '012345');
  await expect(page.getByRole('status').filter({ hasText: 'PIN сохранён.' })).toBeVisible();

  await openSettingsSection(page, 'Устройства и действия');
  await expect(deviceButton(page, 'Установить PIN')).toHaveCount(0);
  await expect(deviceButton(page, 'Изменить PIN')).toBeVisible();
  await expect(deviceButton(page, 'Изменить устройство')).toBeVisible();
  await expect(deviceButton(page, 'Забыть устройство')).toBeVisible();
  await deviceButton(page, 'Изменить устройство').click();
  await expect(page.getByRole('heading', { name: 'Изменить устройство', exact: true })).toBeVisible();
  await expect(page.locator('input[name="name"]')).toHaveValue('Личный ноутбук');
  await expect(page.locator('input[name="idleMinutes"]')).toHaveValue('240');
  await expect(page.locator('input[name="days"]')).toBeDisabled();
  await expect(page.locator('input[name="pin"]')).toHaveCount(0);
  await fill(page, 'name', 'Личный ноутбук 2');
  await page.locator('input[name="changeTrust"]').check();
  await fill(page, 'days', '6');
  await fill(page, 'idleMinutes', '9');
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
  await expect(deviceButton(page, 'Изменить PIN')).toBeVisible();

  // Смена PIN не трогает название и сроки, а изменение данных не сбрасывает PIN.
  await deviceButton(page, 'Изменить PIN').click();
  await expect(page.getByRole('heading', { name: 'Изменить PIN', exact: true })).toBeVisible();
  await expect(page.locator('input[name="name"]')).toHaveCount(0);
  await expect(page.locator('input[name="days"]')).toHaveCount(0);
  await expect(page.locator('input[name="idleMinutes"]')).toHaveCount(0);
  await fill(page, 'pin', '654321');
  await fill(page, 'repeat', '654321');
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить PIN').click();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'PIN сохранён.' })).toBeVisible();

  await openSettingsSection(page, 'Мой аккаунт');
  // Старый PIN больше не открывает устройство, новый работает.
  await button(page, 'Заблокировать').click();
  await expect(page.getByRole('heading', { name: 'MintyFlow заблокирован' })).toBeVisible();
  await fill(page, 'pin', '012345');
  await button(page, 'Разблокировать').click();
  await expect(page.getByRole('alert')).toContainText('Неверный PIN');
  await fill(page, 'pin', '654321');
  await button(page, 'Разблокировать').click();
  await expect(page).toHaveURL('/settings/account');
  await expect(page.getByRole('heading', { name: /^(Аккаунт|Мой аккаунт)$/ }).first()).toBeVisible();

  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  try {
    await other.goto(BASE_URL + '/');
    await other.locator('input[name=email]').fill(user.email);
    await other.locator('input[name=password]').fill(user.password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(other.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await openSettingsSection(other, 'Устройства и действия');
    const first = other.locator('.device').filter({ hasText: 'Личный ноутбук 2' });
    await expect(first).toBeVisible();
    await expect(first.getByRole('button', { name: /^Установить PIN/ })).toHaveCount(0);
    await expect(first.getByRole('button', { name: /^Изменить PIN/ })).toHaveCount(0);
    await expect(first.getByRole('button', { name: /^Забыть устройство:/ })).toBeVisible();
    const current = other.locator('.device').filter({ hasText: 'Это устройство' });
    await expect(current.getByRole('button', { name: /^Установить PIN/ })).toBeVisible();

    await first.getByRole('button', { name: /^Забыть устройство:/ }).click();
    let dialog = other.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Забыть устройство?' })).toBeVisible();
    await expect(dialog).toContainText('IP и название');
    await expect(dialog).toContainText('офлайн-кэш');
    await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(other.getByRole('dialog')).toHaveCount(0);
    await expect(first).toBeVisible();

    await first.getByRole('button', { name: /^Забыть устройство:/ }).click();
    dialog = other.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Забыть устройство', exact: true }).click();
    await expect(first).toHaveCount(0);
    await expect(other.locator('.device')).toHaveCount(1);
  } finally {
    await otherContext.close();
  }

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
});

test('device form is keyboard reachable and returns focus to the list heading on cancel', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  const pinButton = deviceButton(page, 'Установить PIN');
  await pinButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Установить PIN', exact: true })).toBeFocused();
  await expect(page.locator('.device-form input[name=pin]')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('.device-form input[name=pin]')).toBeFocused();
  await page.locator('.device-form').getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Устройства', exact: true })).toBeVisible();
});

test('offline disable asks confirmation, focuses cancel and keeps offline data when cancelled', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  await setDevicePin(page, user, '012345');
  await openOfflineTab(page);
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', '012345');
  await fill(page, 'repeat', '012345');
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();

  const disable = button(page, 'Отключить и удалить офлайн-данные');
  await disable.click();
  const confirm = page.locator('.offline-confirm');
  await expect(confirm).toContainText('Локальный кэш и офлайн-доступ будут удалены');
  await expect(button(page, 'Отмена')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(disable).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();
});

test('forgetting the current device ends the session and wipes the local offline cache', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await setDeviceInfo(page, user, { name: 'Забываемое устройство' });
  await setDevicePin(page, user, pin);

  await openOfflineTab(page);
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();

  const offlineRecords = () =>
    page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('mintyflow-offline');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const read = (store, key) =>
        new Promise((resolve) => {
          const request = db.transaction(store, 'readonly').objectStore(store).get(key);
          request.onsuccess = () => resolve(request.result ?? null);
          request.onerror = () => resolve(null);
        });
      const result = {
        meta: !!(await read('meta', 'state')),
        deviceKey: !!(await read('keys', 'device')),
        snapshot: !!(await read('snapshots', 'current')),
        outbox: !!(await read('outbox', 'current')),
      };
      db.close();
      return result;
    });
  await expect.poll(offlineRecords).toEqual({ meta: true, deviceKey: true, snapshot: true, outbox: false });

  await page.getByRole('tab', { name: 'Устройства', exact: true }).click();
  await deviceButton(page, 'Забыть устройство').click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Забыть устройство?' })).toBeVisible();
  await expect(dialog).toContainText('Текущий сеанс завершится сразу');
  await expect(dialog).toContainText('несинхронизированная очередь');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await deviceButton(page, 'Забыть устройство').click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Забыть устройство', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();

  const cookies = await context.cookies();
  expect(cookies.find((cookie) => cookie.name === 'mintyflow_session')).toBeUndefined();
  expect(cookies.find((cookie) => cookie.name === 'mintyflow_device')).toBeUndefined();
  expect(await page.evaluate(() => fetch('/api/auth/session').then((response) => response.json()))).toMatchObject({
    user: null,
  });
  await expect.poll(offlineRecords).toEqual({ meta: false, deviceKey: false, snapshot: false, outbox: false });
});

test('editing device info keeps trust deadline unless the term is changed explicitly', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  await setDevicePin(page, user, '012345');
  const currentDevice = () =>
    page.evaluate(async () => {
      const response = await fetch('/api/auth/devices');
      const body = await response.json();
      return body.devices.find((device) => device.isCurrent);
    });
  const before = await currentDevice();
  expect(before.trustedUntil).toBeTruthy();

  await openSettingsSection(page, 'Устройства и действия');
  await deviceButton(page, 'Изменить устройство').click();
  await fill(page, 'name', 'Новое имя без смены срока');
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Изменения сохранены.' })).toBeVisible();
  const afterRename = await currentDevice();
  expect(afterRename.name).toBe('Новое имя без смены срока');
  expect(afterRename.trustedUntil).toBe(before.trustedUntil);

  await deviceButton(page, 'Изменить устройство').click();
  await page.locator('input[name="changeTrust"]').check();
  await fill(page, 'days', '6');
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Изменения сохранены.' })).toBeVisible();
  const afterTerm = await currentDevice();
  expect(afterTerm.trustedUntil).not.toBe(before.trustedUntil);
  expect(Math.round((Date.parse(afterTerm.trustedUntil) - Date.now()) / 86400000)).toBe(6);
});

test('device roles show active connection separately from active session and color status badges', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  const current = page.locator('.device').filter({ hasText: 'Это устройство' });
  await expect(current.locator('.device-status')).toHaveText('В сети');
  await expect(current.locator('.device-status')).toHaveClass(/device-status--online/);
  await expect(page.locator('.devices-panel')).toContainText('В сети — приложение открыто и есть связь');

  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  try {
    await other.goto(BASE_URL + '/');
    await other.locator('input[name=email]').fill(user.email);
    await other.locator('input[name=password]').fill(user.password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(other.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();

    // Сеанс на другом устройстве остаётся активным, но соединение пропадает.
    await other.evaluate(() =>
      fetch('/api/auth/devices/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ online: false }),
      }),
    );
    await other.close();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Устройства и действия', exact: true })).toBeVisible();
    const authorized = page.locator('.device').filter({ hasNotText: 'Это устройство' });
    await expect(authorized).toHaveCount(1);
    await expect(authorized.locator('.device-status')).toHaveText('Авторизован');
    await expect(authorized.locator('.device-status')).toHaveClass(/device-status--authorized/);
    await expect(authorized.getByRole('button', { name: /^Завершить сеанс/ })).toBeVisible();
  } finally {
    await otherContext.close();
  }
});

test('device card opens journal filtered by that device', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  const current = await page.evaluate(async () => {
    const response = await fetch('/api/auth/devices');
    const body = await response.json();
    return body.devices.find((device) => device.isCurrent);
  });
  expect(current).toBeTruthy();
  await deviceButton(page, 'Журнал действий').first().click();
  await expect(page.locator('.admin-journal')).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('tab')).toBe('journal');
  await expect.poll(() => new URL(page.url()).searchParams.get('device')).toBe(current.id);
  await expect(page.locator('.admin-journal .journal-chip')).toContainText('Устройство');
  await expect(page.locator('.admin-journal [data-testid="journal-row"]').first()).toBeVisible();
});

test('session revocation ends other sessions but keeps device card, PIN and trust', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  await setDevicePin(page, user, '012345');

  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  try {
    await other.goto(BASE_URL + '/');
    await other.locator('input[name=email]').fill(user.email);
    await other.locator('input[name=password]').fill(user.password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(other.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();

    await openSettingsSection(page, 'Устройства и действия');
    await expect(page.locator('.device')).toHaveCount(2);
    await expect(deviceButton(page, 'Завершить сеанс')).toHaveCount(1);
    await deviceButton(page, 'Завершить сеанс').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Завершить сеанс?' })).toBeVisible();
    await expect(dialog).toContainText('сохранятся');
    await dialog.getByRole('button', { name: 'Завершить сеанс', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Сеанс завершён.' })).toBeVisible();
    await expect(page.locator('.device')).toHaveCount(2);
    await expect(deviceButton(page, 'Завершить сеанс')).toHaveCount(0);

    await other.reload();
    await expect(other.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    const current = await page.evaluate(async () => {
      const response = await fetch('/api/auth/devices');
      const body = await response.json();
      return body.devices.find((device) => device.isCurrent);
    });
    expect(current.hasPin).toBe(true);
    expect(current.trusted).toBe(true);
    expect(current.name).toBeTruthy();
  } finally {
    await otherContext.close();
  }
});
