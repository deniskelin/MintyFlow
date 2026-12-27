import { test, expect, addAccount, getPortfolio, fill, fillDate, goToSection } from './fixtures.mjs';

async function settings(page) {
  await page.goto('/');
  await goToSection(page, 'Счета');
  const dialog = page.locator('dialog[open]').last();
  return {
    dialog,
    open: (name) => page.locator('.account-line').filter({ hasText: name }).locator('.account-config').click(),
    action: (name) => dialog.getByRole('button', { name, exact: typeof name === 'string' }).click(),
  };
}

test('returning to rules retains the draft and restores focus; forecast is saved separately', async ({
  page,
  portfolio,
  user,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { open, dialog, action } = await settings(page);
  await open('Зарплатный');
  await action(/Правила учёта/);
  await expect(dialog).toHaveAccessibleName('Правила учёта');
  await expect(dialog).toContainText('Включено · по типу счёта');
  await expect(dialog).toContainText('Выключено · по типу счёта');
  const savings = dialog.locator('[name=savings]');
  await savings.selectOption('true');
  await fillDate(page, 'since', '2026-12-12');
  await action(/^←/);
  await expect(dialog.getByRole('button', { name: /Правила учёта/ })).toBeFocused();
  await action(/Правила учёта/);
  await expect(savings).toHaveValue('true');
  const confirmation = page.waitForEvent('dialog');
  page.once('dialog', (d) => d.dismiss());
  await page.keyboard.press('Escape');
  expect((await confirmation).type()).toBe('confirm');
  await action('Сохранить');
  await expect(dialog).toHaveCount(0);
  await open('Зарплатный');
  await action(/Прогнозирование/);
  await dialog.locator('[name=overdueIncome]').check();
  await action('Сохранить');
  await expect(dialog).toHaveCount(0);
  await open('Зарплатный');
  await fill(page, 'name', 'Новая карта');
  await action('Сохранить');
  await expect(dialog).toHaveCount(0);
  const saved = (await getPortfolio(user.api, portfolio.id)).accounts.find((a) => a.name === 'Новая карта');
  expect(saved.overdueIncome).toBe(true);
  expect(saved.rule.savings).toBe(true);
});

test('positive amount for debt matches a negative balance and switching sign requires confirmation', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  const { open, dialog, action } = await settings(page);
  await open('Кредитка 1');
  await action(/Исправить остаток/);
  await fill(page, 'actualBalance', '260000');
  await expect(dialog).toContainText('Остатки совпадают');
  await dialog.getByRole('combobox').selectOption('own');
  await expect(dialog).toContainText('+520 000 ₽');
  const submit = dialog.getByRole('button', { name: 'Внести корректировку' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Подтверждаю смену знака').check();
  await expect(submit).toBeEnabled();
  await fill(page, 'actualBalance', '200');
  await expect(submit).toBeDisabled();
});

test('each product keeps its own terms without posting illustrative amounts', async ({ page, portfolio, user }) => {
  for (const base of ['SAVINGS', 'DEPOSIT', 'BROKERAGE'])
    await addAccount(user.api, portfolio.id, { name: base, base, balance: '100000' });
  const { open, dialog, action } = await settings(page);
  for (const [name, title, base] of [
    ['Зарплатный', /Обслуживание карты/, 'DEBIT'],
    ['SAVINGS', /Ставка и начисление/, 'SAVINGS'],
    ['DEPOSIT', /Срок и проценты/, 'DEPOSIT'],
    ['BROKERAGE', /Оценка активов/, 'BROKERAGE'],
  ]) {
    await open(name);
    await action(title);
    if (base === 'DEBIT') {
      await fill(page, 'fee', '100');
      await expect(dialog).toContainText('1 200 ₽');
    } else if (base === 'BROKERAGE') {
      await fill(page, 'cost', '90000');
      await fill(page, 'market', '110000');
      await expect(dialog).toContainText('20 000 ₽');
    } else {
      await fill(page, 'annual', '12');
      if (base === 'DEPOSIT') {
        await fillDate(page, 'maturity', '2028-01-01');
        await dialog.locator('[name=renew]').check();
      }
      await dialog.locator('[name=compound]').check();
      await expect(dialog).toContainText('365 дней');
    }
    await action('Сохранить');
    await expect(dialog).toHaveCount(0);
    const found = (await getPortfolio(user.api, portfolio.id)).accounts.find((a) => a.name === name);
    expect(found.productTerms.base).toBe(base);
    expect(found.balance).toBe(base === 'DEBIT' ? '30000000' : '10000000');
    await open(name);
    await action(title);
    await expect(dialog.getByLabel('Удалить сохранённые условия')).toBeVisible();
    await action(/^←/);
    await action('Закрыть');
  }
});

test('account groups, credit choices and full-width controls fit a narrow phone', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 568 });
  const { open, dialog, action } = await settings(page);
  await open('Кредитка 1');
  await expect(
    dialog.getByRole('region', { name: 'Планирование' }).getByRole('button', { name: /Погашение задолженности/ }),
  ).toBeVisible();
  await action(/Правила учёта/);
  await expect(dialog.getByRole('heading', { name: 'Правила учёта' })).toHaveCSS('font-size', '20px');
  await expect(dialog.getByRole('radio', { name: 'Собственные средства и доступный лимит' })).toBeChecked();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await action(/^←/);
  await action(/Льготный период/);
  const interest = dialog.locator('summary').filter({ hasText: /^Проценты$/ });
  const width = await interest.evaluate((el) => el.parentElement.clientWidth);
  await interest.click({ position: { x: width - 8, y: 22 } });
  await expect(dialog.locator('input[name=annual]')).toBeVisible();
  const buttons = dialog.locator('.account-buttons button');
  await expect(buttons).toHaveCount(2);
  expect(
    await buttons.evaluateAll((nodes) =>
      nodes.every((el) => el.offsetWidth === el.parentElement.clientWidth && el.offsetHeight >= 44),
    ),
  ).toBe(true);
});
