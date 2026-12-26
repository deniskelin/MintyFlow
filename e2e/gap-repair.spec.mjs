import { addAccount, addOperation, apiPost, createPortfolio, expect, goToSection, test } from './fixtures.mjs';

test('gap repair offers a minimal transfer, cancels safely and applies only the plan', async ({ page, user }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const created = await createPortfolio(user.api, { name: 'Ремонт', minimum: '0' });
  const main = await addAccount(user.api, created.id, {
    name: 'Основной',
    base: 'DEBIT',
    opening: '2026-12-01',
    balance: '20000',
  });
  const reserve = await addAccount(user.api, created.id, {
    name: 'Запасной',
    base: 'DEBIT',
    opening: '2026-12-01',
    balance: '12000',
  });
  await addOperation(user.api, created.id, {
    name: 'Аренда',
    kind: 'EXPENSE',
    amount: '25000',
    date: '2026-12-13',
    accountId: main.id,
  });
  await addOperation(user.api, created.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '6000',
    date: '2026-12-14',
    accountId: reserve.id,
  });
  await apiPost(user.api, '/api/portfolios/selection', { ids: [created.id] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const row = page.locator('.ledger-row').filter({ hasText: 'Аренда' });
  await expect(row).toBeVisible();
  const open = row.locator('.gap-repair-open');
  await expect(open).toBeVisible();
  await open.click();
  let dialog = page.locator('dialog.gap-repair-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Как исправить разрыв', exact: true })).toBeVisible();
  await expect(dialog).toContainText('Не хватает средств на счёте');
  await expect(dialog).toContainText('Перевод между счетами');
  await expect(dialog).toContainText('Запасной → Основной · 5 000 ₽');
  await expect(dialog).toContainText('Рекомендуется');
  await expect(dialog).toContainText('1 000 ₽');
  await expect(dialog.locator('input[type=radio]').first()).toBeFocused();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.ledger-row')).toHaveCount(2);
  await open.click();
  dialog = page.locator('dialog.gap-repair-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Подтвердить', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.ledger-row')).toHaveCount(3);
  await expect(page.locator('.ledger-row').filter({ hasText: 'Перевод' }).first()).toContainText('5 000 ₽');
});
