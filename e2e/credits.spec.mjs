import {
  goToSection,
  getPortfolio,
  addAccount,
  addTransfer,
  apiPost,
  button,
  expect,
  fill,
  fillDate,
  test,
} from './fixtures.mjs';

test('plans a credit card draw and reconciles the statement', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await expect(page.getByRole('dialog')).toContainText('Обязательный платёж и округление');
  await fillDate(page, 'start', '2027-01-01');
  await button(page, 'Добавить срок').click();
  await fillDate(page, 'due0', '2027-01-11');
  await fill(page, 'bill0', '260000');
  await page.locator('.credit-form summary').filter({ hasText: 'Погашение задолженности' }).click();
  await page.locator('select[name=planning]').selectOption('AUTO');
  await page.locator('select[name=source]').selectOption({ label: 'Зарплатный' });
  await page.locator('.credit-form summary').filter({ hasText: 'Лимит снятий' }).click();
  await fill(page, 'cap', '40000');
  await fill(page, 'feeRate', '3');
  await button(page, 'Проверить изменения').click();
  await expect(page.locator('.card-impact')).toContainText('11.01.2027');
  await button(page, 'Вернуться к условиям').click();
  await expect(page.locator('input[name=cap]')).toHaveValue(/40\s?000/);
  await button(page, 'Проверить изменения').click();
  await button(page, 'Применить').click();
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

test('configures calendar terms and groups operations by the closing day', async ({ page, portfolio, user }) => {
  const card = portfolio.account('Кредитка 1');
  const debit = portfolio.account('Зарплатный');
  expect(card).toBeTruthy();
  expect(debit).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await fillDate(page, 'start', '2026-12-01');
  await page.locator('input[name=mode][value=CALENDAR]').check();
  await fill(page, 'closingDay', '18');
  await fill(page, 'paymentDay', '11');
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await page.locator('.credit-form summary').filter({ hasText: 'Погашение задолженности' }).click();
  await page.locator('select[name=planning]').selectOption('ONLY');
  await button(page, 'Проверить изменения').click();
  await button(page, 'Применить').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await expect(page.locator('.cards')).toContainText('11.01.2027');
  await addTransfer(user.api, {
    from: card.id,
    to: debit.id,
    amount: '1000',
    date: '2026-12-18',
    transfer: 'WITHDRAW',
    done: true,
  });
  await page.reload();
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await expect(page.locator('.cards')).toContainText('11.02.2027');
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await expect(page.locator('input[name=mode][value=CALENDAR]')).toBeChecked();
  await expect(page.locator('input[name=closingDay]')).toHaveValue('18');
  await expect(page.locator('input[name=paymentDay]')).toHaveValue('11');
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
});

test('configures minimum payment, manual obligations and paid withdrawal tier', async ({
  page,
  portfolio,
  user,
}) => {
  const card = portfolio.account('Кредитка 1');
  const debit = portfolio.account('Зарплатный');
  expect(card).toBeTruthy();
  expect(debit).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await fillDate(page, 'start', '2026-12-01');
  await page.locator('input[name=mode][value=CALENDAR]').check();
  await fill(page, 'closingDay', '18');
  await fill(page, 'paymentDay', '11');
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await page.locator('.credit-form summary').filter({ hasText: 'Погашение задолженности' }).click();
  await page.locator('select[name=planning]').selectOption('ONLY');
  await page.locator('.credit-form summary').filter({ hasText: 'Обязательный платёж и округление' }).click();
  await fill(page, 'rate', '1');
  await fill(page, 'minimum', '5000');
  await page.locator('.credit-form summary').filter({ hasText: 'Дополнительные условия' }).click();
  await page.getByLabel('Ограничить долю долга').check();
  await page.getByLabel('Округлять платёж вверх').check();
  await fill(page, 'minimumCap', '8');
  await fill(page, 'minimumStep', '100');
  await fill(page, 'leadDays', '1');
  await page.locator('.credit-form summary').filter({ hasText: 'Обязательства из выписки' }).click();
  await button(page, 'Добавить срок').click();
  await fillDate(page, 'due0', '2027-01-11');
  await fill(page, 'bill0', '322000');
  await fill(page, 'min0', '5500');
  await button(page, 'Добавить срок').click();
  await fillDate(page, 'due1', '2027-02-11');
  await fill(page, 'bill1', '219000');
  await fill(page, 'min1', '5000');
  await page.locator('.credit-form summary').filter({ hasText: 'Лимит снятий и комиссия' }).click();
  await fill(page, 'cap', '200000');
  await fill(page, 'paidCap', '100000');
  await page.locator('select[name=period]').selectOption('MONTH_DAY');
  await fill(page, 'monthDay', '18');
  await page.locator('input[name=applies][value=TRANSFER]').check();
  await button(page, 'Проверить изменения').click();
  await button(page, 'Применить').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await expect(page.locator('.cards')).toContainText('11.01.2027');
  await expect(page.locator('.cards')).toContainText('11.02.2027');
  await expect(page.locator('.cards')).toContainText('Платная ступень');
  await addTransfer(user.api, {
    from: debit.id,
    to: card.id,
    amount: '5500',
    date: '2026-12-12',
    transfer: 'REPAY',
    done: true,
  });
  await page.reload();
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await expect(page.locator('.cards')).toContainText('Минимум выполнен, льгота не сохранена');
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await expect(page.locator('input[name=mode][value=CALENDAR]')).toBeChecked();
  await expect(page.locator('select[name=period]')).toHaveValue('MONTH_DAY');
  await expect(page.locator('input[name=monthDay]')).toHaveValue('18');
  await expect(page.locator('input[name=leadDays]')).toHaveValue('1');
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
});

test('reconciles several obligations and spends by remaining balance', async ({ page, portfolio, user }) => {
  const card = portfolio.account('Кредитка 1');
  expect(card).toBeTruthy();
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/credit/${card.id}`, {
    planning: 'ONLY',
    start: '2026-12-01',
    mode: 'CALENDAR',
    closingDay: 18,
    paymentDay: 11,
    eligible: ['PURCHASE'],
    manual: [
      { due: '2027-01-11', amount: '15000000', minimum: '500000' },
      { due: '2027-02-11', amount: '9000000', minimum: '500000' },
    ],
    revision: 0,
  });
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Сверить с банком').click();
  await expect(page.locator('input[name="billGrace0"]')).toHaveValue(/150\s?000/);
  await expect(page.locator('input[name="billGrace1"]')).toHaveValue(/90\s?000/);
  await fill(page, 'billGrace1', '80000');
  await button(page, 'Сравнить с прогнозом').click();
  await expect(page.getByRole('dialog')).toContainText('90 000 ₽ → 80 000 ₽');
  await button(page, 'Подтвердить сверку').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await expect(page.locator('.cards')).toContainText('150 000 ₽');
  await expect(page.locator('.cards')).toContainText('80 000 ₽');
  await button(page, 'Указать остаток').click();
  await expect(page.locator('input[name="balanceAvailable"]')).toBeVisible();
  await fill(page, 'balanceAvailable', '236000');
  await fillDate(page, 'balanceDate', '2026-12-12');
  await button(page, 'Сравнить с прогнозом').click();
  await expect(page.getByRole('dialog')).toContainText('240 000 ₽');
  await expect(page.getByRole('dialog')).toContainText('236 000 ₽');
  await button(page, 'Создать операцию').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await expect(page.locator('.cards')).toContainText('236 000 ₽');
  await goToSection(page, 'Операции');
  await expect(page.locator('main')).toContainText('4 000 ₽');
});

test('configures recurring card transfer rule and keeps it after reopening', async ({ page, portfolio }) => {
  const card = portfolio.account('Кредитка 1');
  const debit = portfolio.account('Зарплатный');
  expect(card).toBeTruthy();
  expect(debit).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await fillDate(page, 'start', '2026-12-01');
  await page.locator('input[name=mode][value=CALENDAR]').check();
  await fill(page, 'closingDay', '18');
  await fill(page, 'paymentDay', '11');
  await page.locator('.credit-form summary').filter({ hasText: 'Погашение задолженности' }).click();
  await page.locator('select[name=planning]').selectOption('ONLY');
  await page.locator('.credit-form summary').filter({ hasText: 'Повторяемое снятие' }).click();
  await page.getByLabel('Снимать по правилу карты').check();
  await page.locator('select[name=recurringDestination]').selectOption(debit.id);
  await fill(page, 'recurringDay', '18');
  await button(page, 'Проверить изменения').click();
  await button(page, 'Применить').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  if (!(await button(page, 'Условия счёта').isVisible()))
    await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Условия счёта').click();
  await page.locator('.credit-form summary').filter({ hasText: 'Повторяемое снятие' }).click();
  await expect(page.getByLabel('Снимать по правилу карты')).toBeChecked();
  await expect(page.locator('select[name=recurringDestination]')).toHaveValue(debit.id);
  await expect(page.locator('input[name=recurringDay]')).toHaveValue('18');
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
});

test('saves an independent zero interest allowance without changing the commission allowance', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  const open = async () => {
    const actions = page.locator('.cards').first().getByText('Действия', { exact: true });
    if ((await actions.count()) && !(await button(page, 'Условия счёта').isVisible())) await actions.click();
    await button(page, 'Условия счёта').click();
  };
  await open();
  await page.locator('input[name=mode][value=EACH]').check();
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await page.locator('.credit-form summary').filter({ hasText: 'Погашение задолженности' }).click();
  await page.locator('select[name=planning]').selectOption('ONLY');
  const expand = async () =>
    page.locator('.credit-form summary').filter({ hasText: 'Лимит снятия без процентов' }).click();
  await expand();
  await page.getByLabel('Условия лимита').selectOption('CUSTOM');
  await fill(page, 'interestCap', '0');
  await page.locator('select[name=interestPeriod]').selectOption('YEAR');
  await page.locator('.credit-form summary').filter({ hasText: 'Лимит снятий и комиссия' }).click();
  await fill(page, 'cap', '40000');
  await button(page, 'Проверить изменения').click();
  await button(page, 'Применить').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await open();
  await expand();
  await expect(page.locator('input[name=mode][value=EACH]')).toBeChecked();
  await expect(page.getByLabel('Условия лимита')).toHaveValue('CUSTOM');
  await expect(page.locator('select[name=interestPeriod]')).toHaveValue('YEAR');
  await expect(page.locator('input[name=interestCap]')).toHaveValue(/^0([,.]00)?$/);
  await expect(page.locator('input[name=cap]')).toHaveValue(/^40\s?000([,.]00)?$/);
});

test('shows a card heading alone and groups it with loans when present', async ({ page, portfolio, user }) => {
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  const section = page.locator('.sheet.cards');
  const heading = (name, level) => section.getByRole('heading', { name, level, exact: true });
  await expect(heading('Кредитные карты', 2)).toBeVisible();
  await expect(section.getByRole('heading')).toHaveCount(1);
  await addAccount(user.api, portfolio.id, { name: 'Заём другу', base: 'RECEIVABLE', balance: '10000' });
  await page.reload();
  await goToSection(page, 'Счета');
  await page.locator('#tab-credits').click();
  await expect(heading('Кредиты и долги', 2)).toBeVisible();
  await expect(heading('Кредитные карты', 3)).toBeVisible();
  await expect(section).toContainText('Заём другу');
});

test('opens terms from the account and previews changes without committing them', async ({
  page,
  portfolio,
  user,
}) => {
  await page.goto('/');
  await goToSection(page, 'Счета');
  const row = page.locator('.accounts button.account-row').filter({ hasText: 'Кредитка 1' });
  await expect(page.locator('.terms-summary')).toHaveCount(0);
  await row.locator('..').locator('.account-config').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Условия кредитной карты')).toBeVisible();
  await dialog.getByRole('button', { name: /Кредитный лимит/ }).click();
  await fill(page, 'accountLimit', '550000');
  await button(page, 'Проверить изменения').click();
  await expect(dialog).toContainText('500 000 ₽ → 550 000 ₽');
  const saved = async () =>
    (await getPortfolio(user.api, portfolio.id)).accounts.find((a) => a.id === portfolio.account('Кредитка 1').id);
  expect((await saved()).limit).toBe('50000000');
  await button(page, 'Применить').click();
  await expect(dialog).toHaveCount(0);
  expect((await saved()).limit).toBe('55000000');
  await row.locator('..').locator('.account-config').click();
  await dialog.getByRole('button', { name: /Льготный период/ }).click();
  await dialog.locator('input[name=mode][value=CYCLE]').check();
  await fill(page, 'cycle', '30');
  await fill(page, 'grace', '20');
  await expect(dialog.locator('.card-example').first()).toContainText('19.01.2027');
  await dialog.locator('summary').filter({ hasText: 'Погашение задолженности' }).click();
  await page.locator('select[name=planning]').selectOption('ONLY');
  await button(page, 'Проверить изменения').click();
  await button(page, 'Применить').click();
  await expect(dialog).toHaveCount(0);
  await page.locator('#tab-credits').click();
  await page.locator('.terms-summary summary').click();
  await expect(page.locator('.terms-summary')).toContainText('Цикл 30 дн. + 20 дн.');
  await page.locator('#tab-accounts').click();
  await row.locator('..').locator('.account-config').click();
  await expect(dialog).toContainText('Цикл 30 дн. + 20 дн.');
});

test('account settings keep the same centered dialog across sections', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  const dialog = page.getByRole('dialog');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page
      .locator('.accounts button.account-row')
      .filter({ hasText: 'Кредитка 1' })
      .locator('..')
      .locator('.account-config')
      .click();
    const menu = await dialog.boundingBox();
    for (const name of [/Кредитный лимит/, /Прогнозирование/, /Правила учёта/, /Льготный период/]) {
      await dialog.getByRole('button', { name }).click();
      const box = await dialog.boundingBox();
      expect(box.x).toBe(menu.x);
      expect(Math.abs(box.y + box.height / 2 - page.viewportSize().height / 2)).toBeLessThan(2);
      expect(box.width).toBe(menu.width);
      await dialog.getByRole('button', { name: /^←/ }).click();
    }
    await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  }
});

test('changing only a limit never creates card terms or bills', async ({ page, user, portfolio }) => {
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page
    .locator('.accounts button.account-row')
    .filter({ hasText: 'Кредитка 1' })
    .locator('..')
    .locator('.account-config')
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Кредитный лимит/ })
    .click();
  await fill(page, 'accountLimit', '510000');
  await button(page, 'Проверить изменения').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Срок не указан');
  await button(page, 'Применить').click();
  await expect(dialog).toHaveCount(0);
  const saved = await getPortfolio(user.api, portfolio.id);
  const id = portfolio.account('Кредитка 1').id;
  expect(saved.accounts.find((a) => a.id === id)).toMatchObject({ limit: '51000000', credit: null });
  expect(saved.credits.some((r) => r.id === id)).toBe(false);
});
