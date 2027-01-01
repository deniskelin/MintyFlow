import {
  goToSection,
  button,
  expect,
  goToDateMonth,
  goToYear,
  openPicker,
  seedSalaryHistory,
  test,
} from './fixtures.mjs';

test('date and period pickers support keyboard, limits, reverse range and all-time rules', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');

  const trigger = page.locator('.home-title .as-of .period-trigger');
  await trigger.focus();
  await page.keyboard.press('Enter');
  const pop = page.locator('.picker-popover');
  await expect(pop).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.picker-popover'))).toBe(true);
  const day = pop.locator('.picker-day:not(.blank)').nth(10);
  await day.focus();
  const before = await day.getAttribute('aria-label');
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).not.toBe(before);
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('.picker-popover'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page
    .getByRole('button', { name: /Настроить главную/ })
    .filter({ visible: true })
    .last()
    .click();
  const settings = page.locator('dialog[open]');
  const horizon = settings.getByRole('button', { name: 'Горизонт · Ближайший разрыв' });
  await horizon.click();
  const horizonPicker = page.locator('.picker-popover');
  await expect(horizonPicker.locator('.picker-stepper input')).toHaveValue('12');
  await horizonPicker.locator('.picker-stepper input').fill('24');
  await horizonPicker.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(horizon).toContainText('24 мес.');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  await goToSection(page, 'Аналитика');
  const analyticsTrigger = page.locator('.analytics-period .period-trigger');
  let picker = await openPicker(page, analyticsTrigger);
  await expect(picker.getByRole('button', { name: 'За всё время', exact: true })).toHaveCount(0);
  await picker.getByRole('tab', { name: 'Месяцы', exact: true }).click();
  await goToYear(page, picker, 2026);
  await picker.locator('[data-month="2026-12-01"]').click();
  await goToYear(page, picker, 2029);
  await expect(picker.locator('[data-month="2029-12-01"]')).toBeDisabled();
  await expect(picker.locator('.picker-limit')).toContainText('Максимум 36 месяцев');
  await picker.locator('[data-month="2029-11-01"]').click();
  await picker.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(analyticsTrigger).toContainText('2029');

  picker = await openPicker(page, analyticsTrigger);
  await expect(picker.getByRole('button', { name: 'За всё время', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await goToSection(page, 'Операции');
  const journalTrigger = page.locator('.ledger-filters .period-trigger').first();
  picker = await openPicker(page, journalTrigger);
  await expect(picker.getByRole('button', { name: 'За всё время', exact: true })).toBeVisible();
  await picker.getByRole('tab', { name: 'Даты', exact: true }).click();
  await goToDateMonth(page, picker, '2026-12');
  await picker.locator('[data-date="2026-12-20"]').click();
  await picker.locator('[data-date="2026-12-10"]').click();
  await picker.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(journalTrigger).toContainText('10.12.2026');
  await expect(journalTrigger).toContainText('20.12.2026');
});

test('period picker exposes unique button names in months and dates modes', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  const picker = await openPicker(page, page.locator('.analytics-period .period-trigger'));

  for (const tab of ['Месяцы', 'Даты']) {
    await picker.getByRole('tab', { name: tab, exact: true }).click();
    const names = await picker
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.map((button) =>
          (button.getAttribute('aria-label') || button.textContent || '').replace(/\s+/g, ' ').trim(),
        ),
      );
    const duplicates = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
    expect(duplicates, `${tab}: повторяющиеся доступные имена кнопок`).toEqual([]);
  }
});

test('workspace shows a recoverable error when the portfolio API is unavailable', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await page.route('**/api/portfolios*', (route) => route.abort());
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Не удалось связаться с сервером');
  await page.unroute('**/api/portfolios*');
  await button(page, 'Проверить ещё раз').click();
  await expect(page.locator('.tile-free')).toBeVisible();
});
