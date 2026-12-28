import { apiPost, button, expect, openPortfolioAccounts, test } from './fixtures.mjs';
test('new draw uses both known limits by default', async ({ user, portfolio, page }) => {
  const from = portfolio.account('Зарплатный').id,
    to = portfolio.account('Кредитка 1').id;
  await apiPost(user.api, '/api/portfolios/transfers', {
    from,
    to,
    date: '2026-12-12',
    amount: '1000000',
    transfer: 'REPAY',
    done: true,
  });
  await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/credit/' + to, {
    mode: 'EACH',
    planning: 'ONLY',
    start: '2026-12-01',
    cap: '1000000',
    eligible: ['WITHDRAW'],
    interestLimit: {
      start: '2026-12-01',
      cap: '5000000',
      applies: ['WITHDRAW'],
      period: 'MONTH',
      days: 30,
      cycle: 30,
    },
    revision: 0,
  });
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-credits').click();
  await button(page, 'Связать со снятием').click();
  const kind = page.locator('select[name=kind]');
  await expect(kind).toHaveValue('BOTH');
  await expect(kind.locator('option')).toHaveCount(6);
  await button(page, 'Сохранить').click();
  await expect(page.locator('.cards .plan-info').filter({ hasText: '19.12.2026' })).toContainText('10 000 ₽');
});
