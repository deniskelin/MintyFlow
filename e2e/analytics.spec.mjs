import { goToSection, applyPeriod, expect, seedSalaryHistory, test } from './fixtures.mjs';

test('shows income, plan variance, capital trends and a capital goal', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await expect(page.locator('nav.workspace-nav [aria-current="page"]')).toHaveCount(1);
  const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
  await applyPeriod(page, page.locator('.analytics-period .period-trigger'), '2026-12-01', '2026-12-31');
  await expect(page.locator('.figure').first()).toContainText('145 000 ₽');
  await mode.selectOption('plan');
  const comparison = page.locator('.comparison').filter({ hasText: 'Зарплата' });
  await comparison.locator('summary').click();
  await expect(comparison).toContainText('160 000 ₽');
  await expect(comparison).toContainText('−15 000 ₽');
  await expect(comparison).toContainText('90,63%');
  await expect(comparison).toContainText('Зарплатный');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/analytics.png', fullPage: true });
  await mode.selectOption('capital');
  await expect(page.locator('.trend polyline')).toHaveCount(3);
  await mode.selectOption('forecast');
  await page.getByLabel('Целевой капитал, ₽').fill('1000');
  await expect(page.locator('.reports')).toContainText('Дата достижения цели');
  await page.locator('.analytics-period .period-clear').click();
});
