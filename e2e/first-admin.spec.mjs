import { ADMIN, ADMIN_STATE } from './config.mjs';
import { button, expect, fill, test } from './fixtures.mjs';

test('first admin registration and onboarding', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await fill(page, 'email', ADMIN.email);
  await fill(page, 'password', ADMIN.password);
  await button(page, 'Создать аккаунт').click();
  await expect(page.getByText('Администратор', { exact: true })).toBeVisible();
  await button(page, 'Пропустить').click();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор', exact: true })).toBeVisible();
  await page.reload();
  await button(page, 'Создать портфель').click();
  await fill(page, 'name', 'Семья');
  await fill(page, 'minimum', '5000,50');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await context.storageState({ path: ADMIN_STATE });
});
