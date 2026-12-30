import { BASE_URL } from './config.mjs';
import {
  button,
  deviceButton,
  expect,
  fill,
  openSettingsSection,
  setDeviceInfo,
  setDevicePin,
  test,
} from './fixtures.mjs';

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
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  await openSettingsSection(page, 'Безопасность');
  await button(page, 'Добавить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Удалить ключ')).toBeVisible();
  await button(page, 'Назад').click();
  await expect(page).toHaveURL('/settings');
  await page.getByRole('link', { name: 'Мой аккаунт', exact: true }).click();
  await page.locator('.settings-account').getByRole('button', { name: 'Выйти', exact: true }).click();
  await button(page, 'Войти с ключом доступа').click();
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  await openSettingsSection(page, 'Устройства и действия');
  await expect(deviceButton(page, 'Забыть устройство')).toBeVisible();
  await setDeviceInfo(page, user, { name: 'Тестовый телефон' });
  await setDevicePin(page, user, '012345');
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await button(page, 'Заблокировать').click();
  await fill(page, 'pin', '012345');
  await button(page, 'Разблокировать').click();
  await expect(page.getByRole('button', { name: user.email + ' — Настройки', exact: true })).toBeVisible();

  const other = await browser.newPage();
  try {
    await other.goto(BASE_URL + '/');
    await other.locator('input[name=email]').fill(user.email);
    await other.locator('input[name=password]').fill(user.password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await other.getByRole('button', { name: /— Настройки$/ }).click();
    await expect(other).toHaveURL('/settings/account');
    await openSettingsSection(other, 'Устройства и действия');
    const card = other.locator('.device').filter({ hasText: 'Тестовый телефон' });
    await card.getByRole('button', { name: /^Забыть устройство:/ }).click();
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
