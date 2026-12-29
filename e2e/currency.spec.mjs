import { readFile } from 'node:fs/promises';
import { backToAccounts } from './account-page.mjs';
import {
  applyPeriod,
  openJournalTools,
  button,
  createPortfolio,
  expect,
  fill,
  fillDate,
  goToSection,
  returnToPortfolio,
  test,
} from './fixtures.mjs';

for (const width of [390, 1440])
  test('Валютная оценка и экспорт · ' + width, async ({ page, user }) => {
    await page.setViewportSize({ width, height: 900 });
    await createPortfolio(user.api, { name: 'Валюты' });
    await page.goto('/');
    await goToSection(page, 'Портфели');
    await page
      .getByRole('list', { name: 'Доступные портфели' })
      .getByRole('link', { name: /Валюты/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Валюты', exact: true })).toBeVisible();
    await button(page, 'Добавить счёт').click();
    await fill(page, 'name', 'Доллары');
    await fillDate(page, 'opening', '2025-01-01');
    await page.locator('select[name=currency]').selectOption('USD');
    await fill(page, 'rate', '90,50');
    await fill(page, 'balance', '10');
    await button(page, 'Создать счёт').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Доллары', exact: true })).toBeVisible();
    await returnToPortfolio(page, 'Валюты');
    await page.locator('.account-row').filter({ hasText: 'Доллары' }).click();
    const panel = page.locator('.account-inspector');
    await expect(panel).toContainText('10 USD');
    await expect(panel).toContainText('90,5 ₽ · 2025-01-01');
    await panel.getByLabel('Действие').selectOption('EXPENSE');
    await panel.locator('[name=date]').fill('2025-01-02');
    await panel.locator('[name=name]').fill('Книга');
    await panel.locator('[name=minor]').fill('2');
    await button(panel, 'Записать').click();
    await expect(panel).toContainText('8 USD');
    await panel.getByLabel('Действие').selectOption('PLAN_EXPENSE');
    await panel.locator('[name=date]').fill('2099-01-01');
    await panel.locator('[name=name]').fill('Подписка');
    await panel.locator('[name=minor]').fill('1');
    await button(panel, 'Записать').click();
    const planned = panel.locator('.account-posting').filter({ hasText: 'Подписка' });
    await expect(planned).toContainText('90,50 ₽');
    await panel.locator('[name=date]').fill('2025-01-03');
    await panel.locator('[name=rate]').fill('100');
    await button(panel, 'Записать').click();
    await expect(panel).toContainText('800 ₽');
    await expect(planned).toContainText('100 ₽');
    await expect(panel).toContainText('100 ₽ · 2025-01-03');
    await expect(panel).toContainText('-2 USD × 90,5 ₽ · 2025-01-01');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await backToAccounts(page);
    await goToSection(page, 'Операции');
    await openJournalTools(page);
    await button(page, 'Экспорт').click();
    await applyPeriod(page, page.locator('dialog .file-period .period-trigger'), '2025-01-01', '2025-01-03');
    await page.getByLabel('Формат файла').selectOption('json');
    const event = page.waitForEvent('download');
    await button(page, 'Скачать файл').click();
    const rows = JSON.parse(await readFile(await (await event).path(), 'utf8')).operations;
    expect(rows.find((r) => r.kind === 'EXPENSE')).toMatchObject({
      amount: '-18100',
      valuation: { currency: 'USD', minor: '-200', micros: '90500000', rateDate: '2025-01-01' },
      comment: '2,00 USD × 90,500000 ₽ · 2025-01-01',
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
