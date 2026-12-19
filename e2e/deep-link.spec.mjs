import { addOperation, createPortfolio, expect, test } from './fixtures.mjs';

test('opens the planned operation from a Telegram deep link', async ({ page, user, portfolio }) => {
  const account = portfolio.account('Зарплатный');
  const operation = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '500',
    date: '2027-06-15',
    accountId: account.id,
  });
  await page.goto('/?operation=' + operation.id + '&portfolio=' + portfolio.id);
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  await expect(dialog.locator('input[name="amount"]')).toHaveValue('500');
  await expect(page).not.toHaveURL(/operation=/);
});

test('opens a portfolio from an ownership transfer deep link', async ({ page, user, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  const transferred = await createPortfolio(user.api, { name: 'Полученный портфель' });
  await page.goto('/?portfolio=' + transferred.id);
  await expect(page.getByRole('heading', { name: 'Полученный портфель', exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/portfolio=/);
});
