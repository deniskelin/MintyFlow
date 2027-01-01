import { test, expect, addAccount, getPortfolio, fill, fillDate, button, apiPost } from './fixtures.mjs';
import {
  accountContent,
  openSettings,
  selectPanel,
  savePanel,
  backToAccounts,
  expectAccountPage,
} from './account-page.mjs';

async function accounts(page, portfolio) {
  await page.goto('/accounts/' + portfolio.id);
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
}

test('switching sections retains drafts and cancelling navigation keeps the editor open', async ({
  page,
  portfolio,
  user,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/banks', { name: 'Т-Банк' });
  await accounts(page, portfolio);
  await openSettings(page, 'Зарплатный');
  await selectPanel(page, 'rules');
  const content = accountContent(page);
  await expect(content).toContainText('Включено · по типу счёта');
  await expect(content).toContainText('Выключено · по типу счёта');
  const savings = content.locator('[name=savings]');
  await savings.selectOption('true');
  await fillDate(page, 'since', '2026-12-12');
  await selectPanel(page, 'forecast');
  await selectPanel(page, 'rules');
  await expect(savings).toHaveValue('true');
  await page.getByRole('tab', { name: 'Обзор', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Есть несохранённые изменения');
  await button(page, 'Остаться').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(savings).toHaveValue('true');
  await savePanel(page);
  await expect(savings).toBeVisible();
  await expect(savings).toHaveValue('true');
  await selectPanel(page, 'forecast');
  await content.locator('[name=overdueIncome]').check();
  await savePanel(page);
  await expect(content.locator('[name=overdueIncome]')).toBeChecked();
  await selectPanel(page, 'main');
  await fill(page, 'name', 'Новая карта');
  await content.locator('select[name=bankId]').selectOption({ label: 'Т-Банк' });
  await savePanel(page);
  await expect(content.locator('input[name=name]')).toHaveValue('Новая карта');
  await expect(content.locator('select[name=bankId] option:checked')).toHaveText('Т-Банк');
  await expect(page.locator('.account-page .portfolio-heading small')).toContainText('Т-Банк');
  await expectAccountPage(page, 'Новая карта', 'Настройки');
  await page.getByRole('tab', { name: 'Обзор', exact: true }).click();
  await expectAccountPage(page, 'Новая карта', 'Обзор');
  await expect(page.locator('.account-page .portfolio-heading small')).toContainText('Т-Банк');
  const saved = (await getPortfolio(user.api, portfolio.id)).accounts.find(
    (a) => a.id === portfolio.account('Зарплатный').id,
  );
  expect(saved.name).toBe('Новая карта');
  expect(saved.bank?.name).toBe('Т-Банк');
  expect(saved.overdueIncome).toBe(true);
  expect(saved.rule.savings).toBe(true);
});

test('browser back keeps an unsaved account draft until leaving is confirmed', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await accounts(page, portfolio);
  await openSettings(page, 'Зарплатный');
  await selectPanel(page, 'rules');
  const content = accountContent(page);
  const savings = content.locator('[name=savings]');
  await savings.selectOption('true');
  await page.goBack();
  await expect(page.getByRole('dialog')).toContainText('Есть несохранённые изменения');
  await button(page, 'Остаться').click();
  await expectAccountPage(page, 'Зарплатный', 'Настройки');
  await expect(savings).toHaveValue('true');
  await page.goBack();
  await expect(page.getByRole('dialog')).toContainText('Есть несохранённые изменения');
  await button(page, 'Продолжить').click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${portfolio.account('Зарплатный').id}/settings`);
  await expectAccountPage(page, 'Зарплатный', 'Настройки');
  await page.goBack();
  await expect(page.locator('.account-page')).toHaveCount(0);
  await expect(page.locator('#portfolio-accounts')).toBeVisible();
});

test('positive amount for debt matches a negative balance and switching sign requires confirmation', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await accounts(page, portfolio);
  const content = accountContent(page);
  await openSettings(page, 'Кредитка 1');
  await selectPanel(page, 'balance');
  await fill(page, 'actualBalance', '260000');
  await expect(content).toContainText('Остатки совпадают');
  await content.getByRole('combobox').selectOption('own');
  await expect(content).toContainText('+520 000 ₽');
  const submit = content.getByRole('button', { name: 'Внести корректировку' });
  await expect(submit).toBeDisabled();
  await content.getByLabel('Подтверждаю смену знака').check();
  await expect(submit).toBeEnabled();
  await fill(page, 'actualBalance', '200');
  await expect(submit).toBeDisabled();
});

test('each product keeps its own terms without posting illustrative amounts', async ({ page, portfolio, user }) => {
  for (const base of ['SAVINGS', 'DEPOSIT', 'BROKERAGE'])
    await addAccount(user.api, portfolio.id, { name: base, base, balance: '100000' });
  await accounts(page, portfolio);
  const content = accountContent(page);
  for (const [name, title, base] of [
    ['Зарплатный', /Обслуживание карты/, 'DEBIT'],
    ['SAVINGS', /Ставка и начисление/, 'SAVINGS'],
    ['DEPOSIT', /Срок и проценты/, 'DEPOSIT'],
    ['BROKERAGE', /Оценка активов/, 'BROKERAGE'],
  ]) {
    await openSettings(page, name);
    await selectPanel(page, 'product');
    await expect(content.locator('h2')).toHaveText(title);
    if (base === 'DEBIT') {
      await fill(page, 'fee', '100');
      await expect(content).toContainText('1 200 ₽');
    } else if (base === 'BROKERAGE') {
      await fill(page, 'cost', '90000');
      await fill(page, 'market', '110000');
      await expect(content).toContainText('20 000 ₽');
    } else {
      await fill(page, 'annual', '12');
      if (base === 'DEPOSIT') {
        await fillDate(page, 'maturity', '2028-01-01');
        await content.locator('[name=renew]').check();
      }
      await content.locator('[name=compound]').check();
      await expect(content).toContainText('365 дней');
    }
    await savePanel(page);
    await backToAccounts(page);
    const found = (await getPortfolio(user.api, portfolio.id)).accounts.find((a) => a.name === name);
    expect(found.productTerms.base).toBe(base);
    expect(found.balance).toBe(base === 'DEBIT' ? '30000000' : '10000000');
    await openSettings(page, name);
    await selectPanel(page, 'product');
    await expect(content.locator('h2')).toHaveText(title);
    await expect(content.getByLabel('Удалить сохранённые условия')).toBeVisible();
    await backToAccounts(page);
  }
});

test('credit choices and full-width controls fit a narrow phone', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 568 });
  await accounts(page, portfolio);
  await openSettings(page, 'Кредитка 1');
  const content = accountContent(page);
  await selectPanel(page, 'rules');
  await expect(content.locator('h2')).toHaveText('Правила учёта');
  await expect(content.getByRole('radio', { name: 'Собственные средства и доступный лимит' })).toBeChecked();
  expect(await content.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await button(page, 'К разделу').click();
  await expect(
    page.getByRole('region', { name: 'Планирование' }).getByRole('button', { name: 'Погашение задолженности' }),
  ).toBeVisible();
  await selectPanel(page, 'interest');
  await expect(content.locator('input[name=annual]')).toBeVisible();
  const buttons = content.locator('.account-buttons button');
  await expect(buttons).toHaveCount(2);
  expect(
    await buttons.evaluateAll((nodes) =>
      nodes.every((el) => el.offsetWidth === el.parentElement.clientWidth && el.offsetHeight >= 44),
    ),
  ).toBe(true);
});

test('loan and receivable settings show only actions for the selected account', async ({
  page,
  portfolio,
  user,
}) => {
  await addAccount(user.api, portfolio.id, { name: 'Ипотека', base: 'LOAN', balance: '-5000' });
  await addAccount(user.api, portfolio.id, { name: 'Заём другу', base: 'RECEIVABLE', balance: '10000' });
  await accounts(page, portfolio);
  const content = accountContent(page);
  await openSettings(page, 'Ипотека');
  await selectPanel(page, 'loan');
  await expect(button(content, 'График платежей')).toBeVisible();
  await expect(button(content, 'Получить возврат')).toHaveCount(0);
  await backToAccounts(page);
  await openSettings(page, 'Заём другу');
  await selectPanel(page, 'loan');
  await expect(button(content, 'Получить возврат')).toBeVisible();
  await expect(button(content, 'График платежей')).toHaveCount(0);
});
