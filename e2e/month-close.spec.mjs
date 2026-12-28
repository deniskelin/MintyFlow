import { goToSection, addOperation, button, expect, test } from './fixtures.mjs';

test('closes the month: reconciles balances, reviews overdue plans and creates a snapshot', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const account = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Просроченная подписка',
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-10',
    accountId: account.id,
  });
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await goToSection(page, 'Прогноз');
  await button(page, 'Закрыть месяц').click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Закрытие месяца');
  await expect(dialog).toContainText('Декабрь 2026');
  const salary = dialog.locator('.month-close-account').filter({ hasText: 'Зарплатный' });
  await expect(salary).toContainText('300 000 ₽');
  await salary.getByRole('textbox').fill('295000');
  await expect(salary).toContainText('Корректировка: −5 000 ₽');
  await button(page, 'Сверить остатки').click();
  await expect(dialog).toContainText('Остатки сверены.');
  await expect(salary).toContainText('295 000 ₽', { timeout: 10000 });
  await expect(dialog).toContainText('Просроченная подписка');
  await expect(dialog).toContainText('Просрочена');
  await expect(dialog).toContainText('План и факт');
  await button(page, 'Создать снимок и закрыть месяц').click();
  await expect(dialog).toContainText('Снимок плана создан. Месяц закрыт.');
  await expect(dialog).toContainText('Закрытие месяца · Декабрь 2026');
  await expect(dialog.getByRole('button', { name: 'Запланировать операцию на следующий месяц' })).toBeVisible();
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/month-close.png', fullPage: true });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});
