import {
  addAccount,
  addOperation,
  apiPost,
  button,
  confirmTransfer,
  expect,
  getPortfolio,
  openPortfolioAccounts,
  test,
} from './fixtures.mjs';

test('creates and deletes a savings goal with linked account and recurring contributions', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const savings = await addAccount(user.api, portfolio.id, {
    name: 'Накопительный',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '100000',
  });
  await addOperation(user.api, portfolio.id, {
    name: 'Пополнение',
    kind: 'INCOME',
    amount: '50000',
    date: '2026-12-05',
    accountId: savings.id,
    done: true,
  });
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-budget').click();
  const section = page.locator('.goals');
  await expect(section).toBeVisible();
  await expect(section).toContainText('Целей накопления пока нет');
  await section.getByRole('button', { name: 'Добавить цель', exact: true }).click();
  await section.getByLabel('Название цели').fill('Отпуск');
  await section.getByLabel('Целевая сумма, ₽').fill('200000');
  await section.getByLabel('Срок').fill('2027-06-01');
  await section.getByLabel('Накопительный').check();
  await section.locator('summary').filter({ hasText: 'Плановые пополнения' }).click();
  await section.getByLabel('Сумма, ₽', { exact: true }).fill('10000');
  await section.locator('.goals-contrib-form input[type="date"]').fill('2027-01-10');
  await section.getByLabel('Ежемесячно').check();
  await button(page, 'Добавить пополнение').click();
  await expect(section.locator('.goal-contributions-edit')).toContainText('10 000 ₽');
  await expect(section.locator('.goal-contributions-edit')).toContainText('ежемесячно');
  await button(page, 'Сохранить цель').click();
  await expect(section).toContainText('Цель сохранена.');
  const card = section.locator('.goal-card');
  await expect(card).toContainText('Отпуск');
  await expect(card).toContainText('150 000 ₽');
  await expect(card).toContainText('200 000 ₽');
  await expect(card).toContainText('75%');
  await expect(card).toContainText('Накопительный');
  await expect(card).toContainText('ежемесячно');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/goals.png', fullPage: true });
  await card.getByText('Действия', { exact: true }).click();
  await card.getByRole('button', { name: 'Удалить цель' }).click();
  await expect(section).toContainText('Целей накопления пока нет');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});

test('previews goal contributions from the card, creates planned transfers and confirms one transfer', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const savings = await addAccount(user.api, portfolio.id, {
    name: 'Копилка цели',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '0',
  });
  const source = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Зарплата',
    kind: 'INCOME',
    amount: '100000',
    date: '2026-12-15',
    accountId: source.id,
  });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/goals`, {
    name: 'Отпуск по графику',
    targetAmount: '6000000',
    targetDate: '2027-06-01',
    accountIds: [savings.id],
    contributions: [],
  });
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-budget').click();
  const section = page.locator('.goals');
  const card = section.locator('.goal-card').filter({ hasText: 'Отпуск по графику' });
  await expect(card).toBeVisible();
  await card.getByText('Действия', { exact: true }).click();
  await card.getByRole('button', { name: 'Рассчитать взносы', exact: true }).click();
  const panel = card.locator('.goal-schedule');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(panel.locator('.goal-schedule-list li')).toHaveCount(6);
  await expect(panel).toContainText('Допустим');
  await expect(panel).toContainText('10 000 ₽');
  await panel.getByRole('button', { name: 'Создать плановые переводы', exact: true }).click();
  await expect(section).toContainText('Плановые переводы созданы.');
  await expect(card).toContainText('Связанные переводы');
  await expect(card).toContainText('60 000 ₽');
  const updated = await getPortfolio(user.api, portfolio.id);
  const transfer = updated.rows.find(
    (row) => row.kind === 'TRANSFER_OUT' && row.group && row.amount === '1000000' && !row.actual,
  );
  expect(transfer).toBeTruthy();
  await confirmTransfer(user.api, transfer.group, { date: '2026-12-12', amount: '10000' });
  await page.reload();
  await openPortfolioAccounts(page);
  await page.locator('#tab-budget').click();
  const refreshed = page.locator('.goals .goal-card').filter({ hasText: 'Отпуск по графику' });
  await expect(refreshed).toContainText('10 000 ₽');
  await expect(refreshed).toContainText('60 000 ₽');
});
