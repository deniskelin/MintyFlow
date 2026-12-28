import { goToSection, addOperation, button, expect, test } from './fixtures.mjs';

test('creates a plan snapshot and explains forecast changes', async ({ page, user, portfolio }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const account = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Поездка',
    kind: 'EXPENSE',
    amount: '10000',
    date: '2027-06-15',
    accountId: account.id,
  });
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await goToSection(page, 'Прогноз');
  await button(page, 'Снимки плана').click();
  const dialog = page.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Снимков пока нет');
  await dialog.getByLabel('Название снимка').fill('Начало');
  await button(page, 'Создать снимок').click();
  await expect(dialog).toContainText('Начало');
  await expect(dialog).toContainText('Снимок на 12 дек. 2026 г.');
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/snapshots-list.png', fullPage: true });

  await addOperation(user.api, portfolio.id, {
    name: 'Такси',
    kind: 'EXPENSE',
    amount: '5000',
    date: '2027-06-20',
    accountId: account.id,
  });
  await dialog.getByRole('button', { name: 'Сравнить', exact: true }).click();
  await expect(dialog).toContainText('Что изменилось');
  await expect(dialog).toContainText('Добавлено в план: Такси');
  await expect(dialog).toContainText('−5 000 ₽');
  await expect(dialog).toContainText('Свободные деньги на конец периода');
  await expect(dialog.locator('.snapshot-table tbody tr').first()).toContainText('декабрь 2026');
  await dialog.getByLabel('Период сравнения').selectOption('24');
  await expect(dialog.locator('.snapshot-table tbody tr')).toHaveCount(24);
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/snapshots-compare.png', fullPage: true });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});
