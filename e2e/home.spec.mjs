import { addAccount, apiGet, button, createPortfolio, expect, test } from './fixtures.mjs';

test('daily overview adapts to the first loan and preserves forecast when hidden', async ({ user, page }) => {
  const p = await createPortfolio(user.api, { name: 'Личный' });
  await page.goto('/');
  const home = page.locator('.home');
  const link = button(home.locator('.home-links'), 'Кредиты и долги');
  const room = home.locator('.tile-room strong');
  const settings = async (mode) => {
    await button(page, '⚙ Настроить главную').click();
    await page.getByRole('combobox', { name: 'Кредиты и долги', exact: true }).selectOption(mode);
    await button(page.locator('dialog'), 'Закрыть').last().click();
    await expect
      .poll(async () => (await apiGet(user.api, '/api/auth/preferences')).preferences.visibility?.loans)
      .toBe(mode);
  };
  await expect(home.locator('.home-grid > *').first()).toHaveClass(/tile-room/);
  await expect(button(home, 'Добавить счёт')).toBeVisible();
  await expect(link).toHaveCount(0);
  await settings('show');
  await expect(link).toBeVisible();
  await settings('auto');
  await expect(link).toHaveCount(0);
  await addAccount(user.api, p.id, { name: 'Кредит', base: 'LOAN', balance: '-5000' });
  await page.reload();
  await expect(link).toBeVisible();
  await expect(home.locator('.tile-debt')).toContainText('5 000 ₽');
  await expect(room).toContainText('₽');
  const value = await room.textContent();
  await settings('hide');
  await page.reload();
  await expect(room).toHaveText(value);
  await expect(link).toHaveCount(0);
  await expect(home.locator('.tile-debt')).toHaveCount(0);
  await button(home, 'Добавить · Расход').click();
  await expect(page.locator('dialog')).toBeVisible();
});
