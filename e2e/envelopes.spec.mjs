import { button, expect, test } from './fixtures.mjs';

test('creates, edits and removes a budget envelope and updates free money', async ({ page, portfolio }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await button(page, 'Счета').click();
  const section = page.locator('.envelopes');
  await expect(section).toBeVisible();
  await expect(section).toContainText('Бюджетов-конвертов пока нет');
  await expect(section.getByLabel('Категория')).toHaveCount(0);
  await section.getByRole('button', { name: 'Добавить конверт', exact: true }).click();
  await section.getByLabel('Категория').selectOption(portfolio.category('Продукты').id);
  await section.getByLabel('Сумма, ₽').fill('3000');
  await button(page, 'Сохранить конверт').click();
  await expect(section).toContainText('Конверт сохранён.');
  await expect(section).toContainText('3 000 ₽');
  await expect(page.locator('.metrics')).toContainText('297 000 ₽');
  await expect(section.getByLabel('Категория')).toHaveCount(0);
  await section.getByRole('button', { name: /Изменить: Продукты/ }).click();
  await section.getByLabel('Сумма, ₽').fill('4000');
  await button(page, 'Сохранить конверт').click();
  await expect(section).toContainText('4 000 ₽');
  await expect(page.locator('.metrics')).toContainText('296 000 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/envelopes.png', fullPage: true });
  await section.getByRole('button', { name: 'Удалить конверт' }).click();
  await expect(section).toContainText('Бюджетов-конвертов пока нет');
  await expect(page.locator('.metrics')).toContainText('300 000 ₽');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});
