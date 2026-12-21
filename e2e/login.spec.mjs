import { BASE_URL } from './config.mjs';
import { button, expect, fill, test } from './fixtures.mjs';

test('passkey, PIN, lock and session revocation', async ({ browser, page, context, user }) => {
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
  await page.goto('/');
  await page.getByRole('button', { name: /Настройки/ }).click();
  await button(page, 'Безопасность').click();
  await button(page, 'Добавить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Удалить ключ')).toBeVisible();
  await button(page, 'Назад').click();
  await button(page, 'Аккаунт').click();
  await button(page, 'Выйти').click();
  await button(page, 'Войти с ключом доступа').click();
  await page.getByRole('button', { name: /Настройки/ }).click();
  await button(page, 'Устройства и действия').click();
  await expect(button(page, 'Забыть устройство')).toBeVisible();
  await button(page, 'Установить PIN').click();
  await fill(page, 'name', 'Тестовый телефон');
  await fill(page, 'pin', '012345');
  await fill(page, 'repeat', '012345');
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await page.getByRole('button', { name: /Настройки/ }).click();
  await button(page, 'Заблокировать').click();
  await fill(page, 'pin', '012345');
  await button(page, 'Разблокировать').click();
  await expect(page.getByText(user.email)).toBeVisible();

  const other = await browser.newPage();
  try {
    await other.goto(BASE_URL + '/');
    await other.locator('input[name=email]').fill(user.email);
    await other.locator('input[name=password]').fill(user.password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await other.getByRole('button', { name: /Настройки/ }).click();
    await other.getByRole('button', { name: 'Устройства и действия' }).click();
    const card = other.locator('.device').filter({ hasText: 'Тестовый телефон' });
    await card.getByRole('button', { name: 'Забыть устройство', exact: true }).click();
    const dialog = other.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Забыть устройство?' })).toBeVisible();
    await expect(dialog).toContainText('Локальный офлайн-кэш');
    await dialog.getByRole('button', { name: 'Забыть устройство', exact: true }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(button(page, 'Войти')).toBeVisible();
  } finally {
    await other.close();
  }
});
