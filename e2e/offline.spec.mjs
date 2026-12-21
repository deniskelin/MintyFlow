import { goToSection, button, expect, fill, fillDate, openSettingsSection, test } from './fixtures.mjs';

async function enableOffline(page, user, pin) {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await expect(page.getByRole('heading', { name: 'Финансовый обзор', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Офлайн-тест');
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();

  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();
  await button(page, 'К портфелям').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
}

test('Telegram Web App SDK cannot open an existing trusted browser snapshot', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await enableOffline(page, user, '012345');
  await page.addInitScript(() => {
    globalThis.Telegram = { WebApp: { initData: 'query_id=test' } };
  });
  await page.reload();
  await openSettingsSection(page, 'Устройства и действия');
  await expect(page.getByText('В Telegram Web App офлайн-режим недоступен.')).toBeVisible();
  await expect(button(page, 'Включить офлайн-режим')).toHaveCount(0);
  await expect(button(page, 'Отключить и удалить офлайн-данные')).toHaveCount(0);
  await context.setOffline(true);
  await expect(page.getByRole('alert')).toContainText('Нет подключения к серверу');
  await expect(button(page, 'Открыть офлайн-данные')).toHaveCount(0);
});

test('trusted device stores an encrypted offline snapshot and opens it with PIN without a network', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const pin = '012345';
  await enableOffline(page, user, pin);
  const stored = await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    return databases.some((item) => item.name === 'mintyflow-offline');
  });
  expect(stored).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await expect(page.getByText('Данные хранятся на этом устройстве в зашифрованном виде')).toBeVisible();
  await fill(page, 'pin', '000000');
  await button(page, 'Открыть офлайн-данные').click();
  await expect(page.getByRole('alert')).toContainText('Неверный PIN');
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await expect(page.locator('.offline-banner')).toContainText('Офлайн-режим');
  await expect(page.locator('.cards .card-summary')).toContainText(/Офлайн · снимок от .*\d{2}:\d{2}/);

  await button(page, 'Заблокировать').click();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Аналитика');
  await expect(page.getByRole('heading', { name: 'Аналитика', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Раздел аналитики' })).toBeVisible();
});

test('five wrong offline PIN attempts lock local access and exit wipes the encrypted cache', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Офлайн-блокировка');
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  for (let attempt = 0; attempt < 5; attempt++) {
    await fill(page, 'pin', '000000');
    await button(page, 'Открыть офлайн-данные').click();
    if (attempt < 4) await expect(page.getByRole('alert')).toContainText('Неверный PIN');
  }
  await expect(page.getByRole('alert')).toContainText('Пять неверных попыток');
  await expect(button(page, 'Открыть офлайн-данные')).toBeDisabled();

  await button(page, 'Выйти и удалить локальные данные').click();
  await button(page, 'Выйти и удалить локальные данные').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Нет подключения к серверу' })).toBeVisible();
  const remaining = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('mintyflow-offline');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (store) =>
      new Promise((resolve) => {
        const request = db.transaction(store, 'readonly').objectStore(store).get('state');
        request.onsuccess = () => resolve(request.result ?? null);
      });
    const snapshot = await new Promise((resolve) => {
      const request = db.transaction('snapshots', 'readonly').objectStore('snapshots').get('current');
      request.onsuccess = () => resolve(request.result ?? null);
    });
    const state = await read('meta');
    db.close();
    return { state, snapshot };
  });
  expect(remaining).toEqual({ state: null, snapshot: null });
  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
});

test('offline operation chains sync through the outbox after connection returns', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Офлайн-запись');
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Счета');
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Офлайн расход');
  await fill(page, 'amount', '50000');
  await fillDate(page, 'date', '2026-12-12');
  await button(page, 'Сохранить').click();
  const row = page.locator('button.ledger-row').filter({ hasText: 'Офлайн расход' });
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: 'Центр синхронизации' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Счета');
  await goToSection(page, 'Операции');
  await row.click();
  await fill(page, 'amount', '40000');
  await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await button(page, 'Подтвердить выполнение').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: 'Центр синхронизации' })).toContainText('2');

  await context.setOffline(false);
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(() =>
          fetch('/api/portfolios?date=2026-12-12&today=2026-12-12').then((response) => response.json()),
        );
        if (!state.portfolios) return false;
        const current = state.portfolios.find((item) => item.id === portfolio.id);
        return current?.rows?.some((item) => item.name === 'Офлайн расход' && item.actual) ?? false;
      },
      { timeout: 15000 },
    )
    .toBe(true);
  await expect(page.getByRole('button', { name: 'Центр синхронизации' })).toHaveCount(0);
});

test('Face ID passkey with WebAuthn PRF unlocks offline data and allows setting a new PIN', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: true,
    },
  });
  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Офлайн-Face-ID');
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();
  await button(page, 'Включить Face ID / Passkey').click();
  await fill(page, 'pin', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Включить Face ID / Passkey').click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Face ID / Passkey для офлайн-режима включён' }),
  ).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await button(page, 'Открыть с Face ID / Passkey').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Face ID офлайн');
  await fill(page, 'amount', '25000');
  await fillDate(page, 'date', '2026-12-12');
  await button(page, 'Сохранить').click();
  await expect(page.locator('button.ledger-row').filter({ hasText: 'Face ID офлайн' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Центр синхронизации' })).toBeVisible();

  await button(page, 'Заблокировать').click();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  for (let attempt = 0; attempt < 5; attempt++) {
    await fill(page, 'pin', '000000');
    await button(page, 'Открыть офлайн-данные').click();
    if (attempt < 4) await expect(page.getByRole('alert')).toContainText('Неверный PIN');
  }
  await expect(page.getByRole('alert')).toContainText('Пять неверных попыток');
  await expect(button(page, 'Открыть с Face ID / Passkey')).toBeDisabled();

  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Изменить PIN').click();
  const newPin = '654321';
  await fill(page, 'pin', newPin);
  await fill(page, 'repeat', newPin);
  await fill(page, 'password', user.password);
  await page.evaluate(() => {
    globalThis.__offlineSyncDone = false;
    globalThis.addEventListener(
      'mintyflow-sync',
      () => {
        globalThis.__offlineSyncDone = true;
      },
      { once: true },
    );
  });
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(() =>
          fetch('/api/portfolios?date=2026-12-12&today=2026-12-12').then((response) => response.json()),
        );
        if (!state.portfolios) return false;
        const current = state.portfolios.find((item) => item.id === portfolio.id);
        return current?.rows?.some((item) => item.name === 'Face ID офлайн') ?? false;
      },
      { timeout: 15000 },
    )
    .toBe(true);
  await page.waitForFunction(() => globalThis.__offlineSyncDone === true, undefined, { timeout: 15000 });

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await expect(page.getByRole('alert')).toContainText('Неверный PIN');
  await fill(page, 'pin', newPin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await goToSection(page, 'Операции');
  await expect(page.locator('button.ledger-row').filter({ hasText: 'Face ID офлайн' })).toBeVisible();

  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Безопасность');
  await button(page, 'Удалить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Ключ удалён' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await expect(button(page, 'Открыть с Face ID / Passkey')).toHaveCount(0);
  await fill(page, 'pin', newPin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
});

test('offline Face ID can be enabled when the account already has a Passkey', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: true,
    },
  });
  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await openSettingsSection(page, 'Безопасность');
  await button(page, 'Добавить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Ключ добавлен' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Офлайн-существующий-ключ');
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();
  await button(page, 'Включить Face ID / Passkey').click();
  await fill(page, 'pin', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Включить Face ID / Passkey').click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Face ID / Passkey для офлайн-режима включён' }),
  ).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await button(page, 'Открыть с Face ID / Passkey').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
});

test('passkey without WebAuthn PRF does not enable offline biometric unlock', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: false,
    },
  });
  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Офлайн-без-PRF');
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();
  await button(page, 'Включить Face ID / Passkey').click();
  await fill(page, 'pin', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Включить Face ID / Passkey').click();
  await expect(page.getByRole('alert')).toContainText('не поддерживает WebAuthn PRF');
  await expect(button(page, 'Включить Face ID / Passkey')).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MintyFlow офлайн' })).toBeVisible();
  await expect(button(page, 'Открыть с Face ID / Passkey')).toHaveCount(0);
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
});
