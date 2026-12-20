import {
  addAccount,
  addTransfer,
  apiGet,
  apiPost,
  button,
  confirmTransfer,
  createPortfolio,
  expect,
  getPortfolio,
  test,
} from './fixtures.mjs';

test('a hidden loan retains the overdue remainder and available spending after partial payment', async ({
  user,
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const { api } = user;
  const { id } = await createPortfolio(api, { name: 'Декабрь' });
  const from = await addAccount(api, id, { name: 'Карта', balance: '50000' });
  const to = await addAccount(api, id, { name: 'Ипотека', base: 'LOAN', balance: '-20000' });
  await addTransfer(api, {
    from: from.id,
    to: to.id,
    date: '2026-12-09',
    transfer: 'LOAN_PAYMENT',
    amount: '20000',
    interest: '900000',
    fee: '1000',
  });
  const loan = (await getPortfolio(api, id)).rows.find((r) => r.transfer === 'LOAN_PAYMENT');
  await confirmTransfer(api, loan.group, { amount: '8000', date: '2026-12-10' });
  await page.goto('/');
  const home = page.locator('.home');
  const room = home.locator('.tile-room strong');
  const warning = home.locator('.loan-overdue');
  await expect(warning).toContainText('Ипотека · Просрочка · 3 дн. · 22 000 ₽');
  await expect(room).toContainText('₽');
  const before = await room.textContent();
  const path = '/api/auth/preferences';
  const settings = await apiGet(api, path);
  await apiPost(api, path, {
    ...settings,
    preferences: { ...settings.preferences, visibility: { loans: 'hide' } },
  });
  await page.reload();
  await expect(room).toHaveText(before);
  await expect(button(home.locator('.home-links'), 'Кредиты и долги')).toHaveCount(0);
  await expect(home.locator('.tile-debt')).toHaveCount(0);
  await expect(warning).toContainText('Ипотека · Просрочка · 3 дн. · 22 000 ₽');
  await warning.getByRole('button').click();
  await expect(page.locator('dialog[open]')).toBeVisible();
});
