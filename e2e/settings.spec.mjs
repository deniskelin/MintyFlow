import { apiPost, button, createTelegramUser, expect, fill, openSettingsSection, test } from './fixtures.mjs';

test('danger zone resets own portfolios after confirmation and returns to onboarding', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await page.getByRole('button', { name: /Настройки/ }).click();
  await button(page, 'Опасная зона').click();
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
  await expect(page.getByRole('button', { name: /Настройки/ })).toContainText(user.email);
});

test('danger zone deletes the account after confirmation and returns to login', async ({ page, user }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Настройки/ }).click();
  await button(page, 'Опасная зона').click();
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

test('Telegram account without a password resets data through the active session', async ({ browser }) => {
  const telegram = await createTelegramUser('settings');
  const context = await browser.newContext();
  await context.addCookies(telegram.cookies);
  const page = await context.newPage();
  try {
    await apiPost(telegram.api, '/api/portfolios', { name: 'Telegram-портфель', minimum: '0' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Telegram-портфель.*Владелец/ })).toBeVisible();
    await openSettingsSection(page, 'Опасная зона');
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
    await expect(page.getByRole('button', { name: /Настройки/ })).toContainText('Telegram-аккаунт');
  } finally {
    await telegram.api.dispose();
    await context.close();
  }
});
