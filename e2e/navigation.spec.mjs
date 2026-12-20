import { apiGet, apiPost, button, expect, test } from './fixtures.mjs';

test('groups collapse, pinned links persist and hidden accounts still allow adding a loan', async ({
  page,
  portfolio,
  user,
}) => {
  expect(portfolio.id).toBeTruthy();
  const path = '/api/auth/preferences';
  const settings = await apiGet(user.api, path);
  await apiPost(user.api, path, { ...settings, preferences: { visibility: { accounts: 'hide', loans: 'hide' } } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  await button(nav, 'Все возможности').click();
  await expect(button(nav, 'Счета')).toHaveCount(0);
  const menu = page.locator('.navigation-menu');
  const finance = menu.getByText('Финансы', { exact: true });
  await finance.click();
  await expect(button(menu, 'Добавить кредит')).toBeHidden();
  await finance.click();
  await button(menu, 'Закрепить История и корзина').click();
  await expect(button(menu.locator('.pinned-links'), 'История и корзина')).toBeVisible();
  await button(menu, 'Добавить кредит').click();
  await expect(page.locator('dialog select[name=typeId] option:checked')).toContainText('Кредит / Заём');
  await page.reload();
  await button(nav, 'История и корзина').click();
  const history = page.locator('.op-history');
  await button(history, 'Корзина').click();
  await expect(button(history, 'Корзина')).toHaveAttribute('aria-pressed', 'true');
});

test('phone offers five actions and customizable shortcuts', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  await expect(nav.getByRole('button')).toHaveCount(5);
  for (const name of ['Главная', 'Календарь', 'Операция', 'Отчёты', 'Ещё'])
    await expect(button(nav, name)).toBeVisible();
  await button(nav, 'Операция').click();
  const menu = page.locator('.navigation-menu');
  for (const action of ['Расход', 'Доход', 'Перевод', 'Запланировать', 'Платёж по кредиту'])
    await expect(button(menu, action)).toBeVisible();
  await page.keyboard.press('Escape');
  await button(nav, 'Ещё').click();
  await menu.getByText('Кнопки на телефоне').click();
  await menu.getByLabel('Кнопка 2').selectOption('accounts');
  await page.keyboard.press('Escape');
  await button(nav, 'Счета').click();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
});
