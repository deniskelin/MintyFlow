import {
  goToSection,
  applyPeriod,
  button,
  expect,
  fill,
  fillDate,
  goToDateMonth,
  openPicker,
  seedCalendarHistory,
  test,
} from './fixtures.mjs';

test('intraday gap changes when plans change order', async ({ page, user, portfolio }) => {
  await seedCalendarHistory(user.api, portfolio);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await goToSection(page, 'Операции');
  for (const [name, amount] of [
    ['Аренда', '500000'],
    ['Аванс', '200000'],
  ]) {
    await page.locator('.ledger .add-op').click();
    if (name === 'Аванс') await button(page, 'Доход').click();
    await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
    await fill(page, 'name', name);
    await fill(page, 'amount', amount);
    await fillDate(page, 'date', '2027-01-15');
    await button(page, 'Сохранить').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await goToSection(page, 'Прогноз');
  const grid = page.locator('.cal-grid');
  await expect(grid.locator('[data-date]')).toHaveCount(31);
  await grid.locator('[data-date="2026-12-13"] .cal-pick').click();
  await expect(page.locator('.cal-panel')).toContainText('13 декабря');
  await button(page, 'Добавить операцию').click();
  await expect(page.locator('dialog input[name=date]')).toHaveValue('2026-12-13');
  await page.keyboard.press('Escape');
  await page.locator('.cal-panel .dismiss').click();
  for (const [view, count] of [
    ['week', 7],
    ['day', 1],
    ['year', 12],
    ['month', 31],
  ]) {
    await page.getByLabel('Представление', { exact: true }).selectOption(view);
    await expect(page.locator('.cal-grid [data-date],.cal-year button')).toHaveCount(count);
  }
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/calendar-mobile.png' });
  await button(page, 'Вперёд на период').click();
  const gaps = page.locator('.cal-gaps');
  await expect(gaps.locator('summary')).toContainText('Кассовые разрывы');
  await gaps.locator('summary').click();
  await expect(gaps.locator('.cal-gap-row').first()).toContainText('−128 000 ₽');
  await gaps.getByRole('button', { name: /15 января/ }).click();
  await page.locator('.cal-panel').getByRole('button', { name: 'Перенести' }).first().click();
  await fillDate(page, 'calMove', '2027-01-16');
  await expect(page.locator('dialog .cal-chart')).toBeVisible();
  await button(page, 'Подтвердить перенос').click();
  await expect(gaps).toHaveCount(0);
  await button(page, 'Отменить перенос').click();
  await expect(gaps).toHaveCount(1);
  await gaps.locator('summary').click();
  await expect(gaps.locator('.cal-gap-row').first()).toContainText('−128 000 ₽');
  await button(page, 'Назад на период').click();
  await page.getByLabel('Представление', { exact: true }).selectOption('list');
  await expect(page.locator('.month-row')).toHaveCount(12);
  const room = page.locator('.room-values strong');
  await expect(room.first()).toHaveText('169 999,50 ₽');
  await expect(room.last()).toHaveText('666 999,50 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/spending.png' });
  const horizon = page.locator('.spending-picker .period-trigger');
  const applySpending = async (name) => {
    const pop = await openPicker(page, horizon);
    await pop.getByRole('button', { name, exact: true }).click();
    await pop.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(pop).toHaveCount(0);
  };
  await applySpending('Ближайшие 30 дней');
  await expect(room.first()).toHaveText('169 999,50 ₽');
  {
    const pop = await openPicker(page, horizon);
    await pop.getByRole('button', { name: 'До зарплаты', exact: true }).click();
    await pop.getByLabel('Выберите ожидаемое поступление').selectOption({ index: 1 });
    await pop.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(pop).toHaveCount(0);
  }
  await expect(room.first()).toHaveText('0 ₽');
  {
    const pop = await openPicker(page, horizon);
    await pop.getByRole('button', { name: 'До выбранной даты', exact: true }).click();
    await goToDateMonth(page, pop, '2027-01');
    await pop.locator('[data-date="2027-01-15"]').click();
    await pop.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(pop).toHaveCount(0);
  }
  await expect(room.first()).toHaveText('0 ₽');
  await applyPeriod(page, page.locator('.cal-period .period-trigger'), '2026-12-01', '2029-11-30', 'months');
  await expect(page.locator('.month-row')).toHaveCount(36);
  await page.locator('.month-row').nth(1).click();
  const day = page.locator('[data-day="2027-01-15"]');
  await expect(day.locator('.day-row')).toContainText('−128 000 ₽');
  await expect(day.locator('.day-row')).toContainText('72 000 ₽');
  await day.scrollIntoViewIfNeeded();
  await expect(page.locator('.period-labels')).toBeInViewport();
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/forecast.png' });
  await day.locator('.earlier').click();
  await expect(day.locator('.day-row strong').first()).toHaveText('72 000 ₽');
  await expect(day.locator('.day-row strong').last()).toHaveText('72 000 ₽');
  await expect(room.first()).toHaveText('66 999,50 ₽');
  const resetPeriod = page.locator('.cal-period .period-clear');
  await expect(resetPeriod).toContainText('Сбросить');
  await expect(resetPeriod).toHaveAccessibleName('Сбросить период');
  await expect(page.locator('.cal-period .period-field .period-clear')).toHaveCount(0);
  await resetPeriod.click();
  await expect(resetPeriod).toHaveCount(0);
  await goToSection(page, 'Портфели');
});
