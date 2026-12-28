import { addAccount, apiGet, apiPost, button, expect, openPortfolioAccounts, test } from './fixtures.mjs';

test('prepayment requires review again after a portfolio change and plans the selected option', async ({
  page,
  portfolio,
  user,
}) => {
  const loan = await addAccount(user.api, portfolio.id, { name: 'Заём', base: 'LOAN', balance: '-1200' });
  const path = '/api/portfolios/' + portfolio.id + '/loans/' + loan.id;
  const sourceId = portfolio.account('Зарплатный').id;
  const terms = {
    mode: 'quick',
    method: 'DIFFERENTIAL',
    annual: '12',
    basis: '360',
    weekend: 'KEEP',
    rounding: 'HALF_UP',
    start: '2026-12-12',
    amount: '1200',
    firstDue: '2027-01-12',
    months: '4',
    payment: '',
    original: '',
    issued: '',
    history: '',
    rates: '',
  };
  const proposal = {
    sourceId,
    revision: 0,
    terms,
    reason: 'График',
    rows: [1, 2, 3, 4].map((i) => ({
      due: '2027-0' + i + '-12',
      principal: '30000',
      interest: ['1240', '930', '560', '310'][i - 1],
      fee: '0',
    })),
  };
  const { token } = await apiPost(user.api, path + '/preview', proposal);
  await apiPost(user.api, path + '/apply', { ...proposal, token });
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-credits').click();
  await button(page, 'График платежей').click();
  await button(page, 'Досрочное погашение').click();
  await page.getByLabel('В основной долг, ₽').fill('600');
  await button(page, 'Сравнить варианты').click();
  const table = page.locator('.loan-prepayment table');
  await expect(table).toContainText('Сократить срок');
  await page.getByLabel('Уменьшить платёж').check();
  await expect(table).toContainText('155,60');
  await expect(table).toContainText('14,60');
  expect((await apiGet(user.api, path)).revision).toBe(1);
  await addAccount(user.api, portfolio.id, { name: 'Резерв', base: 'CASH', balance: '50' });
  const confirm = button(page, 'Подтвердить и добавить в план');
  await confirm.click();
  await expect(page.getByRole('alert')).toContainText('Сравнение обновлено');
  expect((await apiGet(user.api, path)).revision).toBe(1);
  await confirm.click();
  await expect(table).toHaveCount(0);
  const result = await apiGet(user.api, path);
  expect(result.rows.map((row) => row.interest)).toEqual(['120', '560', '465', '280', '155']);
  expect(result.rows.map((row) => row.principal)).toEqual(['60000', '15000', '15000', '15000', '15000']);
});
