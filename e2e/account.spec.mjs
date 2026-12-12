import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('first admin, passkey, PIN, revocation and offline shell', async ({ browser, page, context }) => {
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
    },
  });
  const email = 'first@example.test';
  const password = randomUUID();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const fill = (name, value) => page.locator('input[name="' + name + '"]').fill(value);
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await fill('email', email);
  await fill('password', password);
  await button('Создать аккаунт').click();
  await expect(page.getByText('Администратор', { exact: true })).toBeVisible();
  await button('Пропустить').click();
  await expect(page.getByText('Пока нет портфелей')).toBeVisible();
  await page.reload();
  await button('Создать портфель').click();
  await fill('name', 'Семья');
  await fill('minimum', '5000,50');
  await button('Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await test.step('create accounts and keep available credit separate', async () => {
    const asOf = page.getByLabel('На дату', { exact: true });
    await asOf.fill('2026-12-12');
    await expect(asOf).toHaveValue('2026-12-12');
    await button('Добавить счёт').click();
    await fill('name', 'Зарплатный');
    await fill('opening', '2026-01-01');
    await fill('balance', '300000');
    await button('Сохранить').click();
    await expect(page.locator('.metrics strong').first()).toHaveText('300 000 ₽');
    await button('Добавить счёт').click();
    await fill('name', 'Кредитка 1');
    await page.locator('select[name=typeId]').selectOption({ label: 'Кредитный' });
    await fill('balance', '-260000');
    await fill('limit', '500000');
    await page.locator('select[name=free]').selectOption('true');
    await page.locator('select[name=creditMode]').selectOption('LIMIT');
    await button('Сохранить').click();
    await expect(page.locator('.metrics strong').last()).toHaveText('40 000 ₽');
    await expect(page.locator('.summary')).toContainText('540 000 ₽');
    await expect(page.locator('.summary')).toContainText('240 000 ₽');
    await button('Типы счетов').click();
    await button('Создать тип').click();
    await fill('name', 'Резерв');
    await page.locator('select[name=typeId]').selectOption({ label: 'Накопительный' });
    await button('Сохранить').click();
    await expect(page.getByRole('button', { name: /Резерв/ })).toBeVisible();
    await button('Дебетовый').click();
    await fill('since', '2026-07-01');
    await page.locator('select[name=savings]').selectOption('true');
    await button('Сохранить').click();
    const savings = page.locator('.metrics strong').nth(1);
    await expect(savings).toHaveText('300 000 ₽');
    await asOf.fill('2026-06-30');
    await expect(savings).toHaveText('0 ₽');
    await asOf.fill('2026-07-01');
    await expect(savings).toHaveText('300 000 ₽');
    await asOf.fill('2026-12-12');
    await expect(page.locator('.summary')).toContainText('540 000 ₽');
    await button('Типы счетов').click();
  });
  await button('Добавить категорию').click();
  await fill('name', 'Дача');
  await button('Сохранить').click();
  await button('Дача').click();
  await button('В архив').click();
  await expect(button('Архив категорий (1)')).toBeVisible();
  await page.reload();
  await button('Архив категорий (1)').click();
  await button('Дача').click();
  await button('Восстановить').click();
  await expect(button('Архив категорий (1)')).toHaveCount(0);
  await expect(button('Дача')).toBeVisible();
  expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/phone.png', fullPage: true });
  await test.step('compact portfolio navigation and contrast on hover', async () => {
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme });
      expect((await page.locator('.layout aside').boundingBox()).height).toBeLessThan(130);
      const settings = button('Настройки портфеля');
      await settings.hover();
      await expect(settings).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(settings).toHaveCSS('color', 'rgb(0, 67, 59)');
      if (process.env.MINTYFLOW_PREVIEW)
        await page.screenshot({ path: 'test-results/menu-' + colorScheme + '.png' });
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.locator('.layout').evaluate((node) => node.clientWidth)).toBeGreaterThan(1100);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await test.step('share with a viewer, promote and revoke', async () => {
    await button('Участники').click();
    await button('Создать приглашение').click();
    const link = await page.getByLabel('Ссылка-приглашение').inputValue();
    await button('Закрыть').click();
    const guest = await browser.newPage();
    try {
      await guest.goto(link);
      await guest.getByRole('button', { name: 'Регистрация по приглашению' }).click();
      await guest.locator('input[name=email]').fill('guest@example.test');
      await guest.locator('input[name=password]').fill(randomUUID());
      await guest.getByRole('button', { name: 'Создать аккаунт и принять приглашение' }).click();
      await expect(guest.getByRole('heading', { name: 'Семья' })).toBeVisible();
      await expect(guest.getByText('Настройки портфеля')).toHaveCount(0);
      await page.reload();
      await button('Участники').click();
      await page.getByLabel('Роль участника guest@example.test').selectOption('MANAGER');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await guest.reload();
      await expect(guest.getByText('Настройки портфеля')).toBeVisible();
      await button('Участники').click();
      await button('Отозвать доступ').click();
      await button('Подтвердить').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await guest.reload();
      await expect(guest.getByText('Пока нет портфелей')).toBeVisible();
    } finally {
      await guest.close();
    }
  });
  await test.step('combine portfolios, archive, restore and delete an empty test portfolio', async () => {
    await button('Создать портфель').click();
    await fill('name', 'Личное');
    await button('Сохранить').click();
    await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
    await button('Сводный обзор').click();
    await button('Выбрать портфели').click();
    await page.getByLabel('Семья', { exact: true }).uncheck();
    await button('Сохранить').click();
    await expect(page.locator('.metrics strong').first()).toHaveText('0 ₽');
    await page.reload();
    await expect(page.locator('.metrics strong').first()).toHaveText('0 ₽');
    await button('Выбрать портфели').click();
    await page.getByLabel('Все активные портфели').check();
    await button('Сохранить').click();
    await expect(page.locator('.metrics strong').first()).toHaveText('300 000 ₽');
    await page.locator('.choices').getByText('Личное').click();
    await button('Архивировать').click();
    await button('Подтвердить').click();
    await expect(button('Восстановить')).toBeVisible();
    await expect(button('Добавить счёт')).toHaveCount(0);
    await button('Удалить портфель').click();
    await fill('name', 'Личное');
    await button('Подтвердить').click();
    await button('Корзина (1)').click();
    await button('Восстановить').click();
    await button('Подтвердить').click();
    await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
    await button('Удалить портфель').click();
    await fill('name', 'Личное');
    await button('Подтвердить').click();
    await button('Корзина (1)').click();
    await button('Удалить навсегда').click();
    await fill('name', 'Личное');
    await fill('password', password);
    await button('Подтвердить').click();
    await expect(button('Корзина (1)')).toHaveCount(0);
  });
  await test.step('plan without an account and confirm a different amount once', async () => {
    await button('Операции').click();
    const add = page.locator('.ledger .add-op');
    await add.click();
    await button('Доход').click();
    await fill('name', 'Зарплата');
    await fill('amount', '160000');
    await fill('date', '2026-12-10');
    await button('Сохранить').click();
    const salary = page.locator('button.ledger-row').filter({ hasText: 'Зарплата' });
    await salary.click();
    await fill('amount', '145000');
    await fill('date', '2026-12-11');
    await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
    await button('Подтвердить выполнение').click();
    await expect(salary).toContainText('145 000 ₽');
    await salary.click();
    await expect(page.getByRole('dialog')).toContainText('160 000 ₽');
    await button('Закрыть').click();
    await add.click();
    await fill('name', 'Еда на декабрь');
    await fill('amount', '50000');
    await fill('date', '2026-12-12');
    await page.locator('select[name=categoryId]').selectOption({ label: 'Продукты' });
    await button('Сохранить').click();
    await expect(page.locator('button.ledger-row')).toHaveCount(2);
    await button('В плане').click();
    await expect(salary).toHaveCount(0);
    await button('Все').click();
    const center = await page.locator('nav .add-op').boundingBox();
    expect(Math.abs(center.x + center.width / 2 - 195)).toBeLessThan(1);
    expect((await page.locator('.journal nav').boundingBox()).height).toBeLessThan(58);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/journal.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 940 });
    if (process.env.MINTYFLOW_PREVIEW)
      await page.screenshot({ path: 'test-results/journal-desktop.png', fullPage: true });
    await button('Счета').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('На дату', { exact: true }).fill('2026-12-12');
    await expect(page.locator('.metrics strong').first()).toHaveText('445 000 ₽');
    await button('Операции').click();
    await add.click();
    await button('Перевод').click();
    await page.locator('select[name=from]').selectOption({ label: 'Семья · Зарплатный' });
    await page.locator('select[name=to]').selectOption({ label: 'Семья · Кредитка 1' });
    await fill('date', '2026-12-13');
    await fill('amount', '260000');
    await button('Сохранить').click();
    const repayment = page.locator('button.ledger-row').filter({ hasText: 'Погашение кредитки' });
    await repayment.click();
    await fill('date', '2026-12-13');
    await button('Подтвердить выполнение').click();
    await expect(repayment).toContainText('Выполнена');
    await add.click();
    await button('Перевод').click();
    await page.locator('select[name=from]').selectOption({ label: 'Семья · Кредитка 1' });
    await page.locator('select[name=to]').selectOption({ label: 'Семья · Зарплатный' });
    await fill('date', '2026-12-18');
    await fill('amount', '200000');
    await fill('rate', '1,5');
    await page.locator('select[name=feeAccount]').selectOption({ label: 'Семья · Зарплатный' });
    await button('Сохранить').click();
    await page.locator('button.ledger-row').filter({ hasText: 'Снятие с кредитки' }).click();
    await expect(page.getByRole('dialog')).toContainText('3 000 ₽');
    await button('Закрыть').click();
    await button('Счета').click();
  });
  await test.step('reschedule a balance, cancel it and confirm a linked refund', async () => {
    await button('Операции').click();
    const food = page.locator('button.ledger-row').filter({ hasText: 'Еда на декабрь' });
    await food.click();
    await fill('amount', '30000');
    await fill('date', '2026-12-12');
    await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
    await page.locator('select[name=remainder]').selectOption('MOVE');
    await fill('nextDate', '2026-12-19');
    await button('Подтвердить выполнение').click();
    const pending = food.filter({ hasText: 'Частично' });
    await expect(pending).toContainText('20 000 ₽');
    await expect(pending).toContainText('19 дек');
    await pending.click();
    await expect(page.locator('input[name=amount]')).toHaveValue('20000');
    await button('Отменить остаток').click();
    await button('Подтвердить отмену').click();
    await expect(food).toHaveCount(1);
    await food.click();
    await button('Запланировать возврат').click();
    await fill('amount', '20000');
    await fill('date', '2026-12-12');
    await button('Запланировать возврат').click();
    const refund = food.filter({ hasText: 'Возврат' });
    await expect(refund).toContainText('20 000 ₽');
    await refund.click();
    await fill('date', '2026-12-12');
    await button('Подтвердить выполнение').click();
    await expect(refund).toContainText('Выполнена');
    await button('Счета').click();
    await page.getByLabel('На дату', { exact: true }).fill('2026-12-12');
    await expect(page.locator('.metrics strong').first()).toHaveText('435 000 ₽');
  });
  await test.step('intraday gap changes when plans change order', async () => {
    await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    await button('Операции').click();
    for (const [name, amount] of [
      ['Аренда', '500000'],
      ['Аванс', '200000'],
    ]) {
      await page.locator('.ledger .add-op').click();
      if (name === 'Аванс') await button('Доход').click();
      await fill('name', name);
      await fill('amount', amount);
      await fill('date', '2027-01-15');
      await button('Сохранить').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await page.locator('input[type=month]').fill('2026-12');
    await button('Прогноз').click();
    await expect(page.locator('.month-row')).toHaveCount(12);
    await button('36 мес.').click();
    await expect(page.locator('.month-row')).toHaveCount(36);
    await page.locator('.month-row').nth(1).click();
    const day = page.locator('[data-day="2027-01-15"]');
    await expect(day.locator('.day-row')).toContainText('−128 000 ₽');
    await expect(day.locator('.day-row')).toContainText('72 000 ₽');
    await day.scrollIntoViewIfNeeded();
    await expect(page.locator('.period-labels')).toBeInViewport();
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/forecast.png' });
    await day.locator('.earlier').click();
    await expect(day.locator('.day-row strong').first()).toHaveText('72 000 ₽');
    await expect(day.locator('.day-row strong').last()).toHaveText('72 000 ₽');
    await button('Счета').click();
  });
  await button('Мой аккаунт').click();
  await button('Безопасность').click();
  await button('Добавить ключ').click();
  await fill('password', password);
  await button('Подтвердить').click();
  await expect(button('Удалить ключ')).toBeVisible();
  await button('Назад').click();
  await button('Мой аккаунт').click();
  await button('Выйти').click();
  await button('Войти с ключом доступа').click();
  await button('Мой аккаунт').click();
  await button('Устройства и PIN').click();
  await button('Настроить PIN').click();
  await fill('name', 'Тестовый телефон');
  await fill('pin', '012345');
  await fill('repeat', '012345');
  await fill('password', password);
  await button('Запомнить устройство').click();
  await button('Мой аккаунт').click();
  await button('Заблокировать').click();
  await fill('pin', '012345');
  await button('Разблокировать').click();
  await expect(page.getByText(email)).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText(email)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Нет подключения к серверу')).toBeVisible();
  const paths = await page.evaluate(async () => {
    const keys = await caches.keys();
    const files = await Promise.all(keys.map(async (key) => (await caches.open(key)).keys()));
    return files.flat().map((request) => new URL(request.url).pathname);
  });
  expect(paths).toContain('/');
  expect(paths.every((path) => path === '/' || path.startsWith('/assets/'))).toBe(true);
  await context.setOffline(false);
  await expect(page.getByText(email)).toBeVisible({ timeout: 15000 });

  const other = await browser.newPage();
  try {
    await other.goto('http://localhost:14173/');
    await other.locator('input[name=email]').fill(email);
    await other.locator('input[name=password]').fill(password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await other.getByRole('button', { name: 'Мой аккаунт', exact: true }).click();
    await other.getByRole('button', { name: 'Устройства и PIN' }).click();
    await other.getByRole('button', { name: 'Завершить сеанс' }).click();
    await expect(other.getByText('Тестовый телефон')).toHaveCount(0);
    await page.reload();
    await expect(button('Войти')).toBeVisible();
  } finally {
    await other.close();
  }
});
