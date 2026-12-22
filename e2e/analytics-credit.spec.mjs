import { addOperation, confirmOperation, goToSection, seedSalaryHistory, expect, test } from './fixtures.mjs';

test('credit report shows debt structure, limit usage and keyboard drilldown', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  const salary = portfolio.account('Зарплатный');
  const credit = portfolio.account('Кредитка 1');
  expect(salary).toBeTruthy();
  expect(credit).toBeTruthy();
  const purchase = await addOperation(user.api, portfolio.id, {
    name: 'Покупка в кредит',
    kind: 'EXPENSE',
    amount: '12000',
    date: '2026-12-12',
    accountId: credit.id,
    done: false,
  });
  await confirmOperation(user.api, portfolio.id, purchase.id, {
    date: '2026-12-12',
    amount: '12000',
    accountId: credit.id,
  });

  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
  await mode.selectOption('credit');

  const debt = page.locator('.reports .ring-section');
  await expect(debt).toContainText('Структура задолженности');
  await expect(debt.locator('circle.ring-segment')).toHaveCount(1);
  await expect(debt.locator('svg.ring .ring-label')).toHaveText('1');
  await expect(debt.locator('.series-marker')).toHaveText('1');
  const creditRow = debt.locator('.series-row');
  await expect(creditRow).toHaveCount(1);
  await expect(creditRow).toContainText('Кредитка 1');
  await expect(creditRow).toContainText('272 000 ₽');

  const use = page.locator('.reports .credit-section');
  await expect(use.getByRole('heading', { name: 'Использование лимита', exact: true })).toBeVisible();
  const accountButton = use.locator('.credit-row').filter({ hasText: 'Кредитка 1' });
  await expect(accountButton).toContainText('−272 000 ₽');
  await expect(accountButton).toContainText('Лимит 500 000 ₽');
  const progress = accountButton.locator('progress');
  await expect(progress).toHaveCount(1);
  const progressValue = await progress.evaluate((element) => ({ value: element.value, max: element.max }));
  expect(progressValue.max).toBeGreaterThan(0);
  expect(Math.abs(progressValue.value / progressValue.max - 0.544)).toBeLessThan(0.0001);
  const stats = use.locator('.credit-stat');
  await expect(stats).toHaveCount(2);
  await expect(stats.nth(0)).toContainText('Долговая нагрузка');
  await expect(stats.nth(0)).toContainText('%');
  await expect(stats.nth(1)).toContainText('Стоимость обслуживания долгов');

  await creditRow.focus();
  await page.keyboard.press('Enter');
  const debtDialog = page.locator('dialog[open]');
  await expect(debtDialog).toBeVisible();
  await expect(debtDialog.getByRole('heading', { name: 'Кредитка 1', exact: true })).toBeVisible();
  await expect(debtDialog).toContainText('Покупка в кредит');
  await page.keyboard.press('Escape');
  await expect(debtDialog).toHaveCount(0);
  await expect(creditRow).toBeFocused();

  const load = stats.nth(0);
  await load.focus();
  await page.keyboard.press('Enter');
  const loadDialog = page.locator('dialog[open]');
  await expect(loadDialog).toBeVisible();
  await expect(loadDialog.getByRole('heading', { name: 'Долговая нагрузка', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(loadDialog).toHaveCount(0);
  await expect(load).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
  await expect(use).toBeVisible();
});
