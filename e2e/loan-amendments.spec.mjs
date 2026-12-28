import { addAccount, apiGet, apiPost, button, expect, fillDate, openPortfolioAccounts, test } from './fixtures.mjs';

test('previews a dated charge, refuses offline changes and commits once online', async ({
  page,
  portfolio,
  user,
}) => {
  const loan = await addAccount(user.api, portfolio.id, { name: 'Договор', base: 'LOAN', balance: '-5000' });
  const path = '/api/portfolios/' + portfolio.id + '/loans/' + loan.id;
  const base = {
    sourceId: portfolio.account('Зарплатный').id,
    revision: 0,
    reason: 'Банк',
    rows: ['2027-01-15', '2027-02-15'].map((due) => ({ due, principal: '250000', interest: '0', fee: '0' })),
  };
  const { token } = await apiPost(user.api, path + '/preview', base);
  await apiPost(user.api, path + '/apply', { ...base, token });
  async function preview() {
    await page.goto('/');
    await openPortfolioAccounts(page);
    await page.locator('#tab-credits').click();
    await button(page, 'График платежей').click();
    await button(page, 'Изменить договор').click();
    await page.getByLabel('Начисление, ₽').fill('125');
    await button(page, 'Рассчитать изменения').click();
    await expect(page.getByLabel('Последствия изменения')).toContainText('125');
    await expect(page.getByRole('region', { name: 'Строки графика' })).toContainText('125');
    expect((await apiGet(user.api, path)).revision).toBe(1);
  }
  await preview();
  await page.context().setOffline(true);
  try {
    await expect(page.getByRole('alert')).toContainText('Нет подключения к серверу');
    await expect(button(page, 'Применить изменения')).toHaveCount(0);
  } finally {
    await page.context().setOffline(false);
  }
  await preview();
  await button(page, 'Применить изменения').click();
  await expect(page.locator('.loan-plan')).toHaveCount(0);
  const saved = await apiGet(user.api, path);
  expect(saved.rows.map((r) => r.fee)).toEqual(['12500', '0']);
  expect(saved.history[0].amendment.kind).toBe('INSURANCE');
  await button(page, 'График платежей').click();
  await button(page, 'Изменить договор').click();
  await page.getByLabel('Изменение договора').selectOption('REFINANCE');
  await fillDate(page, 'effective', '2027-01-20');
  await page.getByLabel('Новый договор', { exact: true }).fill('Договор Б');
  await page.getByLabel('Ставка, % годовых').fill('0');
  await fillDate(page, 'firstDue', '2027-03-15');
  await page.getByLabel('Осталось платежей, мес.').fill('2');
  await button(page, 'Рассчитать изменения').click();
  await expect(page.getByRole('region', { name: 'Строки графика' })).toContainText('15.04.2027');
  await button(page, 'Применить изменения').click();
  await expect(page.locator('.loan-plan')).toHaveCount(0);
  const updated = await apiGet(user.api, path);
  expect(updated.history[0].refinancing).toMatchObject({ closed: loan.id, principal: '250000' });
  expect(updated.rows.map((r) => r.principal)).toEqual(['250000', '125000', '125000']);
});
