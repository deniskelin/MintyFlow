import {
  addAccount,
  addOperation,
  applyPeriod,
  confirmOperation,
  createPortfolio,
  getPortfolio,
  goToSection,
  seedSalaryHistory,
  expect,
  test,
} from './fixtures.mjs';
import { contrastOf } from './contrast.mjs';

const fixedNow = new Date('2026-12-12T12:00:00');

function parseColor(value) {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((symbol) => symbol + symbol).join('') : hex[1];
    return [0, 2, 4].map((offset) => Number.parseInt(digits.slice(offset, offset + 2), 16));
  }
  const rgb = value.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/);
  if (!rgb) throw new Error('Не удалось разобрать цвет: ' + value);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
}

function luminance(value) {
  const [r, g, b] = parseColor(value).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground, background) {
  const left = luminance(foreground);
  const right = luminance(background);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

test('shows income, plan variance, capital trends and a capital goal', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await expect(page.locator('nav.workspace-nav [aria-current="page"]')).toHaveCount(1);
  const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
  await applyPeriod(page, page.locator('.analytics-period .period-trigger'), '2026-12-01', '2026-12-31');
  await expect(page.locator('.figure').first()).toContainText('145 000 ₽');
  await mode.selectOption('plan');
  const comparison = page.locator('.comparison').filter({ hasText: 'Зарплата' });
  await comparison.locator('summary').click();
  await expect(comparison).toContainText('160 000 ₽');
  await expect(comparison).toContainText('−15 000 ₽');
  await expect(comparison).toContainText('90,63%');
  await expect(comparison).toContainText('Зарплатный');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/analytics.png', fullPage: true });
  await mode.selectOption('capital');
  await expect(page.locator('.trend polyline')).toHaveCount(3);
  await mode.selectOption('forecast');
  await page.getByLabel('Целевой капитал, ₽').fill('1000');
  await expect(page.locator('.reports')).toContainText('Дата достижения цели');
  await page.locator('.analytics-period .period-clear').click();
});

test('combines section and period in one panel and refreshes the report after period changes', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await expect(page.locator('.figure').first()).toContainText('145 000 ₽');
  const controls = page.locator('.report-controls');
  const mode = controls.getByRole('combobox', { name: 'Раздел аналитики' });
  const trigger = controls.locator('.analytics-period .period-trigger');
  await expect(mode).toBeVisible();
  await expect(trigger).toBeVisible();
  await expect(controls).toContainText('Раздел');
  await expect(controls).toContainText('Период');
  const modeBox = await mode.boundingBox();
  const triggerBox = await trigger.boundingBox();
  expect(Math.abs(modeBox.y - triggerBox.y)).toBeLessThan(12);

  await trigger.focus();
  await page.keyboard.press('Enter');
  const popover = page.locator('.picker-popover');
  await expect(popover).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.picker-popover'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await applyPeriod(page, trigger, '2026-11-01', '2026-11-30');
  await expect(trigger).toContainText('01.11.2026 — 30.11.2026');
  await expect(page.locator('.figure').first()).toContainText('0 ₽');
  const clear = page.locator('.analytics-period .period-clear');
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(trigger).toContainText('Декабрь 2026');
  await expect(page.locator('.figure').first()).toContainText('145 000 ₽');
});

test('analytics follows all active, several and one selected portfolio', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  const second = await createPortfolio(user.api, { name: 'Отпуск' });
  await addAccount(user.api, second.id, {
    name: 'Наличные',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '50000',
  });
  const cash = (await getPortfolio(user.api, second.id)).accounts.find((item) => item.name === 'Наличные');
  const income = await addOperation(user.api, second.id, {
    name: 'Премия',
    kind: 'INCOME',
    amount: '25000',
    date: '2026-12-05',
    accountId: cash.id,
    done: false,
  });
  await confirmOperation(user.api, second.id, income.id, {
    date: '2026-12-06',
    amount: '25000',
    accountId: cash.id,
  });
  const third = await createPortfolio(user.api, { name: 'Пустой' });
  expect(third.id).toBeTruthy();

  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await expect(page.locator('.home-title')).toContainText('Все активные портфели');
  await expect(page.locator('.figure').first()).toContainText('170 000 ₽');

  const openSelection = async () => {
    await page.getByRole('button', { name: 'Выбрать портфели', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByRole('heading', { name: 'Выбрать портфели', exact: true })).toBeVisible();
    return dialog;
  };

  let dialog = await openSelection();
  await dialog.getByLabel('Семья', { exact: true }).uncheck();
  await dialog.getByLabel('Пустой', { exact: true }).uncheck();
  await expect(dialog.getByLabel('Отпуск', { exact: true })).toBeChecked();
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('.home-title')).toContainText('Отпуск');
  await expect(page.locator('.figure').first()).toContainText('25 000 ₽');

  dialog = await openSelection();
  await dialog.getByLabel('Семья', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('.home-title')).toContainText('Выбрано портфелей');
  await expect(page.locator('.home-title')).toContainText('2 / 3');
  await expect(page.locator('.figure').first()).toContainText('170 000 ₽');

  dialog = await openSelection();
  await dialog.getByLabel('Все активные портфели', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('.home-title')).toContainText('Все активные портфели');
  await expect(page.locator('.figure').first()).toContainText('170 000 ₽');
});

test('numbers series, keeps categories and trend patterns distinct, and supports keyboard drilldown', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  const salary = portfolio.account('Зарплатный');
  const food = portfolio.category('Продукты');
  const dacha = portfolio.category('Дача');
  expect(food).toBeTruthy();
  expect(dacha).toBeTruthy();
  for (const [name, amount, categoryId, tags] of [
    ['Продукты декабря', '30000', food.id, ['Семья', 'Отпуск']],
    ['Дача декабря', '12000', dacha.id, ['Отпуск']],
  ]) {
    const operation = await addOperation(user.api, portfolio.id, {
      name,
      kind: 'EXPENSE',
      amount,
      date: '2026-12-12',
      accountId: salary.id,
      categoryId,
      tags,
      done: false,
    });
    await confirmOperation(user.api, portfolio.id, operation.id, {
      date: '2026-12-12',
      amount,
      accountId: salary.id,
    });
  }

  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
  await mode.selectOption('categories');

  const rings = page.locator('.reports .ring-section');
  await expect(rings).toHaveCount(2);
  await expect(rings.first()).toContainText('Расходы по категориям');
  await expect(rings.nth(1)).toContainText('Расходы по тегам');
  await expect(rings.first().locator('svg.ring')).toHaveAttribute('role', 'img');
  await expect(rings.first().locator('svg.ring')).toHaveAccessibleName('Расходы по категориям');
  await expect(rings.first().locator('circle.ring-segment')).toHaveCount(2);
  await expect(rings.nth(1).locator('circle.ring-segment')).toHaveCount(2);
  const sectorNumbers = (await rings.first().locator('svg.ring .ring-label').allTextContents()).map((value) =>
    value.trim(),
  );
  const legendNumbers = (await rings.first().locator('.series-marker').allTextContents()).map((value) =>
    value.trim(),
  );
  expect(sectorNumbers).toEqual(['1', '2']);
  expect(legendNumbers).toEqual(sectorNumbers);
  await expect(rings.first().locator('circle.ring-segment title')).toHaveText([
    /^1\. Продукты · 30\s000\s₽$/,
    /^2\. Дача · 12\s000\s₽$/,
  ]);
  await expect(rings.first().locator('.series-row').nth(0)).toContainText('Продукты');
  await expect(rings.first().locator('.series-row').nth(0)).toContainText('30 000 ₽');
  await expect(rings.first().locator('.series-row').nth(1)).toContainText('Дача');
  await expect(rings.first().locator('.series-row').nth(1)).toContainText('12 000 ₽');
  expect(
    await rings
      .first()
      .locator('.series-marker')
      .evaluateAll((items) => items.map((item) => getComputedStyle(item).borderTopColor)),
  ).toHaveLength(2);

  const legendButton = rings.first().locator('.series-row').first();
  await legendButton.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Продукты', exact: true })).toBeVisible();
  await expect(dialog).toContainText('30 000 ₽');
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(legendButton).toBeFocused();

  await mode.selectOption('capital');
  await expect(page.locator('.trend polyline')).toHaveCount(3);
  await expect(page.locator('.trend-keys button')).toHaveCount(3);
  await expect(page.locator('.trend-keys .series-marker')).toHaveText(['1', '2', '3']);
  await expect(page.locator('.trend-keys .series-swatch')).toHaveCount(3);
  const dashes = await page
    .locator('.trend polyline')
    .evaluateAll((items) => items.map((item) => item.getAttribute('stroke-dasharray') || ''));
  expect(new Set(dashes).size).toBe(3);
  const firstKey = page.locator('.trend-keys button').first();
  await expect(firstKey).toHaveAttribute('aria-pressed', 'true');
  await firstKey.click();
  await expect(page.locator('.trend polyline')).toHaveCount(2);
  await expect(firstKey).toHaveAttribute('aria-pressed', 'false');
  await firstKey.click();
  await expect(page.locator('.trend polyline')).toHaveCount(3);
  await expect(page.locator('.trend-day')).toHaveAccessibleName(/Открыть день в календаре/);
  await expect(page.locator('.trend-day svg')).toHaveCount(1);

  await mode.selectOption('forecast');
  await expect(page.locator('.trend polyline')).toHaveCount(1);
  await expect(page.locator('.trend-keys .series-marker')).toHaveText(['1']);
  await expect(page.locator('.trend-keys .series-swatch line')).not.toHaveAttribute('stroke-dasharray');
  await page.getByLabel('Целевой капитал, ₽').fill('1000');
  await expect(page.locator('.goal-result')).toContainText('Дата достижения цели');
});

test('plan and fact disclosure works with keyboard at desktop and phone target heights', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await page.getByRole('combobox', { name: 'Раздел аналитики' }).selectOption('plan');
  const comparison = page.locator('.comparison').filter({ hasText: 'Зарплата' });
  const summary = comparison.locator('summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('svg')).toHaveCount(1);
  await expect(summary.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(32);
  await expect(comparison).toHaveJSProperty('open', false);
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(comparison).toHaveJSProperty('open', true);
  await expect(summary).toBeFocused();
  await expect(comparison).toContainText('160 000 ₽');
  await expect(comparison).toContainText('−15 000 ₽');
  await expect(comparison).toContainText('90,63%');
  await page.keyboard.press('Space');
  await expect(comparison).toHaveJSProperty('open', false);
  await expect(summary).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
  await page.keyboard.press('Enter');
  await expect(comparison).toHaveJSProperty('open', true);
  await expect(summary).toBeFocused();
});

test('chart palette follows manual theme over system theme and keeps contrast', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.figure').first()).toBeVisible();
  const readTheme = () =>
    page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const sheet = document.querySelector('.reports .sheet');
      const bar = document.querySelector('.reports .bar-fill');
      return {
        theme: document.documentElement.dataset.theme,
        mode: document.documentElement.dataset.mode,
        surface: sheet ? getComputedStyle(sheet).backgroundColor : '',
        surfaceVar: root.getPropertyValue('--surface').trim(),
        charts: [1, 2, 3, 4, 5, 6].map((index) => root.getPropertyValue('--chart-' + index).trim()),
        bar: bar ? getComputedStyle(bar).backgroundColor : '',
      };
    });
  const checkTheme = async (expected) => {
    const expectedSurface = expected === 'dark' ? 'rgb(22, 39, 38)' : 'rgb(255, 255, 255)';
    await expect.poll(async () => (await readTheme()).surface).toBe(expectedSurface);
    const values = await readTheme();
    expect(values.theme).toBe(expected);
    expect(parseColor(values.surfaceVar)).toEqual(parseColor(expectedSurface));
    expect(values.surface).toBe(expectedSurface);
    for (const chart of values.charts) {
      expect(chart).toMatch(/^#[0-9a-f]{6}$/i);
      expect(contrastRatio(chart, values.surface)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(chart, values.surface)).toBeGreaterThanOrEqual(4.5);
    }
    const first = values.charts[0];
    const rgb = parseColor(first);
    expect(values.bar).toBe(`rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`);
    expect(await contrastOf(page.locator('.reports .figure').first())).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(page.locator('.reports small').first())).toBeGreaterThanOrEqual(4.5);
    return values;
  };

  const dark = await checkTheme('dark');
  const theme = page.locator('.workspace-sidebar .shell-appearance');
  await theme.getByRole('radio', { name: 'Светлая', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const light = await checkTheme('light');
  expect(light.charts).not.toEqual(dark.charts);

  await theme.getByRole('radio', { name: 'Тёмная', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const manualDark = await checkTheme('dark');
  expect(manualDark.charts).toEqual(dark.charts);

  await theme.getByRole('radio', { name: 'Системная', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await checkTheme('light');
});

test('selected portfolio survives period change and manual theme works on phone', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/');
  await goToSection(page, 'Аналитика');
  await page.locator('nav.workspace-nav').getByRole('link', { name: 'Ещё', exact: true }).click();
  const menu = page.locator('.capabilities .navigation-menu');
  const theme = menu.locator('.appearance-switcher');
  await expect(theme).toBeVisible();
  await theme.getByRole('radio', { name: 'Светлая', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await goToSection(page, 'Аналитика');
  await applyPeriod(page, page.locator('.analytics-period .period-trigger'), '2026-11-01', '2026-11-30');
  await page.reload();
  await goToSection(page, 'Аналитика');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.analytics-period .period-trigger')).toContainText('01.11.2026 — 30.11.2026');
});
