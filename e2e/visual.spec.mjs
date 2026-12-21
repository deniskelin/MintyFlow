import { apiPost, goToSection, button, expect, seedSalaryHistory, test } from './fixtures.mjs';

// Keep the visible part of the email stable while each registration stays unique.
test.use({ userPrefix: 'user-12345678' });

const viewports = [
  { name: '375x812', width: 375, height: 812 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1440x900', width: 1440, height: 900 },
];

const themes = ['light', 'dark'];

async function contrastOf(locator) {
  return locator.evaluate((element) => {
    const parse = (value) => {
      const match = value.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
      if (!match) return null;
      return {
        r: Number(match[1]),
        g: Number(match[2]),
        b: Number(match[3]),
        a: match[4] === undefined ? 1 : Number(match[4]),
      };
    };
    const blend = (foreground, background) => ({
      r: foreground.r * foreground.a + background.r * (1 - foreground.a),
      g: foreground.g * foreground.a + background.g * (1 - foreground.a),
      b: foreground.b * foreground.a + background.b * (1 - foreground.a),
      a: 1,
    });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const normalized = value / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const style = getComputedStyle(element);
    const foreground = parse(style.color);
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const background = parse(getComputedStyle(node).backgroundColor);
      if (background && background.a > 0) {
        layers.push(background);
        if (background.a === 1) break;
      }
    }
    let background = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) background = blend(layer, background);
    const finalForeground = blend(foreground, background);
    const left = luminance(finalForeground);
    const right = luminance(background);
    return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
  });
}

async function openOverview(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  await goToSection(page, 'Сводный обзор');
  await expect(page.locator('.tile-free')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({
    content:
      '*,*::before,*::after{animation:none!important;transition:none!important;}html{scrollbar-width:none!important;}html::-webkit-scrollbar{display:none!important;}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  return nav;
}

async function verifyAccessibilityAndLayout(page, nav) {
  const overflow = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  expect(overflow.width, 'горизонтальное переполнение').toBeLessThanOrEqual(overflow.viewport);

  await expect(nav).toBeVisible();
  const navButtons = nav.getByRole('button');
  const count = await navButtons.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    await expect(navButtons.nth(index)).toHaveAccessibleName(/.+/);
  }
  const active = nav.locator('[aria-current="page"]');
  await expect(active).toHaveCount(1);
  expect(await contrastOf(active)).toBeGreaterThanOrEqual(4.5);

  const choose = page.getByRole('button', { name: 'Выбрать портфели', exact: true });
  const settings = page.getByRole('button', { name: '⚙ Настроить главную', exact: true });
  await expect(choose).toBeVisible();
  await expect(settings).toBeVisible();
  await expect(settings).toHaveAccessibleName(/Настроить главную/);

  const add = nav.getByRole('button', { name: 'Операция', exact: true });
  await expect(add).toBeVisible();
  await expect(add).toHaveAccessibleName('Операция');
  expect(await contrastOf(add)).toBeGreaterThanOrEqual(4.5);

  const compact = page.viewportSize().width <= 720;
  const overview = nav.getByRole('button', { name: compact ? 'Главная' : 'Сводный обзор', exact: true });
  const operations = nav.getByRole('button', { name: compact ? 'Календарь' : 'Операции', exact: true });
  await operations.focus();
  await page.keyboard.press('Enter');
  await expect(operations).toHaveAttribute('aria-current', 'page');
  await overview.click();
  await expect(overview).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.tile-free')).toBeVisible();

  await choose.hover();
  expect(await contrastOf(choose)).toBeGreaterThanOrEqual(4.5);
  await page.mouse.move(0, 0);
}

async function prepareScreen(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({
    content:
      '*,*::before,*::after{animation:none!important;transition:none!important;}html{scrollbar-width:none!important;}html::-webkit-scrollbar{display:none!important;}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

for (const viewport of viewports) {
  for (const theme of themes) {
    test(`visual overview ${viewport.name} ${theme}`, async ({ page, portfolio }) => {
      expect(portfolio.account('Зарплатный')).toBeTruthy();
      const nav = await openOverview(page, viewport, theme);
      await verifyAccessibilityAndLayout(page, nav);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('.tile-free')).toBeVisible();
      const limits = page.locator('.card-table:visible');
      await expect(limits).toBeVisible();
      expect(await limits.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect(page).toHaveScreenshot(`overview-${viewport.name}-${theme}.png`, {
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.002,
      });
    });

    test(`visual screens ${viewport.name} ${theme}`, async ({ page, user, portfolio }) => {
      expect(portfolio.account('Зарплатный')).toBeTruthy();
      // Эталоны рабочих экранов сняты без разовых подсказок первого посещения.
      await apiPost(user.api, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });
      await seedSalaryHistory(user.api, portfolio);
      const screens = [
        {
          name: 'operations',
          open: async () => {
            await goToSection(page, 'Операции');
            await expect(page.locator('button.ledger-row').first()).toBeVisible();
          },
          fullPage: true,
        },
        {
          name: 'accounts',
          open: async () => {
            await goToSection(page, 'Счета');
            await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
          },
          fullPage: true,
        },
        {
          name: 'calendar',
          open: async () => {
            await goToSection(page, 'Прогноз');
            await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
          },
          fullPage: true,
        },
        {
          name: 'analytics',
          open: async () => {
            await goToSection(page, 'Аналитика');
            await expect(page.locator('.figure').first()).toBeVisible();
          },
          fullPage: true,
        },
        {
          name: 'operation-form',
          open: async () => {
            await page
              .getByRole('button', { name: 'Операция', exact: true })
              .filter({ visible: true })
              .last()
              .click();
            if (page.viewportSize().width <= 720) await button(page, 'Запланировать').click();
            await expect(page.locator('dialog[open]')).toBeVisible();
          },
          fullPage: false,
        },
      ];
      for (const screen of screens) {
        await prepareScreen(page, viewport, theme);
        await screen.open();
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        await expect(page).toHaveScreenshot(`${screen.name}-${viewport.name}-${theme}.png`, {
          fullPage: screen.fullPage,
          animations: 'disabled',
          caret: 'hide',
          maxDiffPixelRatio: 0.002,
        });
      }
    });
  }
}
