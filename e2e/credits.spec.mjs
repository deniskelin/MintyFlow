import { URLSearchParams } from 'node:url';
import {
  accountContent,
  expectAccountPage,
  openSettings,
  selectPanel,
  savePanel,
  backToAccounts,
} from './account-page.mjs';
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
  openPortfolioById,
  test,
} from './fixtures.mjs';

async function openCredits(page, portfolio) {
  await openPortfolioById(page, portfolio.id);
  await page.locator('#tab-credits').click();
}

async function openCardTerms(page) {
  const actions = page.locator('.cards').first().locator('details.entity-actions');
  await expect(actions).toBeVisible();
  if (!(await actions.evaluate((element) => element.open))) await actions.locator('summary').click();
  await button(actions, 'Условия счёта').click();
  await expectAccountPage(page, 'Кредитка 1', 'Настройки');
  await expect(accountContent(page).locator('h2')).toHaveText('Льготный период');
}

async function applyAndReturnToCards(page) {
  const sectionPath = new URL(page.url()).pathname;
  await savePanel(page, 'Применить');
  await expect(page).toHaveURL((url) => url.pathname === sectionPath && url.search === '');
  await backToAccounts(page);
  await page.locator('#tab-credits').click();
}

test('plans a credit card draw and reconciles the statement', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await openCredits(page, portfolio);
  await openCardTerms(page);
  await expect(page.locator('nav [data-panel=minimum]')).toHaveText('Обязательный платёж и округление');
  await fillDate(page, 'start', '2027-01-01');
  await button(page, 'Добавить срок').click();
  await fillDate(page, 'due0', '2027-01-11');
  await fill(page, 'bill0', '260000');
  await selectPanel(page, 'planning');
  await page.locator('select[name=planning]').selectOption('AUTO');
  await page.locator('select[name=source]').selectOption({ label: 'Зарплатный' });
  await selectPanel(page, 'fees');
  await fill(page, 'cap', '40000');
  await fill(page, 'feeRate', '3');
  await button(page, 'Проверить изменения').click();
  await expect(page.locator('.card-impact')).toContainText('11.01.2027');
  await button(page, 'Вернуться к условиям').click();
  await expect(page.locator('input[name=cap]')).toHaveValue(/40\s?000/);
  await button(page, 'Проверить изменения').click();
  await applyAndReturnToCards(page);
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
  await openCredits(page, portfolio);
  await openCardTerms(page);
  await fillDate(page, 'start', '2026-12-01');
  await page.locator('input[name=mode][value=CALENDAR]').check();
  await fill(page, 'closingDay', '18');
  await fill(page, 'paymentDay', '11');
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await selectPanel(page, 'planning');
  await page.locator('select[name=planning]').selectOption('ONLY');
  await button(page, 'Проверить изменения').click();
  await applyAndReturnToCards(page);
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
  await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeVisible();
  await page.locator('#tab-credits').click();
  await expect(page.locator('.cards')).toContainText('11.02.2027');
  await openCardTerms(page);
  await expect(page.locator('input[name=mode][value=CALENDAR]')).toBeChecked();
  await expect(page.locator('input[name=closingDay]')).toHaveValue('18');
  await expect(page.locator('input[name=paymentDay]')).toHaveValue('11');
  await backToAccounts(page);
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
  await openCredits(page, portfolio);
  await openCardTerms(page);
  await fillDate(page, 'start', '2026-12-01');
  await page.locator('input[name=mode][value=CALENDAR]').check();
  await fill(page, 'closingDay', '18');
  await fill(page, 'paymentDay', '11');
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await selectPanel(page, 'planning');
  await page.locator('select[name=planning]').selectOption('ONLY');
  await selectPanel(page, 'minimum');
  await fill(page, 'rate', '1');
  await fill(page, 'minimum', '5000');
  await page.locator('.credit-form summary').filter({ hasText: 'Дополнительные условия' }).click();
  await page.getByLabel('Ограничить долю долга').check();
  await page.getByLabel('Округлять платёж вверх').check();
  await fill(page, 'minimumCap', '8');
  await fill(page, 'minimumStep', '100');
  await selectPanel(page, 'planning');
  await fill(page, 'leadDays', '1');
  await selectPanel(page, 'grace');
  await page.locator('.credit-form summary').filter({ hasText: 'Обязательства из выписки' }).click();
  await button(page, 'Добавить срок').click();
  await fillDate(page, 'due0', '2027-01-11');
  await fill(page, 'bill0', '322000');
  await fill(page, 'min0', '5500');
  await button(page, 'Добавить срок').click();
  await fillDate(page, 'due1', '2027-02-11');
  await fill(page, 'bill1', '219000');
  await fill(page, 'min1', '5000');
  await selectPanel(page, 'fees');
  await fill(page, 'cap', '200000');
  await fill(page, 'paidCap', '100000');
  await page.locator('select[name=period]').selectOption('MONTH_DAY');
  await fill(page, 'monthDay', '18');
  await page.locator('input[name=applies][value=TRANSFER]').check();
  await button(page, 'Проверить изменения').click();
  await applyAndReturnToCards(page);
  await expect(page.locator('.cards')).toContainText('11.01.2027');
  await expect(page.locator('.cards')).toContainText('11.02.2027');
  await expect(page.locator('.cards')).toContainText('Платная ступень');
  await openCardTerms(page);
  await selectPanel(page, 'minimum');
  await expect(page.locator('input[name=minimum]')).toHaveValue(/5\s?000/);
  await expect(page.locator('input[name=minimumCap]')).toHaveValue('8');
  await expect(page.locator('input[name=minimumStep]')).toHaveValue('100');
  await selectPanel(page, 'planning');
  await expect(page.locator('input[name=leadDays]')).toHaveValue('1');
  await selectPanel(page, 'fees');
  await expect(page.locator('select[name=period]')).toHaveValue('MONTH_DAY');
  await expect(page.locator('input[name=monthDay]')).toHaveValue('18');
  await backToAccounts(page);
  await page.locator('#tab-credits').click();
  await addTransfer(user.api, {
    from: debit.id,
    to: card.id,
    amount: '5500',
    date: '2026-12-12',
    transfer: 'REPAY',
    done: true,
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeVisible();
  await page.locator('#tab-credits').click();
  await expect(page.locator('.cards')).toContainText('Минимум выполнен, льгота не сохранена');
  await openCardTerms(page);
  await expect(page.locator('input[name=mode][value=CALENDAR]')).toBeChecked();
  await selectPanel(page, 'fees');
  await expect(page.locator('select[name=period]')).toHaveValue('MONTH_DAY');
  await expect(page.locator('input[name=monthDay]')).toHaveValue('18');
  await selectPanel(page, 'planning');
  await expect(page.locator('input[name=leadDays]')).toHaveValue('1');
  await backToAccounts(page);
});

test('reconciles several obligations and spends by remaining balance', async ({ page, portfolio, user }) => {
  const card = portfolio.account('Кредитка 1');
  expect(card).toBeTruthy();
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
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
  await openCredits(page, portfolio);
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await button(page, 'Сверить с банком').click();
  await expect(page.locator('input[name="billGrace0"]')).toHaveValue(/150\s?000/);
  await expect(page.locator('input[name="billGrace1"]')).toHaveValue(/90\s?000/);
  const termBounds = await page
    .locator('.credit-pair')
    .first()
    .evaluate((pair) => {
      const labels = [...pair.querySelectorAll('.credit-pair-fields > label')];
      return {
        labels: labels.map((label) => {
          const box = label.getBoundingClientRect();
          const input = label.querySelector('input').getBoundingClientRect();
          return {
            left: box.left,
            right: box.right,
            top: box.top,
            bottom: box.bottom,
            inputLeft: input.left,
            inputRight: input.right,
          };
        }),
        formula: pair.getBoundingClientRect(),
      };
    });
  expect(termBounds.labels).toHaveLength(3);
  for (const [index, label] of termBounds.labels.entries()) {
    expect(label.inputLeft, `поле ${index} выходит за левый край`).toBeGreaterThanOrEqual(label.left - 1);
    expect(label.inputRight, `поле ${index} выходит за правый край`).toBeLessThanOrEqual(label.right + 1);
    expect(label.left, `поле ${index} выходит за левый край формы`).toBeGreaterThanOrEqual(
      termBounds.formula.left - 1,
    );
    expect(label.right, `поле ${index} выходит за правый край формы`).toBeLessThanOrEqual(
      termBounds.formula.right + 1,
    );
    if (index === 0) continue;
    expect(label.top, `поле ${index} наезжает на предыдущее`).toBeGreaterThanOrEqual(
      termBounds.labels[index - 1].bottom - 1,
    );
  }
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
  await openCredits(page, portfolio);
  await openCardTerms(page);
  await fillDate(page, 'start', '2026-12-01');
  await page.locator('input[name=mode][value=CALENDAR]').check();
  await fill(page, 'closingDay', '18');
  await fill(page, 'paymentDay', '11');
  await selectPanel(page, 'planning');
  await page.locator('select[name=planning]').selectOption('ONLY');
  await selectPanel(page, 'recurring');
  await page.getByLabel('Снимать по правилу карты').check();
  await page.locator('select[name=recurringDestination]').selectOption(debit.id);
  await fill(page, 'recurringDay', '18');
  await button(page, 'Проверить изменения').click();
  await applyAndReturnToCards(page);
  await openCardTerms(page);
  await selectPanel(page, 'recurring');
  await expect(page.getByLabel('Снимать по правилу карты')).toBeChecked();
  await expect(page.locator('select[name=recurringDestination]')).toHaveValue(debit.id);
  await expect(page.locator('input[name=recurringDay]')).toHaveValue('18');
  await backToAccounts(page);
});

test('saves an independent zero interest allowance without changing the commission allowance', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await openCredits(page, portfolio);

  await openCardTerms(page);
  await page.locator('input[name=mode][value=EACH]').check();
  await page.locator('input[name=eligible][value=WITHDRAW]').check();
  await selectPanel(page, 'planning');
  await page.locator('select[name=planning]').selectOption('ONLY');
  await selectPanel(page, 'allowance');
  await page.getByLabel('Условия лимита').selectOption('CUSTOM');
  await fill(page, 'interestCap', '0');
  await page.locator('select[name=interestPeriod]').selectOption('YEAR');
  await selectPanel(page, 'fees');
  await fill(page, 'cap', '40000');
  await button(page, 'Проверить изменения').click();
  await applyAndReturnToCards(page);
  await openCardTerms(page);
  await selectPanel(page, 'allowance');
  await expect(page.locator('input[name=mode][value=EACH]')).toBeChecked();
  await expect(page.getByLabel('Условия лимита')).toHaveValue('CUSTOM');
  await expect(page.locator('select[name=interestPeriod]')).toHaveValue('YEAR');
  await expect(page.locator('input[name=interestCap]')).toHaveValue(/^0([,.]00)?$/);
  await selectPanel(page, 'fees');
  await expect(page.locator('input[name=cap]')).toHaveValue(/^40\s?000([,.]00)?$/);
});

test('shows a card heading alone and groups it with loans when present', async ({ page, portfolio, user }) => {
  await openCredits(page, portfolio);
  const section = page.locator('.sheet.cards');
  const heading = (name, level) => section.getByRole('heading', { name, level, exact: true });
  await expect(heading('Кредитные карты', 2)).toBeVisible();
  await expect(section.getByRole('heading')).toHaveCount(1);
  await addAccount(user.api, portfolio.id, { name: 'Заём другу', base: 'RECEIVABLE', balance: '10000' });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeVisible();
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
  await openPortfolioById(page, portfolio.id);
  await expect(page.locator('.terms-summary')).toHaveCount(0);
  await openSettings(page, 'Кредитка 1');
  const content = accountContent(page);
  await selectPanel(page, 'limit');
  await fill(page, 'accountLimit', '550000');
  await button(page, 'Проверить изменения').click();
  await expect(content).toContainText('500 000 ₽ → 550 000 ₽');
  const saved = async () =>
    (await getPortfolio(user.api, portfolio.id)).accounts.find((a) => a.id === portfolio.account('Кредитка 1').id);
  expect((await saved()).limit).toBe('50000000');
  await savePanel(page, 'Применить');
  await expect(content.locator('h2')).toHaveText('Кредитный лимит');
  expect((await saved()).limit).toBe('55000000');
  await selectPanel(page, 'grace');
  await content.locator('input[name=mode][value=CYCLE]').check();
  await fill(page, 'cycle', '30');
  await fill(page, 'grace', '20');
  await expect(content.locator('.card-example').first()).toContainText('19.01.2027');
  await selectPanel(page, 'planning');
  await page.locator('select[name=planning]').selectOption('ONLY');
  await button(page, 'Проверить изменения').click();
  await applyAndReturnToCards(page);
  await page.locator('.terms-summary summary').click();
  await expect(page.locator('.terms-summary')).toContainText('Цикл 30 дн. + 20 дн.');
  await button(page, 'Изменить условия').click();
  await expectAccountPage(page, 'Кредитка 1', 'Настройки');
  await expect(content.locator('input[name=mode][value=CYCLE]')).toBeChecked();
  await selectPanel(page, 'statement');
  await expect(content.locator('input[name=debt]')).toBeVisible();
  await expect(button(content, 'Сравнить с прогнозом')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(
    'direct account settings entry, section navigation and overview at ' + width,
    async ({ page, portfolio }) => {
      const account = portfolio.account('Кредитка 1');
      await page.setViewportSize({ width, height: 844 });
      const params = new URLSearchParams({
        portfolio: portfolio.id,
        account: account.id,
        tab: 'settings',
        section: 'grace',
      });
      await page.goto('/?' + params);
      await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings/grace`);
      await expectAccountPage(page, account.name, 'Настройки');
      const content = accountContent(page);
      await expect(content.locator('h2')).toHaveText('Льготный период');
      if (width === 390) await expect(button(page, 'К разделу')).toBeVisible();
      for (const [key, title] of [
        ['limit', 'Кредитный лимит'],
        ['forecast', 'Прогнозирование'],
        ['rules', 'Правила учёта'],
        ['grace', 'Льготный период'],
      ]) {
        await selectPanel(page, key);
        await expect(content.locator('h2')).toHaveText(title);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
      await page.getByRole('tab', { name: 'Обзор', exact: true }).click();
      await expectAccountPage(page, account.name, 'Обзор');
      await expect(page).toHaveURL((url) => {
        return url.pathname === `/accounts/${portfolio.id}/${account.id}` && url.search === '';
      });
      await page.getByRole('tab', { name: 'Обзор', exact: true }).press('ArrowRight');
      await expect(page.getByRole('tab', { name: 'Настройки', exact: true })).toBeFocused();
      await expectAccountPage(page, account.name, 'Настройки');
      await backToAccounts(page);
      await expect(page.locator('.account-row').filter({ hasText: account.name })).toBeVisible();
    },
  );
}

test('changing only a limit never creates card terms or bills', async ({ page, user, portfolio }) => {
  await openPortfolioById(page, portfolio.id);
  await openSettings(page, 'Кредитка 1');
  await selectPanel(page, 'limit');
  await fill(page, 'accountLimit', '510000');
  await button(page, 'Проверить изменения').click();
  await expect(accountContent(page)).toContainText('Срок не указан');
  await savePanel(page, 'Применить');
  const saved = await getPortfolio(user.api, portfolio.id);
  const id = portfolio.account('Кредитка 1').id;
  expect(saved.accounts.find((a) => a.id === id)).toMatchObject({ limit: '51000000', credit: null });
  expect(saved.credits.some((r) => r.id === id)).toBe(false);
});
