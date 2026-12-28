import { goToSection, button, expect, test } from './fixtures.mjs';

test('creates, edits and removes a budget envelope and updates free money', async ({ page, portfolio }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await goToSection(page, 'Счета');
  await page.locator('#tab-budget').click();
  const section = page.locator('.envelopes');
  await expect(section).toBeVisible();
  await expect(section).toContainText('Бюджетов-конвертов пока нет');
  await section.getByRole('button', { name: 'Добавить конверт', exact: true }).click();
  await section.getByLabel('Категория').selectOption(portfolio.category('Продукты').id);
  await section.getByLabel('Сумма, ₽').fill('3000');
  await button(page, 'Сохранить конверт').click();
  await expect(section).toContainText('Конверт сохранён.');
  await expect(section).toContainText('3 000 ₽');
  await expect(page.locator('.metrics')).toContainText('297 000 ₽');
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

for (const width of [390, 1280]) {
  test('copies and applies a portfolio budget at ' + width, async ({ page, portfolio }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    await page.goto('/');
    await goToSection(page, 'Счета');
    await page.locator('#tab-budget').click();
    const section = page.locator('.envelopes');
    const click = (name) => section.getByRole('button', { name, exact: true }).click();
    await click('Добавить конверт');
    await section.getByLabel('Категория').selectOption(portfolio.category('Продукты').id);
    await section.getByLabel('Сумма, ₽').fill('3000');
    await click('Сохранить конверт');
    await expect(section.locator('li')).toHaveCount(1);
    const month = section.getByLabel('Месяц бюджета');
    await month.fill('2027-01');
    await click('Из прошлого месяца');
    await click('Сохранить суммы');
    await expect(section.locator('li')).toHaveCount(2);
    await click('Заполнить месяц');
    await section.locator('.envelopes-batch').getByLabel('Продукты').fill('4200');
    await click('Сохранить как шаблон');
    await expect(section).toContainText('Шаблон сохранён.');
    await month.fill('2027-02');
    await click('Из шаблона');
    await click('Сохранить суммы');
    await expect(section.locator('li')).toHaveCount(3);
    await expect(section).toContainText('4 200 ₽');
    expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
