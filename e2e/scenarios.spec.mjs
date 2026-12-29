import {
  goToSection,
  addAccount,
  addOperation,
  apiGet,
  button,
  createPortfolio,
  expect,
  test,
} from './fixtures.mjs';

test('previews a delayed income template, shows the first new gap and saves a separate scenario', async ({
  page,
  user,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00'));
  const stress = await createPortfolio(user.api, { name: 'Стресс-план' });
  const account = await addAccount(user.api, stress.id, {
    name: 'Основной',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '12000',
  });
  await addOperation(user.api, stress.id, {
    name: 'Зарплата',
    kind: 'INCOME',
    amount: '40000',
    date: '2026-12-10',
    accountId: account.id,
  });
  await addOperation(user.api, stress.id, {
    name: 'Аренда',
    kind: 'EXPENSE',
    amount: '25000',
    date: '2026-12-12',
    accountId: account.id,
  });
  const historyBefore = await apiGet(user.api, `/api/portfolios/${stress.id}/operations/history`);
  const planBefore = historyBefore.map((row) => [row.name, row.due, row.amount, row.cancelled]);
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await goToSection(page, 'Прогноз');
  await button(page, 'Сценарии').click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /Задержка поступления/ }).click();
  await expect(dialog).toContainText('Параметры шаблона');
  await dialog.getByLabel('7 дней', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Показать предпросмотр', exact: true }).click();
  await expect(dialog).toContainText('Затронутые операции');
  await expect(dialog).toContainText('Зарплата');
  await expect(dialog).toContainText('Перенос даты');
  await expect(dialog).toContainText('10 дек. 2026 г. → 17 дек. 2026 г.');
  await expect(dialog).toContainText('Новый разрыв');
  await expect(dialog).toContainText('12 дек. 2026 г.');
  await expect(dialog).toContainText('13 000 ₽');
  await expect(dialog).toContainText('Аренда');
  await expect(dialog).toContainText('17 дек. 2026 г.');
  await expect(dialog).toContainText('27 000 ₽');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  const bounds = await dialog.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: rect.width, scrollWidth: node.scrollWidth };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(390);
  expect(bounds.scrollWidth).toBeLessThanOrEqual(Math.ceil(bounds.width) + 1);
  expect(await apiGet(user.api, `/api/portfolios/${stress.id}/scenarios`)).toHaveLength(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(button(page, 'Сценарии')).toBeFocused();
  expect(await apiGet(user.api, `/api/portfolios/${stress.id}/scenarios`)).toHaveLength(0);
  const historyAfterClose = await apiGet(user.api, `/api/portfolios/${stress.id}/operations/history`);
  expect(historyAfterClose.map((row) => [row.name, row.due, row.amount, row.cancelled])).toEqual(planBefore);

  await button(page, 'Сценарии').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /Задержка поступления/ }).click();
  await dialog.getByLabel('7 дней', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Показать предпросмотр', exact: true }).click();
  await expect(dialog).toContainText('Новый разрыв');
  await dialog.getByRole('button', { name: 'Сбросить', exact: true }).click();
  await expect(dialog).not.toContainText('Затронутые операции');
  await expect(dialog).not.toContainText('Новый разрыв');
  expect(await apiGet(user.api, `/api/portfolios/${stress.id}/scenarios`)).toHaveLength(0);

  await dialog.getByRole('button', { name: 'Показать предпросмотр', exact: true }).click();
  await expect(dialog).toContainText('Новый разрыв');
  await dialog.getByLabel('Название сценария', { exact: true }).fill('Задержка зарплаты');
  await dialog.getByRole('button', { name: 'Сохранить сценарий', exact: true }).click();
  await expect(dialog).toContainText('Задержка зарплаты');
  await expect(dialog).toContainText('Новый разрыв');
  await expect(dialog.locator('.scenario-table tbody tr')).toHaveCount(12);
  const scenarios = await apiGet(user.api, `/api/portfolios/${stress.id}/scenarios`);
  expect(scenarios).toHaveLength(1);
  expect(scenarios[0].name).toBe('Задержка зарплаты');
  const historyAfter = await apiGet(user.api, `/api/portfolios/${stress.id}/operations/history`);
  expect(historyAfter.map((row) => [row.name, row.due, row.amount, row.cancelled])).toEqual(planBefore);

  await dialog.getByRole('button', { name: 'Открыть день в календаре', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByLabel('Представление', { exact: true })).toHaveValue('day');
  await expect(page.locator('.cal-panel').getByRole('heading', { name: '12 декабря' })).toBeVisible();
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/scenario-template-day.png', fullPage: true });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});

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
  await goToSection(page, 'Портфели');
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
