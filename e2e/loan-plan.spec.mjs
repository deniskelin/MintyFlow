import { addAccount, apiGet, button, expect, openPortfolioAccounts, test } from './fixtures.mjs';

test('previews a bank schedule without changing the ledger, applies it and keeps history', async ({
  page,
  portfolio,
  user,
}) => {
  const loan = await addAccount(user.api, portfolio.id, { name: 'Ипотека', base: 'LOAN', balance: '-5000' });
  const plan = () => apiGet(user.api, '/api/portfolios/' + portfolio.id + '/loans/' + loan.id);
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-credits').click();
  await button(page, 'График платежей').click();
  const previewImport = async () => {
    await button(page, 'Условия, пересчёт и импорт').click();
    await page.getByLabel('Способ ввода').selectOption('import');
    await page.getByLabel('Строки графика').fill('15.01.2027;2500;100;0\n15.02.2027;2500;50;5');
    await button(page, 'Проверить график').click();
    await button(page, 'Посмотреть изменения').click();
    await button(page, 'Сравнить с текущим планом').click();
  };
  await previewImport();
  await expect(page.getByLabel('Последствия изменения')).toContainText('добавить 2');
  expect((await plan()).revision).toBe(0);
  await button(page, 'Применить изменения').click();
  await expect(page.locator('.loan-plan')).toHaveCount(0);
  expect((await plan()).history).toHaveLength(1);
  await button(page, 'График платежей').click();
  await expect(page.locator('.loan-plan')).toContainText('Версия 1');
  await previewImport();
  await expect(page.getByLabel('Последствия изменения')).toContainText('добавить 0, изменить 0, убрать 0');
  await button(page, 'Применить изменения').click();
  await expect(page.locator('.loan-plan')).toHaveCount(0);
  expect((await plan()).rows).toHaveLength(2);
});
