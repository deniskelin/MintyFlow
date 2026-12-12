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
  await button('Безопасность').click();
  await button('Добавить ключ').click();
  await fill('password', password);
  await button('Подтвердить').click();
  await expect(button('Удалить ключ')).toBeVisible();
  await button('Назад').click();
  await button('Выйти').click();
  await button('Войти с ключом доступа').click();
  await button('Устройства и PIN').click();
  await button('Настроить PIN').click();
  await fill('name', 'Тестовый телефон');
  await fill('pin', '012345');
  await fill('repeat', '012345');
  await fill('password', password);
  await button('Запомнить устройство').click();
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
    await other.getByRole('button', { name: 'Устройства и PIN' }).click();
    await other.getByRole('button', { name: 'Завершить сеанс' }).click();
    await expect(other.getByText('Тестовый телефон')).toHaveCount(0);
    await page.reload();
    await expect(button('Войти')).toBeVisible();
  } finally {
    await other.close();
  }
});
