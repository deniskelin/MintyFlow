import { goToSection, addAccount, button, expect, fill, fillDate, test } from './fixtures.mjs';

test('plans a credit card draw and reconciles the statement', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await fillDate(page, 'start', '2027-01-01');
  await fillDate(page, 'due0', '2027-01-11');
  await fill(page, 'bill0', '260000');
  await page.locator('select[name=source]').selectOption({ label: 'Зарплатный' });
  await page.locator('.credit-form summary').filter({ hasText: 'Лимит снятий' }).click();
  await fill(page, 'cap', '40000');
  await fill(page, 'feeRate', '3');
  await button(page, 'Сохранить').click();
  await button(page, 'Связать со снятием').click();
  await page.getByLabel('Связанное погашение').selectOption({ label: '11.01.2027 · 260\u00a0000 ₽' });
  await fill(page, 'value', '100000');
  await button(page, 'Сохранить').click();
  await expect(page.locator('.cards')).toContainText('18.01.2027');
  await expect(page.locator('.cards')).toContainText('1 800 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/cards.png' });
  await button(page, 'Сверить с банком').click();
  await fill(page, 'free', '35000');
  await fill(page, 'interest', '125');
  await button(page, 'Сравнить с прогнозом').click();
  await expect(page.getByRole('dialog')).toContainText('40 000 ₽ → 35 000 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/statement.png' });
  await button(page, 'Подтвердить сверку').click();
  await expect(page.locator('.cards')).toContainText('История сверок (1)');
  await expect(page.locator('.cards')).toContainText('Оценка процентов · 125 ₽');
});

test('saves an independent zero interest allowance without changing the commission allowance', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  const open = async () => {
    const actions = page.locator('.cards').first().getByText('Действия', { exact: true });
    if ((await actions.count()) && !(await button(page, 'Условия счёта').isVisible())) await actions.click();
    await button(page, 'Условия счёта').click();
  };
  await open();
  await page.locator('select[name=mode]').selectOption('EACH');
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await page.locator('select[name=planning]').selectOption('ONLY');
  const expand = async () =>
    page.locator('.credit-form summary').filter({ hasText: 'Лимит снятия без процентов' }).click();
  await expand();
  await page.getByLabel('Условия лимита').selectOption('CUSTOM');
  await fill(page, 'interestCap', '0');
  await page.locator('select[name=interestPeriod]').selectOption('YEAR');
  await page.locator('.credit-form summary').filter({ hasText: 'Лимит снятий и комиссия' }).click();
  await fill(page, 'cap', '40000');
  await button(page, 'Сохранить').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await open();
  await expand();
  await expect(page.locator('select[name=mode]')).toHaveValue('EACH');
  await expect(page.getByLabel('Условия лимита')).toHaveValue('CUSTOM');
  await expect(page.locator('select[name=interestPeriod]')).toHaveValue('YEAR');
  await expect(page.locator('input[name=interestCap]')).toHaveValue(/^0([,.]00)?$/);
  await expect(page.locator('input[name=cap]')).toHaveValue(/^40\s?000([,.]00)?$/);
});

test('shows a card heading alone and groups it with loans when present', async ({ page, portfolio, user }) => {
  await page.goto('/');
  await goToSection(page, 'Счета');
  const section = page.locator('.sheet.cards');
  const heading = (name, level) => section.getByRole('heading', { name, level, exact: true });
  await expect(heading('Кредитные карты', 2)).toBeVisible();
  await expect(section.getByRole('heading')).toHaveCount(1);
  await addAccount(user.api, portfolio.id, { name: 'Заём другу', base: 'RECEIVABLE', balance: '10000' });
  await page.reload();
  await goToSection(page, 'Счета');
  await expect(heading('Кредиты и долги', 2)).toBeVisible();
  await expect(heading('Кредитные карты', 3)).toBeVisible();
  await expect(section).toContainText('Заём другу');
});
