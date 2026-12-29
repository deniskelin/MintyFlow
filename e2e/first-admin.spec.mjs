import { ADMIN, ADMIN_STATE } from './config.mjs';
import { apiGet, button, expect, fill, test } from './fixtures.mjs';

test('first admin can skip setup and sign in again on a new device', async ({ page, browser }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await fill(page, 'email', ADMIN.email);
  await fill(page, 'password', ADMIN.password);
  await button(page, 'Создать аккаунт').click();
  await expect(button(page, 'Администратор')).toBeVisible();
  await expect(button(page, 'Настроить свои финансы')).toBeVisible();
  await button(page, 'Посмотреть на примере').waitFor();
  await button(page, 'Пропустить знакомство').click();
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  const { portfolios } = await apiGet(page.request, '/api/portfolios');
  expect(portfolios).toMatchObject([{ name: 'Личный', role: 'OWNER', accounts: [], rows: [], series: [] }]);

  const returning = await browser.newPage();
  try {
    await returning.goto('/');
    await fill(returning, 'email', ADMIN.email);
    await fill(returning, 'password', ADMIN.password);
    await button(returning, 'Войти').click();
    await expect(returning.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await expect(button(returning, 'Настроить свои финансы')).toHaveCount(0);
    await expect(button(returning, 'Продолжить настройку')).toHaveCount(0);
    expect(await apiGet(returning.request, '/api/portfolios')).toMatchObject({
      intro: { status: 'skipped' },
      portfolios: [{ id: portfolios[0].id, accounts: [], rows: [], series: [] }],
    });
    await returning.getByRole('link', { name: 'Создать портфель', exact: true }).first().click();
    await expect(returning.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
    await fill(returning, 'name', 'Семья');
    await fill(returning, 'minimum', '5000,50');
    await button(returning, 'Сохранить').click();
    await expect(returning.getByRole('heading', { name: 'Семья' })).toBeVisible();
    await returning.context().storageState({ path: ADMIN_STATE });
  } finally {
    await returning.close();
  }
});
