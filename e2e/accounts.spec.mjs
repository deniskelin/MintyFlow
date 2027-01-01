import {
  accountContent,
  expectAccountPage,
  openSettings,
  selectPanel,
  savePanel,
  backToAccounts,
  openListSettings,
  openTypes,
  openAccountSearch,
  openAccountsMenu,
} from './account-page.mjs';
import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  goToSection,
  addAccount,
  addTransfer,
  addOperation,
  apiPost,
  button,
  createPortfolio,
  expect,
  getPortfolio,
  selectPortfolio,
  openJournalTools,
  openPortfolioById,
  fill,
  fillDate,
  pickAsOf,
  returnToPortfolio,
  standardPortfolio,
  test,
} from './fixtures.mjs';

test('creates accounts, available credit and savings rules', async ({ page, user }) => {
  const created = await createPortfolio(user.api, { name: 'Семья', minimum: '5000.50' });
  await openPortfolioById(page, created.id);
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  const headerActions = page.locator('.portfolio-heading-actions .portfolio-short');
  await expect(headerActions).toHaveCount(2);
  const actionBoxes = await headerActions.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { top, height } = node.getBoundingClientRect();
      return { top, height };
    }),
  );
  expect(Math.abs(actionBoxes[0].top - actionBoxes[1].top)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(actionBoxes[0].height - actionBoxes[1].height)).toBeLessThanOrEqual(0.5);

  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.as-of .period-trigger-text').filter({ visible: true }).last()).toHaveText(
    '12.12.2026',
  );
  await openAccountsMenu(page);
  await button(page, 'Банки').click();
  await button(page, 'Добавить банк').click();
  await page.getByLabel('Название банка').fill('Т-Банк');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('button', { name: 'Т-Банк', exact: true })).toBeVisible();
  await button(page, 'Добавить счёт').click();
  await expect(page).toHaveURL(new RegExp(`/accounts/${created.id}/new$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Новый счёт', exact: true })).toBeVisible();
  await expect(page.locator('input[name=name]')).toBeFocused();
  await fill(page, 'name', 'Зарплатный');
  await page.locator('select[name=bankId]').selectOption({ label: 'Т-Банк' });
  await fillDate(page, 'opening', '2026-01-01');
  await fill(page, 'balance', '300000');
  await button(page, 'Создать счёт').click();
  await expect(page).toHaveURL(new RegExp(`/accounts/${created.id}/[0-9a-f-]{36}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Зарплатный', exact: true })).toBeVisible();
  await expect(page.locator('.account-page .portfolio-heading small')).toContainText('Т-Банк');
  await returnToPortfolio(page);
  await expect(page.locator('.account-line').filter({ hasText: 'Зарплатный' })).toContainText('Т-Банк');
  await expect(page.locator('.metrics strong').first()).toHaveText('300 000 ₽');
  await button(page, 'Добавить счёт').click();
  await fill(page, 'name', 'Кредитка 1');
  await page.locator('select[name=typeId]').selectOption({ label: 'Кредитный' });
  await fill(page, 'balance', '-260000');
  await fill(page, 'limit', '500000');
  await page.locator('select[name=free]').selectOption('true');
  await page.getByRole('radio', { name: 'Собственные средства и доступный лимит' }).check();
  await button(page, 'Создать счёт').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Кредитка 1', exact: true })).toBeVisible();
  await returnToPortfolio(page);
  await expect(page.locator('.metrics strong').last()).toHaveText('40 000 ₽');
  await page.locator('.metric-link').first().click();
  await expect(page.locator('.metrics-detail')).toContainText('540 000 ₽');
  await expect(page.locator('.metrics-detail')).toContainText('240 000 ₽');
  await page.locator('.metric-link').first().click();
  await expect(page.locator('.metrics-detail')).toHaveCount(0);
  await openTypes(page);
  await button(page, 'Создать тип').click();
  await fill(page, 'name', 'Резерв');
  await page.locator('select[name=typeId]').selectOption({ label: 'Накопительный' });
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('button', { name: /Резерв/ })).toBeVisible();
  await button(page, 'Дебетовый').click();
  await fillDate(page, 'since', '2026-07-01');
  await page.locator('dialog[open]').locator('summary').filter({ hasText: 'Правила учёта' }).click();
  await page.locator('select[name=savings]').selectOption('true');
  await button(page, 'Сохранить').click();
  const savings = page.locator('.metrics strong').nth(1);
  await expect(savings).toHaveText('300 000 ₽');
  await pickAsOf(page, '2026-06-30');
  await expect(savings).toHaveText('0 ₽');
  await pickAsOf(page, '2026-07-01');
  await expect(savings).toHaveText('300 000 ₽');
  await pickAsOf(page, '2026-12-12');
  await page.locator('.metric-link').first().click();
  await expect(page.locator('.metrics-detail')).toContainText('540 000 ₽');
  await page.locator('.metric-link').first().click();
  await openTypes(page);
});

test('manages the portfolio bank directory', async ({ page, portfolio }) => {
  await openPortfolioById(page, portfolio.id);
  await openAccountsMenu(page);
  await button(page, 'Банки').click();
  await button(page, 'Добавить банк').click();
  await page.getByLabel('Название банка').fill('Т-Банк');
  await button(page, 'Сохранить').click();
  await expect(button(page, 'Т-Банк')).toBeVisible();
  await button(page, 'Т-Банк').click();
  await fill(page, 'name', 'Альфа-Банк');
  await button(page, 'Сохранить').click();
  await expect(button(page, 'Альфа-Банк')).toBeVisible();
  await expect(button(page, 'Т-Банк')).toHaveCount(0);
  await button(page, 'Альфа-Банк').click();
  await button(page, 'Удалить банк').click();
  const confirm = page.getByRole('dialog').filter({ hasText: 'Счета останутся без банка.' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Удалить банк' }).click();
  await expect(button(page, 'Альфа-Банк')).toHaveCount(0);
});

test('archives and restores a category', async ({ page, user }) => {
  const seeded = await standardPortfolio(user.api, { categories: [] });
  await openPortfolioById(page, seeded.id);
  await page.locator('#tab-budget').click();
  await button(page, 'Добавить категорию').click();
  await fill(page, 'name', 'Дача');
  await button(page, 'Сохранить').click();
  await button(page, 'Дача').click();
  await button(page, 'В архив').click();
  await expect(button(page, 'Архив категорий (1)')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  await page.locator('#tab-budget').click();
  await button(page, 'Архив категорий (1)').click();
  await button(page, 'Дача').click();
  await button(page, 'Восстановить').click();
  await expect(button(page, 'Архив категорий (1)')).toHaveCount(0);
  await expect(button(page, 'Дача')).toBeVisible();
  expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/phone.png', fullPage: true });
});

test('reconciles, inspects authorship, restores and archives a zero balance account', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await openPortfolioById(page, portfolio.id);
  await pickAsOf(page, '2026-12-12');
  await button(page, 'Добавить счёт').click();
  await fill(page, 'name', 'Сверка');
  await fill(page, 'balance', '103450');
  await fillDate(page, 'opening', '2026-01-01');
  await button(page, 'Создать счёт').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Сверка', exact: true })).toBeVisible();
  await returnToPortfolio(page);
  const account = page.locator('button.account-row').filter({ hasText: 'Сверка' });
  await openSettings(page, 'Сверка');
  await selectPanel(page, 'balance');
  await fill(page, 'actualBalance', '100000');
  await fill(page, 'comment', 'Выписка');
  await expect(accountContent(page)).toContainText('−3 450 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/reconcile.png' });
  await savePanel(page, 'Внести корректировку');
  await backToAccounts(page);
  await expect(account).toContainText('100 000 ₽');
  await goToSection(page, 'Операции');
  const adjustment = page.locator('.ledger-row').filter({ hasText: 'Корректировка баланса' });
  await expect(adjustment).toContainText('−3 450 ₽');
  await openJournalTools(page);
  await button(page, 'История операций').click();
  const history = page.locator('.history-item').filter({ hasText: 'Корректировка баланса' });
  await history.locator('summary').click();
  await expect(history.locator('summary')).toContainText('−3 450 ₽');
  await expect(history).toContainText(user.email);
  await expect(history).toContainText('Выписка');
  await history.locator('input').check();
  await button(page, 'В корзину (1)').click();
  await button(page, 'Подтвердить').click();
  await expect(adjustment).toHaveCount(0);
  await openJournalTools(page);
  await button(page, 'История операций').click();
  await button(page, 'Корзина').click();
  await history.locator('summary').click();
  await history.locator('input').check();
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/history.png' });
  await button(page, 'Восстановить (1)').click();
  await button(page, 'Подтвердить').click();
  await expect(adjustment).toHaveCount(1);
  await openPortfolioById(page, portfolio.id);
  await openSettings(page, 'Сверка');
  await selectPanel(page, 'balance');
  await fill(page, 'actualBalance', '0');
  await savePanel(page, 'Внести корректировку');
  await backToAccounts(page);
  await expect(account.locator('strong')).toHaveText('0 ₽');
  await openSettings(page, 'Сверка');
  await selectPanel(page, 'archive');
  await button(page, 'Подтвердить').click();
  await page.locator('.account-cluster summary').filter({ hasText: 'Архив' }).click();
  await expect(account).toContainText('В архиве');
  await openSettings(page, 'Сверка');
  await button(page, 'Подтвердить').click();
  await expect(account).not.toContainText('В архиве');
});

test('portfolio sections support heading navigation, keyboard disclosure and cancel focus return', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await addAccount(user.api, portfolio.id, {
    name: 'Накопительный',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '100000',
    savings: true,
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await openPortfolioById(page, portfolio.id);
  await page.locator('#tab-budget').click();
  await expect(page.locator('#portfolio-goals')).toBeVisible();
  const toc = page.locator('.portfolio-toc');
  await expect(page.getByRole('tab', { name: 'Долги', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Счета', exact: true })).toBeVisible();
  await expect(toc.getByRole('link', { name: 'Цели накоплений', exact: true })).toBeVisible();
  await toc.getByRole('link', { name: 'Цели накоплений', exact: true }).click();
  await expect(page.locator('#portfolio-goals-heading')).toBeFocused();

  const goals = page.locator('.goals');
  const goalsToggle = goals.locator('.portfolio-section-toggle');
  await expect(goalsToggle).toHaveAttribute('aria-expanded', 'true');
  await goalsToggle.focus();
  await page.keyboard.press('Enter');
  await expect(goalsToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(goals.locator('.goals-add')).toBeHidden();
  await expect(page.locator('#portfolio-goals-heading')).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'Действия портфеля' }).getByRole('button', { name: 'Удалить портфель' }),
  ).toBeVisible();
  await page.keyboard.press('Space');
  await expect(goalsToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(goals.locator('.goals-add')).toBeVisible();

  await goals.getByRole('button', { name: 'Добавить цель', exact: true }).click();
  const form = goals.locator('.goals-form');
  await form.getByLabel('Название цели').fill('Отпуск');
  await form.getByLabel('Целевая сумма, ₽').fill('200000');
  await form.getByLabel('Срок').fill('2027-06-01');
  const savingsLabel = form.locator('label.toggle').filter({ hasText: 'Накопительный' });
  await savingsLabel.getByText('Накопительный', { exact: true }).click();
  await expect(form.getByLabel('Накопительный')).toBeChecked();
  expect((await savingsLabel.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button(page, 'Сохранить цель').click();
  await expect(goals).toContainText('Цель сохранена.');
  await expect(goals.locator('.goal-card')).toContainText('Отпуск');
  await expect(form).toHaveCount(0);

  const card = goals.locator('.goal-card').filter({ hasText: 'Отпуск' });
  await card.getByText('Действия', { exact: true }).click();
  const edit = card.getByRole('button', { name: 'Изменить', exact: true });
  await edit.click();
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Название цели')).toHaveValue('Отпуск');
  await form.getByLabel('Название цели').fill('Изменённая цель');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(edit).toBeFocused();
  const addGoal = goals.getByRole('button', { name: 'Добавить цель', exact: true });
  await addGoal.click();
  await expect(form.getByLabel('Название цели')).toHaveValue('');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(addGoal).toBeFocused();

  const envelopes = page.locator('.envelopes');
  await envelopes.getByRole('button', { name: 'Добавить конверт', exact: true }).click();
  const envForm = envelopes.locator('.envelopes-form');
  await envForm.getByLabel('Категория').selectOption(portfolio.category('Дача').id);
  await envForm.getByLabel('Сумма, ₽').fill('3000');
  await button(page, 'Сохранить конверт').click();
  await expect(envelopes).toContainText('Конверт сохранён.');
  await expect(envelopes.locator('.envelopes-list')).toContainText('3 000 ₽');
  await expect(envForm).toHaveCount(0);
  const envEdit = envelopes.getByRole('button', { name: /Изменить: Дача/ });
  await envEdit.click();
  await expect(envForm).toBeVisible();
  await expect(envForm.getByLabel('Сумма, ₽')).toHaveValue(/3\s?000/);
  await envForm.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(envForm).toHaveCount(0);
  await expect(envEdit).toBeFocused();

  for (const size of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await openPortfolioById(page, portfolio.id);
    await page.locator('#tab-budget').click();
    await page.locator('.goals').getByRole('button', { name: 'Добавить цель', exact: true }).click();
    await expect(page.locator('.goals-form')).toBeVisible();
    await page.locator('.envelopes').getByRole('button', { name: 'Добавить конверт', exact: true }).click();
    await expect(page.locator('.envelopes-form')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${size.width}x${size.height}`).toBeLessThanOrEqual(0);
  }

  await page.locator('.goals .portfolio-section-toggle').click();
  await expect(page.locator('.goals .portfolio-section-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('nav.workspace-nav').getByRole('link', { name: 'Все возможности', exact: true }).click();
  await expect(page).toHaveURL(/\/capabilities\?portfolio=/);
  await page
    .locator('.capabilities .navigation-menu .navigation-link')
    .getByRole('button', { name: 'Цели накоплений', exact: true })
    .click();
  await expect(page.locator('.goals .portfolio-section-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#portfolio-goals-heading')).toBeFocused();
});

test('credit warnings stay visible when the card section is collapsed', async ({ page, user, portfolio }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const card = portfolio.account('Кредитка 1');
  const debit = portfolio.account('Зарплатный');
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/credit/${card.id}`, {
    planning: 'ONLY',
    source: debit.id,
    start: '2026-12-01',
    mode: 'CALENDAR',
    closingDay: 18,
    paymentDay: 11,
    eligible: ['PURCHASE'],
    manual: [{ due: '2027-01-11', amount: '26000000', minimum: '500000' }],
    strategy: 'GRACE',
    rate: 100,
    minimum: '500000',
    revision: card.creditRevision,
  });
  await addTransfer(user.api, {
    from: debit.id,
    to: card.id,
    amount: '5000',
    date: '2026-12-12',
    transfer: 'REPAY',
    done: true,
  });
  await openPortfolioById(page, portfolio.id);
  await page.locator('#tab-credits').click();
  const cards = page.locator('#portfolio-credits');
  await expect(cards).toContainText('Минимум выполнен, льгота не сохранена');
  const toggle = cards.locator('.portfolio-section-toggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(cards.locator('.portfolio-section-warning')).toBeVisible();
  await expect(cards.locator('.portfolio-section-warning')).toContainText('Минимум выполнен, льгота не сохранена');
  await expect(cards.locator('.card-stats')).toBeHidden();
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(cards.locator('.card-warnings')).toContainText('Минимум выполнен, льгота не сохранена');
});

test('portfolio actions stay available outside sections and archive blocks edits', async ({ page, user }) => {
  await createPortfolio(user.api, { name: 'Архивный' });
  await page.goto('/');
  await selectPortfolio(page, 'Архивный');
  const actions = page.getByRole('group', { name: 'Действия портфеля' });
  await expect(actions).toBeVisible();
  await expect(page.locator('.detail > .portfolio-actions:last-child')).toHaveCount(1);
  await expect(actions.getByRole('button', { name: 'Архивировать', exact: true })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Удалить портфель', exact: true })).toBeVisible();
  await actions.getByRole('button', { name: 'Архивировать', exact: true }).click();
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Восстановить', { exact: true })).toBeVisible();
  await expect(button(page, 'Добавить счёт', { exact: true })).toHaveCount(0);
  await expect(page.locator('.goals .goals-add')).toHaveCount(0);
  await expect(page.locator('.envelopes .envelopes-add')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Архивный', exact: true })).toBeVisible();
  await button(page, 'Восстановить', { exact: true }).click();
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Добавить счёт', { exact: true })).toBeVisible();
});

test('viewer reads portfolio data without edit controls or owner actions', async ({ browser, user, portfolio }) => {
  const { token } = await apiPost(user.api, `/api/portfolios/${portfolio.id}/invitations`, { role: 'VIEWER' });
  const guest = await browser.newPage();
  try {
    await guest.goto(BASE_URL + '/#invite=' + token);
    await button(guest, 'Регистрация по приглашению').click();
    await fill(guest, 'email', uniqueEmail('viewer-acc'));
    await fill(guest, 'password', uniquePassword());
    await button(guest, 'Создать аккаунт и принять приглашение').click();
    const card = guest.getByRole('region', { name: 'Вас пригласили в портфель' });
    await expect(card).toContainText('Наблюдатель');
    await button(card, 'Пропустить').click();
    await expect(card).toHaveCount(0);
    await openPortfolioById(guest, portfolio.id);
    await expect(guest.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
    await expect(guest.locator('.account-row').filter({ hasText: 'Зарплатный' })).toContainText('300 000 ₽');
    await expect(button(guest, 'Добавить счёт')).toHaveCount(0);
    await expect(button(guest, 'Типы счетов')).toHaveCount(0);
    await expect(button(guest, 'Добавить категорию')).toHaveCount(0);
    await expect(button(guest, 'Добавить цель')).toHaveCount(0);
    await expect(button(guest, 'Добавить конверт')).toHaveCount(0);
    await expect(guest.getByRole('link', { name: 'Настройки портфеля', exact: true })).toHaveCount(0);
    await expect(guest.getByRole('group', { name: 'Действия портфеля' })).toHaveCount(0);
    await expect(button(guest, 'Настройки счёта · Зарплатный')).toHaveCount(0);
    await guest.locator('.account-row').filter({ hasText: 'Зарплатный' }).click();
    await expectAccountPage(guest, 'Зарплатный', 'Обзор');
    await expect(guest.getByRole('tab', { name: 'Настройки', exact: true })).toHaveCount(0);
    await expect(button(guest, 'Сверить')).toHaveCount(0);
    await backToAccounts(guest);
    await guest.locator('#tab-budget').click();
    await expect(guest.locator('.goals')).toBeVisible();
    await expect(guest.locator('.goals .goal-card')).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test('long portfolio names and amounts fit supported viewports and themes', async ({ page, user, portfolio }) => {
  test.setTimeout(120000);
  const longName = 'Очень длинный портфель семьи для проверки переноса названий и сумм';
  const longAccount = 'Очень длинный накопительный счёт для длительного семейного путешествия';
  const longCategory = 'Очень длинная категория расходов на крупные семейные покупки';
  const longGoal = 'Очень длинная цель накоплений на большое семейное путешествие';
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/settings`, { name: longName });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/categories`, { name: longCategory });
  const account = await addAccount(user.api, portfolio.id, {
    name: longAccount,
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '999999999999',
    savings: true,
  });
  const loaded = await getPortfolio(user.api, portfolio.id);
  const category = loaded.categories.find((entry) => entry.name === longCategory);
  expect(category).toBeTruthy();
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/goals`, {
    name: longGoal,
    targetAmount: '999999999999900',
    targetDate: '2027-06-01',
    accountIds: [account.id],
    contributions: [{ amount: '999999999900', date: '2027-01-10', recurring: true }],
  });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/envelopes`, {
    categoryId: category.id,
    month: '2026-12',
    amount: '999999999999',
  });
  const sizes = [
    [320, 568],
    [390, 844],
    [768, 1024],
    [1024, 768],
    [1440, 900],
    [1920, 1080],
  ];
  for (const theme of ['light', 'dark']) {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await openPortfolioById(page, portfolio.id, longName);
      await page.locator('#tab-budget').click();
      await expect(page.getByRole('heading', { name: longName, exact: true })).toBeVisible();
      await expect(page.locator('.goals')).toContainText(longGoal);
      await expect(page.locator('.envelopes')).toContainText(longCategory);
      const layout = await page.evaluate(() => ({
        root: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
        wraps: [
          ...document.querySelectorAll(
            '.portfolio-section-toggle, .portfolio-toc a, .goal-actions button, .envelopes-actions button, .account-row, .category',
          ),
        ].map((element) => getComputedStyle(element).overflowWrap),
      }));
      expect(layout.root, `${width}x${height} ${theme}`).toBeLessThanOrEqual(layout.client);
      expect(
        layout.wraps.every((value) => value !== 'anywhere'),
        `${width}x${height} ${theme}`,
      ).toBe(true);
    }
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await openPortfolioById(page, portfolio.id, longName);
  const lastAction = button(page, 'Удалить портфель');
  await lastAction.scrollIntoViewIfNeeded();
  await expect(lastAction).toBeInViewport();
});

test('manual light theme overrides system dark on accounts screen', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openPortfolioById(page, portfolio.id);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page
    .locator('.workspace-sidebar .shell-appearance')
    .getByRole('radio', { name: 'Светлая', exact: true })
    .check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('shares the icon picker across accounts and categories and loads Lucide on demand', async ({ page, user }) => {
  const created = await createPortfolio(user.api, { name: 'Семья' });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await openPortfolioById(page, created.id);
  await button(page, 'Добавить счёт').click();
  await fill(page, 'name', 'Поездки');
  await button(page, 'Значок счёта').click();
  await button(page, 'Индиго').click();
  const search = page.getByRole('searchbox', { name: 'Поиск значков' });
  const category = page.getByLabel('Категория значков');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const libraryCached = () =>
    page.evaluate(async () => {
      const names = await caches.keys();
      const files = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
      return files.flat().some((request) => request.url.includes('lucide-library-'));
    });
  expect(await libraryCached()).toBe(false);
  await category.selectOption('lucide');
  await expect(page.locator('.portfolio-icons button[aria-pressed]')).toHaveCount(40);
  await expect.poll(libraryCached).toBe(true);
  await button(page, 'Показать ещё').click();
  await expect(page.locator('.portfolio-icons button[aria-pressed]')).toHaveCount(80);
  await search.fill('alarm clock');
  await button(page, 'Alarm Clock').click();
  await button(page, 'Создать счёт').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Поездки', exact: true })).toBeVisible();
  await returnToPortfolio(page);
  const row = page.locator('.account-row').filter({ hasText: 'Поездки' });
  await expect(row.locator('.lucide-alarm-clock')).toHaveCSS('stroke', 'rgb(67, 56, 202)');
  await page.locator('#tab-budget').click();
  await button(page, 'Добавить категорию').click();
  await fill(page, 'name', 'Экскурсии');
  await button(page, 'Значок категории').click();
  await button(page, 'Недавние значки · Alarm Clock').click();
  await button(page, 'Голубой').click();
  await button(page, 'Сохранить').click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  await page.locator('#tab-budget').click();
  await expect(button(page, 'Экскурсии').locator('.lucide-alarm-clock')).toHaveCSS('stroke', 'rgb(3, 105, 161)');
  await page.locator('#tab-accounts').click();
  await openSettings(page, 'Поездки');
  await button(page, 'Значок счёта').click();
  await button(page, 'Звезда').click();
  await savePanel(page);
  await backToAccounts(page);
  await expect(row.locator('.lucide-star')).toHaveCSS('stroke', 'rgb(67, 56, 202)');
  await page.locator('#tab-budget').click();
  await button(page, 'Экскурсии').click();
  await button(page, 'Значок категории').click();
  await button(page, 'Убрать значок').click();
  await button(page, 'Сохранить').click();
  await expect(button(page, 'Экскурсии').locator('.portfolio-icon')).toHaveCount(0);
});

test('account page, search, prefilled operation and personal compact list', async ({ page, portfolio }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPortfolioById(page, portfolio.id);
  const account = portfolio.account('Зарплатный');
  const list = page.locator('.account-browser');
  const search = await openAccountSearch(page);
  await search.fill('зарплат');
  await expect(list.locator('.account-row')).toHaveCount(1);
  await list.locator('.account-row').click();
  await expectAccountPage(page, account.name, 'Обзор');
  await button(page.locator('.account-page'), 'Операция').click();
  await expect(page.locator('dialog[open] select[name=accountId]')).toHaveValue(account.id);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await button(page, 'Сверить').click();
  await expectAccountPage(page, account.name, 'Настройки');
  await expect(accountContent(page).locator('input[name=actualBalance]')).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/settings/balance'));
  await backToAccounts(page);
  await openListSettings(page);
  await page.getByLabel('Компактный список счетов').check();
  await page.keyboard.press('Escape');
  await expect(list).toHaveClass(/compact-list/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  await expect(list).toHaveClass(/compact-list/);
  await list.locator('.account-row').filter({ hasText: account.name }).click();
  await expectAccountPage(page, account.name, 'Обзор');
  await backToAccounts(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openListSettings(page);
  await page.getByLabel('Компактный список счетов').uncheck();
  await page.keyboard.press('Escape');
  await list.locator('.account-row').filter({ hasText: account.name }).click();
  await expectAccountPage(page, account.name, 'Обзор');
});

test('portfolio first screen shows the banner and four accounts above the bottom menu', async ({
  page,
  user,
  portfolio,
}) => {
  await addAccount(user.api, portfolio.id, {
    name: 'Кошелёк',
    base: 'CASH',
    opening: '2026-01-01',
    balance: '5000',
  });
  await addAccount(user.api, portfolio.id, {
    name: 'Резерв',
    base: 'SAVINGS',
    opening: '2026-01-01',
    balance: '40000',
  });
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await openPortfolioById(page, portfolio.id);
  await expect(page.locator('.account-row')).toHaveCount(4);
  const layout = await page.evaluate(() => {
    const box = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { top: rect.top, bottom: rect.bottom, height: rect.height } : undefined;
    };
    const nav = document.querySelector('nav.workspace-nav')?.getBoundingClientRect();
    const limit = nav ? nav.top : document.documentElement.clientHeight;
    const rows = [...document.querySelectorAll('.account-row')]
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.bottom <= limit + 1);
    return {
      header: box('.screen-path'),
      banner: box('.detail .summary'),
      firstRow: box('.account-row'),
      rows: rows.length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(layout.overflow).toBeLessThanOrEqual(0);
  // На телефоне шапка состоит из двух строк (бренд с действиями и путь экрана),
  // поэтому прежний порог 190 px для однострочной шапки сдвигается на её прирост.
  // Порог 200 px учитывает отступ 12 px под шапкой до блока портфеля.
  expect(layout.header?.height).toBeLessThanOrEqual(112);
  const headerGrowth = Math.max(0, (layout.header?.height ?? 56) - 56);
  expect(layout.banner?.top).toBeLessThanOrEqual(200 + headerGrowth);
  expect(layout.banner?.height).toBeLessThanOrEqual(150);
  expect(layout.firstRow?.top).toBeLessThanOrEqual(500);
  expect(layout.rows).toBeGreaterThanOrEqual(4);
});

test('account page keeps URL, browser history, breadcrumbs and deep links', async ({ page, portfolio }) => {
  const account = portfolio.account('Зарплатный');
  expect(account).toBeTruthy();
  await openPortfolioById(page, portfolio.id);
  const row = page.locator('.account-row').filter({ hasText: 'Зарплатный' });
  await row.click();
  await expectAccountPage(page, 'Зарплатный', 'Обзор');
  await expect(page.locator('#account-title')).toBeFocused();
  await expect(page).toHaveURL(
    (url) => url.pathname === `/accounts/${portfolio.id}/${account.id}` && url.search === '',
  );
  await page
    .getByRole('navigation', { name: 'Путь экрана' })
    .getByRole('link', { name: 'Семья', exact: true })
    .click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}`);
  await expect(page.locator('.account-page')).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeFocused();
  await row.click();
  await expectAccountPage(page, 'Зарплатный', 'Обзор');
  await page.goBack();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}`);
  await expect(page.locator('.account-page')).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(row).toBeFocused();
  await page.goForward();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}`);
  await expectAccountPage(page, 'Зарплатный', 'Обзор');
  await button(page.locator('.account-page'), 'Сверить').click();
  await expectAccountPage(page, 'Зарплатный', 'Настройки');
  await expect(page).toHaveURL(
    (url) => url.pathname === `/accounts/${portfolio.id}/${account.id}/settings/balance`,
  );
  await page.reload();
  await expect(page).toHaveURL(
    (url) => url.pathname === `/accounts/${portfolio.id}/${account.id}/settings/balance`,
  );
  await expectAccountPage(page, 'Зарплатный', 'Настройки');
  await expect(accountContent(page).locator('input[name=actualBalance]')).toBeVisible();
});

test('portfolio tabs, contributions and personal account order survive filtering', async ({ page, portfolio }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await openPortfolioById(page, portfolio.id);
  await page.locator('#tab-accounts').press('ArrowRight');
  await expect(page.locator('#tab-credits')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#tab-credits').press('Home');
  const rows = page.locator('.account-row');
  const summary = page.locator('.metric-link').first();
  const total = await summary.innerText();
  await summary.click();
  await expect(page.locator('.metric-item').filter({ hasText: 'Зарплатный' })).toContainText(/300\s*000/);
  await summary.click();
  await button(page, 'Фильтры').click();
  await page.getByLabel('Все типы').selectOption(portfolio.account('Зарплатный').typeId);
  await expect(rows).toHaveCount(1);
  await button(page, 'Сбросить фильтры').click();
  await expect(rows).toHaveCount(2);
  await openListSettings(page);
  await page.getByLabel('Группировать счета по назначению').uncheck();
  await button(page, 'Выше Кредитка 1').click();
  await page.keyboard.press('Escape');
  await expect(rows.first()).toContainText('Кредитка 1');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  await expect(rows.first()).toContainText('Кредитка 1');
  await openListSettings(page);
  await button(page, 'Закрепить Зарплатный').click();
  await page.keyboard.press('Escape');
  await expect(rows.first()).toContainText('Зарплатный');
  await openListSettings(page);
  await page.getByLabel('Кредиты и карты').uncheck();
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(1);
  await expect(summary).toHaveText(total, { useInnerText: true });
  const search = await openAccountSearch(page);
  await search.fill('кредитка');
  await expect(rows.first()).toContainText('Кредитка 1');
});

test('manual hints respect account, portfolio and manual choices', async ({ page, user, portfolio }) => {
  const account = portfolio.account('Зарплатный');
  const category = portfolio.category('Дача');
  for (const day of ['10', '11'])
    await addOperation(user.api, portfolio.id, {
      name: 'Ёлка центр',
      date: '2026-12-' + day,
      amount: '100',
      kind: 'EXPENSE',
      done: true,
      accountId: account.id,
      categoryId: category.id,
      tags: ['сад'],
    });
  await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/import-rules', {
    kind: 'EXPENSE',
    description: 'Ёлка центр',
    categoryId: portfolio.category('Продукты').id,
    tags: ['магазин'],
  });
  const other = await createPortfolio(user.api, { name: 'Отдельный' });
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await selectPortfolio(page, 'Семья');
  await page.locator('button.account-row').filter({ hasText: account.name }).click();
  await button(page.locator('.account-page'), 'Операция').click();
  const dialog = page.locator('dialog[open]');
  const hint = dialog.getByRole('button', { name: /Применить подсказку/ });
  const expand = () => dialog.locator('summary').filter({ hasText: 'Дополнительные параметры' }).first().click();
  await expand();
  await fill(page, 'name', 'елка');
  await expect(hint).toContainText('Дача');
  await expect(hint).not.toContainText(account.name);
  await page.keyboard.press('Escape');
  await goToSection(page, 'Операции');
  await page.getByRole('combobox', { name: 'Портфель' }).selectOption('');
  await page.locator('.ledger .add-op').click();
  await expand();
  await fill(page, 'name', 'елка');
  await expect(hint).toContainText(account.name);
  await expect(
    dialog.locator('[aria-live="polite"]').getByRole('button', { name: /Применить подсказку/ }),
  ).toBeVisible();
  await hint.press('Enter');
  await expect(dialog.locator('[name=tags]')).toBeFocused();
  await expect(dialog.locator('[name=accountId]')).toHaveValue(account.id);
  await expect(dialog.locator('[name=categoryId]')).toHaveValue(category.id);
  await expect(dialog.locator('[name=tags]')).toHaveValue('сад');
  const switcher = dialog.getByRole('combobox', { name: 'Портфель' });
  await switcher.selectOption(other.id);
  await expand();
  await expect(hint).toHaveCount(0);
  await expect(dialog.locator('[name=tags]')).toHaveValue('');
  await switcher.selectOption(portfolio.id);
  await expand();
  await fill(page, 'name', 'елка центр');
  await expect(hint).toContainText('магазин');
  await dialog.locator('[name=categoryId]').selectOption(category.id);
  await fill(page, 'tags', 'вручную');
  await hint.click();
  await fill(page, 'amount', '50');
  await fillDate(page, 'date', '2026-12-12');
  await button(dialog, 'Сохранить').click();
  await expect(dialog).toHaveCount(0);
  const saved = (await getPortfolio(user.api, portfolio.id)).rows.find((row) => row.name === 'елка центр');
  expect(saved).toMatchObject({ categoryId: category.id, accountId: account.id, tags: ['вручную'] });
});
