import {
  addAccount,
  addTransfer,
  apiGet,
  apiPost,
  button,
  confirmTransfer,
  createPortfolio,
  expect,
  fill,
  fillDate,
  getPortfolio,
  goToSection,
  openPortfolioAccounts,
  test,
} from './fixtures.mjs';

test('full credit card acceptance scenario works end to end', async ({ page, user }) => {
  const created = await createPortfolio(user.api, { name: 'Кредитная карта' });
  await addAccount(user.api, created.id, {
    name: 'Зарплатный',
    base: 'DEBIT',
    opening: '2026-12-01',
    balance: '2000000',
  });
  await addAccount(user.api, created.id, {
    name: 'Накопительный',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '0',
  });
  await addAccount(user.api, created.id, {
    name: 'Кредитка',
    base: 'CREDIT',
    opening: '2026-12-01',
    balance: '-541000',
    limit: '570000',
  });
  const portfolio = await getPortfolio(user.api, created.id);
  const debit = portfolio.accounts.find((a) => a.name === 'Зарплатный').id;
  const savings = portfolio.accounts.find((a) => a.name === 'Накопительный').id;
  const card = portfolio.accounts.find((a) => a.name === 'Кредитка').id;
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/credit/${card}`, {
    planning: 'AUTO',
    source: debit,
    start: '2026-12-01',
    mode: 'CALENDAR',
    closingDay: 18,
    paymentDay: 11,
    eligible: ['TRANSFER', 'PURCHASE'],
    manual: [
      { due: '2027-01-11', amount: '32200000', minimum: '550000' },
      { due: '2027-02-11', amount: '21900000', minimum: '500000' },
    ],
    strategy: 'GRACE',
    leadDays: 1,
    rate: 100,
    minimum: '500000',
    minimumCap: 800,
    minimumStep: '10000',
    period: 'MONTH_DAY',
    monthDay: 18,
    cap: '20000000',
    paidCap: '10000000',
    applies: ['TRANSFER'],
    feeRate: 0,
    low: '0',
    high: '0',
    basis: 'EXCESS',
    interestLimit: {
      start: '2026-12-01',
      period: 'MONTH_DAY',
      monthDay: 18,
      days: 30,
      cycle: 30,
      cap: '20000000',
      applies: ['TRANSFER'],
    },
    recurringDraw: { day: 18, destination: savings },
    revision: 0,
  });
  const state = async () =>
    (await apiGet(user.api, '/api/portfolios')).portfolios.find((p) => p.id === portfolio.id);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await openPortfolioAccounts(page, 'Кредитная карта');
  await page.locator('#tab-credits').click();
  let cards = page.locator('.cards');
  await expect(cards).toContainText('11.01.2027');
  await expect(cards).toContainText('322 000 ₽');
  await expect(cards).toContainText('5 500 ₽');
  await expect(cards).toContainText('11.02.2027');
  await expect(cards).toContainText('219 000 ₽');
  await expect(cards).toContainText('18.01.2027');
  await expect(cards).toContainText('18.02.2027');
  await expect(cards).toContainText('200 000 ₽');
  await expect(cards).toContainText('11.03.2027');

  await addTransfer(user.api, {
    from: debit,
    to: card,
    amount: '322000',
    date: '2027-01-10',
    transfer: 'REPAY',
    done: true,
  });
  let current = await state();
  const januaryDraw = current.rows.find(
    (r) => !r.actual && r.transfer === 'WITHDRAW' && r.date === '2027-01-18' && r.amount === '20000000',
  );
  expect(januaryDraw).toBeTruthy();
  await confirmTransfer(user.api, januaryDraw.group, { date: '2027-01-18', amount: '200000' });
  current = await state();
  const februaryRepayment = current.rows.find(
    (r) => !r.actual && r.transfer === 'REPAY' && r.date === '2027-02-10' && r.amount === '21900000',
  );
  expect(februaryRepayment).toBeTruthy();
  await confirmTransfer(user.api, februaryRepayment.group, { date: '2027-02-10', amount: '219000' });
  current = await state();
  expect(current.rows.some((r) => !r.actual && r.transfer === 'WITHDRAW' && r.date === '2027-02-18')).toBe(true);
  expect(current.rows.some((r) => !r.actual && r.transfer === 'REPAY' && r.date === '2027-03-10')).toBe(true);
  expect(current.credits.find((c) => c.id === card).bills.find((b) => b.due === '2027-03-11')).toMatchObject({
    amount: '20000000',
  });

  await page.reload();
  await openPortfolioAccounts(page, 'Кредитная карта');
  await page.locator('#tab-credits').click();
  cards = page.locator('.cards');
  await button(page, 'Указать остаток').click();
  await expect(page.locator('input[name="balanceAvailable"]')).toBeVisible();
  await fill(page, 'balanceAvailable', '25000');
  await fillDate(page, 'balanceDate', '2026-12-12');
  await button(page, 'Сравнить с прогнозом').click();
  await expect(page.getByRole('dialog')).toContainText('29 000 ₽');
  await expect(page.getByRole('dialog')).toContainText('25 000 ₽');
  await expect(page.getByRole('dialog')).toContainText('4 000 ₽');
  await button(page, 'Создать операцию').click();
  await expect(page.locator('.credit-form')).toHaveCount(0);
  await expect(cards).toContainText('25 000 ₽');
  await goToSection(page, 'Операции');
  await expect(page.locator('main')).toContainText('Покупки');
  await expect(page.locator('main')).toContainText('4 000 ₽');
  const analytics = await apiGet(
    user.api,
    `/api/portfolios/analytics?portfolio=${portfolio.id}&from=2026-12-01&to=2026-12-31&today=2026-12-12`,
  );
  expect(analytics.stats.expense).toBe('400000');
});
