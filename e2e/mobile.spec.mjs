import { goToSection, applyPeriod, button, expect, fill, fillDate, seedSalaryHistory, test } from './fixtures.mjs';

const scrollTop = (page) => page.evaluate(() => document.documentElement.scrollTop);

async function openPortfolio(page, name = 'Семья') {
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Счета', exact: true })).toBeVisible();
  await page
    .getByRole('list', { name: 'Доступные портфели' })
    .getByRole('link', { name: new RegExp(name) })
    .click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function contrastOf(locator) {
  return locator.evaluate((element) => {
    const parse = (value) =>
      value
        .match(/\d+(\.\d+)?/g)
        .slice(0, 3)
        .map(Number);
    const lum = (rgb) => {
      const [r, g, b] = rgb.map((v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const fg = lum(parse(getComputedStyle(element).color));
    const bg = lum(parse(getComputedStyle(element.closest('button')).backgroundColor));
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
}

test('mobile navigation resets scroll and keeps 320px layout compact', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openPortfolio(page);
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();

  await page.setViewportSize({ width: 320, height: 568 });

  await goToSection(page, 'Сводный обзор');
  await expect(page.locator('.home-briefing')).toBeVisible();
  await expect(page.locator('.tile-free')).toBeVisible();

  const header = await page.locator('.screen-path').boundingBox();
  expect(header.height).toBeLessThanOrEqual(56);
  await expect(page.locator('.screen-path .screen-path-brand')).toBeVisible();
  await expect(page.locator('.screen-path .screen-path-brand-label')).toHaveText('MintyFlow');
  await expect(page.locator('button.profile')).toBeVisible();

  const choices = page.locator('.choices');
  expect(await choices.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
    await choices.evaluate((el) => el.clientWidth),
  );
  const family = choices.locator('button').filter({ hasText: 'Семья' }).first();
  await expect(family).toBeVisible();
  await expect(family).toContainText('Владелец');
  const [familyBox, choicesBox] = [await family.boundingBox(), await choices.boundingBox()];
  expect(familyBox.x).toBeGreaterThanOrEqual(choicesBox.x);
  expect(familyBox.x + familyBox.width).toBeLessThanOrEqual(choicesBox.x + choicesBox.width + 1);

  const create = page.locator('button.new-portfolio').filter({ visible: true }).first();
  await expect(create).toHaveAttribute('aria-label', 'Создать портфель');
  await expect(create.locator('svg')).toBeVisible();
  expect((await create.innerText()).replace(/\s+/g, ' ').trim()).not.toMatch(/^[＋+]$/);

  const caption = page.locator('.choices [aria-pressed="true"] small').first();
  await expect(caption).toBeVisible();
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await contrastOf(caption)).toBeGreaterThanOrEqual(4.5);
  }
  await page.emulateMedia({ colorScheme: 'light' });

  await expect(page.getByText('Свободные деньги', { exact: true }).filter({ visible: true })).toHaveCount(1);
  if (await page.locator('.tile-end').count()) {
    expect(await page.locator('.tile-end').evaluate((el) => getComputedStyle(el).backgroundImage)).not.toContain(
      'gradient',
    );
  }
  const navBox = await page.locator('nav.workspace-nav').boundingBox();
  const firstMetric = page.locator('.tile-room').first();
  const metricTitle = await firstMetric.locator('.home-figure-label').boundingBox();
  const metricAmount = await firstMetric.locator('strong').boundingBox();
  expect(metricTitle.y + metricTitle.height).toBeLessThanOrEqual(navBox.y + 1);
  expect(metricAmount.y + metricAmount.height).toBeLessThanOrEqual(navBox.y + 1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.scrollTo(0, 800));
  await openPortfolio(page);
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await expect.poll(() => scrollTop(page)).toBe(0);

  await page.evaluate(() => document.documentElement.scrollTo(0, 500));
  await goToSection(page, 'Операции');
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
  await expect.poll(() => scrollTop(page)).toBe(0);
});

test('mobile forecast keeps day context, readable cells and period actions', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await page.setViewportSize({ width: 320, height: 568 });
  await goToSection(page, 'Прогноз');
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();

  const cell13 = page.locator('.cal-grid [data-date="2026-12-13"] .cal-pick');
  expect(await cell13.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
  const firstBox = await page.locator('.cal-grid [data-date="2026-12-01"]').boundingBox();
  const navBox = await page.locator('nav.workspace-nav').boundingBox();
  expect(firstBox.y + firstBox.height).toBeLessThanOrEqual(navBox.y + 1);

  await page.locator('.cal-period .period-trigger').click();
  const pop = page.locator('.picker-popover');
  await pop.getByRole('tab', { name: 'Даты', exact: true }).click();
  await pop.locator('.picker-day:not(.blank):not(:disabled)').nth(9).click();
  await pop.locator('.picker-day:not(.blank):not(:disabled)').nth(15).click();
  await expect(pop.getByRole('button', { name: 'Применить', exact: true })).toBeInViewport();
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.cal-grid [data-date="2026-12-13"] .cal-pick').click();
  const panel = page.locator('.cal-panel');
  await expect(panel.locator('h2')).toBeVisible();
  await expect(panel.locator('h2')).toHaveText('13 декабря');
  await page.keyboard.press('Escape');

  await page.getByLabel('Представление', { exact: true }).selectOption('day');
  await expect(page.locator('.cal-grid')).toBeHidden();
  await expect(page.locator('.cal-panel h2')).toBeVisible();
  await expect(page.locator('.cal-gaps')).toHaveCount(0);

  await page.locator('.cal-period .period-trigger').click();
  const period = page.locator('.picker-popover');
  for (const selector of [
    '.picker-close',
    '.picker-chip',
    '.picker-tab',
    '.picker-nav-btn',
    '.picker-month',
    '.picker-apply',
  ]) {
    const control = period.locator(selector).first();
    if (!(await control.count())) continue;
    const box = await control.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press('Escape');
});

test('mobile operation form and ledger keep actions and amounts visible', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  for (const [width, height] of [
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator('nav.workspace-nav').getByRole('button', { name: 'Операция', exact: true }).click();
    await button(page, 'Запланировать').click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    const dateTrigger = dialog.locator('.date-trigger');
    await expect(dateTrigger).not.toHaveAttribute('aria-required', 'true');
    await expect(dateTrigger).toHaveAccessibleName(/обязательное поле/);
    const save = dialog.getByRole('button', { name: 'Сохранить', exact: true });
    await expect(save).toBeInViewport();
    const box = await save.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
    await dialog.getByLabel('Повторять', { exact: true }).check();
    await expect(save).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }

  await page.setViewportSize({ width: 320, height: 568 });
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Очень длинное название операции для проверки переноса суммы');
  await fill(page, 'amount', '123456.78');
  await fillDate(page, 'date', '2026-12-10');
  await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await button(page, 'Сохранить').click();
  const row = page.locator('.ledger-row').filter({ hasText: 'Очень длинное название' });
  await expect(row).toBeVisible();
  const amount = row.locator(':scope > :nth-child(4)');
  const style = await amount.evaluate((el) => ({
    whiteSpace: getComputedStyle(el).whiteSpace,
    lineHeight: parseFloat(getComputedStyle(el).lineHeight) || 0,
    height: el.getBoundingClientRect().height,
  }));
  expect(style.whiteSpace).toBe('nowrap');
  expect(style.height).toBeLessThanOrEqual(style.lineHeight * 1.6);
  expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
});

test('mobile accessible names, dialog focus trap and settings targets', async ({ page, user, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await expect(page.locator('button.profile')).toHaveAccessibleName(new RegExp(user.email));

  const settings = page
    .getByRole('button', { name: /Настроить главную/ })
    .filter({ visible: true })
    .last();
  await settings.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open]'))).toBe(true);
  }
  const controls = dialog.locator('.widget-option button');
  for (let i = 0; i < Math.min(await controls.count(), 3); i++) {
    const box = await controls.nth(i).boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(settings).toBeFocused();

  const operation = page.locator('nav.workspace-nav').getByRole('button', { name: 'Операция', exact: true });
  await operation.focus();
  await page.keyboard.press('Enter');
  await button(page, 'Расход').press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name=amount]')).toBeFocused();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(operation).toBeFocused();

  await goToSection(page, 'Прогноз');
  const day = page.locator('.cal-grid [data-date="2026-12-13"] .cal-pick');
  const visible = (await day.innerText()).replace(/\s+/g, ' ').trim();
  expect(visible.length).toBeGreaterThan(0);
  const pattern = visible.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s\\u00a0]+');
  await expect(day).toHaveAccessibleName(new RegExp(pattern));
});

test('mobile analytics covers every report section, drilldown and working period', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await page.setViewportSize({ width: 390, height: 844 });
  await goToSection(page, 'Аналитика');
  const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
  await applyPeriod(page, page.locator('.analytics-period .period-trigger'), '2026-12-01', '2026-12-31');
  await expect(page.locator('.figure').first()).toContainText('145 000 ₽');
  await page.locator('.figure').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('dialog .dismiss').click();

  await mode.selectOption('monthly');
  const bar = page.locator('.bar-set').first();
  await expect(bar).toContainText('Декабрь 2026');
  await expect(bar).not.toContainText('2026-12');
  await bar.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('dialog .dismiss').click();

  await mode.selectOption('categories');
  await expect(page.locator('.reports')).toContainText('Расходы по категориям');
  await mode.selectOption('credit');
  await expect(page.locator('.reports')).toContainText('Структура задолженности');
  const creditRow = page.locator('.reports .account-row').first();
  await creditRow.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('dialog .dismiss').click();

  await mode.selectOption('capital');
  const accent = await page
    .locator('.reports input[type=range]')
    .evaluate((el) => getComputedStyle(el).accentColor);
  expect(accent).toBe('rgb(5, 124, 89)');

  await applyPeriod(page, page.locator('.analytics-period .period-trigger'), '2026-11-01', '2026-11-30');
  await page.reload();
  await goToSection(page, 'Аналитика');
  await expect(page.locator('.analytics-period .period-trigger')).toContainText('01.11.2026 — 30.11.2026');
  await page.locator('.analytics-period .period-clear').click();
  await expect(page.locator('.analytics-period .period-trigger')).toContainText('Декабрь 2026');
});
