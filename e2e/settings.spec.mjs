import { readFileSync } from 'node:fs';
import {
  apiGet,
  apiPost,
  button,
  createTelegramUser,
  expect,
  fill,
  openSettingsSection,
  test,
} from './fixtures.mjs';

async function openDangerZone(page) {
  await openSettingsSection(page, 'Мой аккаунт');
  await page.getByRole('button', { name: 'Опасная зона', exact: true }).click();
  await expect(page.locator('.danger-card button').first()).toBeVisible();
}

test('about section shows server version and support details', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'О программе');
  const version = readFileSync(new URL('../version.txt', import.meta.url), 'utf8').trim();
  const content = page.locator('.settings-content');
  await expect(content.getByRole('heading', { name: 'О программе', exact: true })).toBeVisible();
  await expect(content.locator('.app-overview')).toContainText(`Версия клиента`);
  await expect(content.locator('.app-overview')).toContainText(version);
  await expect(content.locator('.app-overview')).toContainText('Состояние PostgreSQL');
  const support = content.locator('.app-support');
  await expect(support.locator('.app-details')).toContainText('Подробности для поддержки');
  await support.getByText('Подробности для поддержки', { exact: true }).click();
  await expect(support).toContainText('Режим запуска');
  await expect(support).toContainText('Часовой пояс');
  await expect(support).toContainText('Браузер и основная версия');
  const diagnostics = content.locator('.app-diagnostics');
  await diagnostics.getByText('Техническая диагностика', { exact: true }).click();
  await expect(diagnostics).toContainText('Публичный идентификатор сборки');
  await expect(diagnostics.locator('dd').filter({ hasText: /^[0-9a-f]{8}$/ })).toBeVisible();
  await expect(content.getByRole('link', { name: 'GitHub-репозиторий MintyFlow' })).toBeVisible();
});

test('devices and actions section splits devices, offline mode and journal into addressable tabs with subforms', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  await expect(page.getByRole('heading', { name: 'Устройства и действия', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Устройства', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Офлайн-режим', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Журнал действий', exact: true })).toHaveCount(0);
  await expect(page.locator('.device').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Мои действия', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: 'Путь экрана' }).getByRole('link', { name: 'Настройки', exact: true }),
  ).toBeVisible();

  await page.getByRole('tab', { name: 'Журнал действий', exact: true }).click();
  await expect(page).toHaveURL('/settings/devices?tab=journal');
  await expect(page.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
  await expect(page.locator('.admin-journal table[data-testid="journal-table"]')).toBeVisible();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('tab', { name: 'Офлайн-режим', exact: true }).click();
  await expect(page).toHaveURL('/settings/devices?tab=offline');
  await expect(page.getByRole('heading', { name: 'Офлайн-режим', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Устройства', exact: true }).click();
  await expect(page).toHaveURL('/settings/devices');
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Путь экрана' })
    .getByRole('link', { name: 'Настройки', exact: true })
    .click();
  await expect(page).toHaveURL('/settings');
  const settingsRoot = page.locator('.settings-root');
  await expect(settingsRoot).toBeVisible();
  await expect(settingsRoot.getByRole('link', { name: 'Мои действия', exact: true })).toHaveCount(0);
  await settingsRoot.getByRole('link', { name: 'Устройства и действия', exact: true }).click();
  await expect(page).toHaveURL('/settings/devices');
  await expect(page.getByRole('heading', { name: 'Устройства и действия', exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^Установить PIN/ }).click();
  await expect(page.getByRole('heading', { name: 'Установить PIN', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Журнал действий', exact: true })).toHaveCount(0);
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator('.device-form').getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();

  await page
    .getByRole('button', { name: /^Забыть устройство:/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Забыть устройство?' })).toBeVisible();
  await expect(dialog).toContainText('Устройство:');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('tab', { name: 'Журнал действий', exact: true }).click();
  await expect(page).toHaveURL('/settings/devices?tab=journal');
  await expect(page.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(1440);
});
test('danger zone resets own portfolios after confirmation and returns to onboarding', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/settings/danger');
  await expect(page.getByRole('heading', { name: 'Опасная зона' })).toBeVisible();
  await expect(button(page, 'Удалить аккаунт')).toBeEnabled();
  await button(page, 'Сбросить мои данные').click();
  await expect(page.getByRole('heading', { name: 'Подтвердите сброс данных' })).toBeVisible();
  await expect(page.getByText('Портфелей: 1')).toBeVisible();
  await expect(page.getByText('Счетов: 2')).toBeVisible();
  await fill(page, 'password', user.password);
  await fill(page, 'phrase', 'не та фраза');
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('alert')).toHaveText('Введите фразу точно как указано.');
  await fill(page, 'phrase', 'СБРОСИТЬ');
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('heading', { name: 'Данные сброшены' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Все ваши портфели удалены. Аккаунт и настройки сохранены.');
  await button(page, 'Перейти к портфелям').click();
  await expect(page.getByText('Первый портфель')).toBeVisible();
  await expect(page.getByRole('button', { name: /— Настройки$/ })).toContainText(user.email);
});

test('danger zone deletes the account after confirmation and returns to login', async ({ page, user }) => {
  await page.goto('/settings/danger');
  await button(page, 'Удалить аккаунт').click();
  await expect(page.getByRole('heading', { name: 'Подтвердите удаление аккаунта' })).toBeVisible();
  await fill(page, 'password', user.password);
  await fill(page, 'phrase', user.email);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
  await page.locator('input[name=email]').fill(user.email);
  await page.locator('input[name=password]').fill(user.password);
  await button(page, 'Войти').click();
  await expect(page.getByRole('alert')).toHaveText('Неверная почта или пароль.');
});

test('danger confirmation keeps cancellable focus route without applying reset', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openDangerZone(page);
  const reset = button(page, 'Сбросить мои данные');
  await reset.click();
  const confirmHeading = page.getByRole('heading', { name: 'Подтвердите сброс данных', exact: true });
  await expect(confirmHeading).toBeVisible();
  await expect(confirmHeading).toBeFocused();
  await expect(page.getByText('Все ваши портфели и их содержимое будут удалены безвозвратно.')).toBeVisible();
  await expect(page.locator('input[name=phrase]')).toHaveAttribute('required', '');
  await page.locator('.danger-confirm label code').click();
  await expect(page.locator('input[name=phrase]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Опасная зона', exact: true })).toBeVisible();
  await expect(reset).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(confirmHeading).toBeVisible();
  await button(page, 'Назад').click();
  await expect(reset).toBeFocused();
  const stored = await apiGet(user.api, '/api/portfolios');
  expect(stored.portfolios).toHaveLength(1);
});

test('Telegram account without a password resets data through the active session', async ({ browser }) => {
  const telegram = await createTelegramUser('settings');
  const context = await browser.newContext();
  await context.addCookies(telegram.cookies);
  const page = await context.newPage();
  try {
    await apiPost(telegram.api, '/api/portfolios', { name: 'Telegram-портфель', minimum: '0' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Telegram-портфель.*Владелец/ })).toBeVisible();
    await openDangerZone(page);
    await expect(page.getByRole('heading', { name: 'Опасная зона' })).toBeVisible();
    await button(page, 'Сбросить мои данные').click();
    await expect(page.getByRole('heading', { name: 'Подтвердите сброс данных' })).toBeVisible();
    await expect(
      page.getByText('У аккаунта нет пароля: действие подтверждается активной сессией Telegram.'),
    ).toBeVisible();
    await expect(page.locator('input[name=password]')).toHaveCount(0);
    await expect(page.getByText('Портфелей: 1')).toBeVisible();
    await fill(page, 'phrase', 'СБРОСИТЬ');
    await button(page, 'Подтвердить').click();
    await expect(page.getByRole('heading', { name: 'Данные сброшены' })).toBeVisible();
    await expect(page.getByRole('status')).toHaveText('Все ваши портфели удалены. Аккаунт и настройки сохранены.');
    await button(page, 'Перейти к портфелям').click();
    await expect(page.getByText('Первый портфель')).toBeVisible();
    await expect(page.getByRole('button', { name: /— Настройки$/ })).toContainText('Telegram-аккаунт');
  } finally {
    await telegram.api.dispose();
    await context.close();
  }
});
