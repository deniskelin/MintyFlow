import { goToSection, addOperation, button, expect, test } from './fixtures.mjs';

test('creates a scenario with added, edited and cancelled operations and compares it with the plan', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const account = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Покупка',
    kind: 'EXPENSE',
    amount: '30000',
    date: '2026-12-20',
    accountId: account.id,
  });
  await addOperation(user.api, portfolio.id, {
    name: 'Подписка',
    kind: 'EXPENSE',
    amount: '5000',
    date: '2026-12-15',
    accountId: account.id,
  });
  await page.goto('/');
  await goToSection(page, 'Счета');
  await goToSection(page, 'Прогноз');
  await button(page, 'Сценарии').click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Сценариев пока нет');
  await dialog.getByLabel('Название сценария').fill('Отпуск');
  await button(page, 'Создать сценарий').click();
  await expect(dialog).toContainText('Новый сценарий');

  await dialog.getByLabel('Название', { exact: true }).fill('Поездка');
  await dialog.getByLabel('Сумма, ₽', { exact: true }).fill('40000');
  await dialog.locator('.scenario-add-form input[type="date"]').fill('2026-12-22');
  await button(page, 'Добавить').click();
  await expect(dialog).toContainText('Расход · Поездка');

  const purchase = dialog.locator('.scenario-base-row').filter({ hasText: 'Покупка' });
  await purchase.getByRole('combobox').selectOption('EDIT');
  await purchase.getByLabel('Новый остаток, ₽: Покупка').fill('20000');
  const subscription = dialog.locator('.scenario-base-row').filter({ hasText: 'Подписка' });
  await subscription.getByRole('combobox').selectOption('CANCEL');

  await button(page, 'Сохранить и сравнить').click();
  await expect(dialog).toContainText('Что изменилось');
  await expect(dialog).toContainText('Добавлено в план: Поездка');
  await expect(dialog).toContainText('Изменено в плане: Покупка');
  await expect(dialog).toContainText('Отменено в плане: Подписка');
  await expect(dialog).toContainText('Свободные деньги на конец периода');
  await expect(dialog).toContainText('−25 000 ₽');
  await expect(dialog.locator('.scenario-table tbody tr')).toHaveCount(12);
  await dialog.getByLabel('Период сравнения').selectOption('24');
  await expect(dialog.locator('.scenario-table tbody tr')).toHaveCount(24);
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/scenarios-compare.png', fullPage: true });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});
