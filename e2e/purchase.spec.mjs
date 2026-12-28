import {
  addAccount,
  addOperation,
  apiGet,
  apiPost,
  button,
  createPortfolio,
  expect,
  fill,
  getPortfolio,
  goToSection,
  test,
} from './fixtures.mjs';

test('purchase check finds the date after salary and creates a planned expense in that queue position', async ({
  page,
  user,
}) => {
  const portfolio = await createPortfolio(user.api, { name: 'Покупка', minimum: '5000' });
  const account = await addAccount(user.api, portfolio.id, {
    name: 'Дебет',
    base: 'DEBIT',
    opening: '2026-12-01',
    balance: '40000',
  });
  await addOperation(user.api, portfolio.id, {
    name: 'Аренда',
    kind: 'EXPENSE',
    amount: '25000',
    date: '2026-12-12',
    accountId: account.id,
  });
  const salary = await addOperation(user.api, portfolio.id, {
    name: 'Зарплата',
    kind: 'INCOME',
    amount: '50000',
    date: '2026-12-15',
    accountId: account.id,
  });
  await apiPost(user.api, '/api/portfolios/selection', { ids: [portfolio.id] });

  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await goToSection(page, 'Портфели');
  await goToSection(page, 'Прогноз');
  await page.getByLabel('Представление', { exact: true }).selectOption('list');
  const spending = page.locator('.spending');
  await expect(spending).toBeVisible();
  const toggle = button(spending, 'Проверить покупку');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const panel = spending.locator('.purchase-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('Цена, ₽')).toBeVisible();
  await expect(panel.getByLabel('Счёт списания')).toBeVisible();
  await expect(panel.getByLabel('Категория')).toBeVisible();
  await expect(panel.getByLabel('Конец периода')).toBeVisible();
  await fill(panel, 'purchasePrice', '30000');
  await button(panel, 'Проверить').click();
  const result = panel.locator('.purchase-result').first();
  await expect(result).toContainText('Ближайшая дата: 15.12.2026');
  await expect(result).toContainText('После поступления: Зарплата · 15.12.2026');
  await expect(result).toContainText('Остаток на счёте после покупки');
  await expect(result).toContainText('35 000 ₽');
  await expect(result).toContainText('Последующий минимум свободных денег');
  await expect(result).toContainText('Почему не раньше · 14.12.2026');
  await expect(result).toContainText('Ограничивающий платёж: Аренда · 25 000 ₽ · 12.12.2026');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(1440);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(result).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  let state = await apiGet(user.api, '/api/portfolios?date=2026-12-12&today=2026-12-12');
  let rows = state.portfolios.find((item) => item.id === portfolio.id).rows;
  expect(rows).toHaveLength(2);

  await button(result, 'Добавить в план').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Новая операция');
  await expect(dialog.locator('input[name="date"]')).toHaveValue('2026-12-15');
  await expect(dialog.locator('select[name="accountId"]')).toHaveValue(account.id);
  await expect(dialog.locator('input[name="amount"]')).toHaveValue('30 000');
  await button(dialog, 'Сохранить').click();
  await expect(dialog).toHaveCount(0);

  state = await apiGet(user.api, '/api/portfolios?date=2026-12-15&today=2026-12-12');
  const saved = state.portfolios.find((item) => item.id === portfolio.id);
  rows = saved.rows.filter((row) => row.date === '2026-12-15' && row.included);
  const salaryRow = rows.find((row) => row.id === salary.id);
  const purchaseRow = rows.find((row) => row.kind === 'EXPENSE' && row.amount === '3000000');
  expect(salaryRow).toBeTruthy();
  expect(purchaseRow).toMatchObject({
    actual: false,
    accountId: account.id,
    date: '2026-12-15',
  });
  expect(BigInt(purchaseRow.position)).toBeGreaterThan(BigInt(salaryRow.position));
  expect(rows.filter((row) => row.amount === '3000000')).toHaveLength(1);
  expect((await getPortfolio(user.api, portfolio.id)).rows.filter((row) => row.amount === '3000000')).toHaveLength(
    1,
  );
});
