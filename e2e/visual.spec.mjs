import { contrastOf } from './contrast.mjs';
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
const emptyNotificationSummary = { unread: 0, important: 0, critical: 0, attention: 0, version: 0 };
const notificationRoutes = new WeakSet();

async function prepareVisualPage(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  if (!notificationRoutes.has(page)) {
    await page.route('**/api/notifications/summary', (route) => route.fulfill({ json: emptyNotificationSummary }));
    notificationRoutes.add(page);
  }
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await expect(page.locator('.inbox-bell')).toHaveAccessibleName(/Непрочитанных 0/);
  await page.addStyleTag({
    content:
      '*,*::before,*::after{animation:none!important;transition:none!important;}html{scrollbar-width:none!important;}html::-webkit-scrollbar{display:none!important;}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

function matchesFilter(name, value) {
  const raw = process.env[name];
  if (!raw) return true;
  const values = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return values.length === 0 || values.includes(value);
}

async function openOverview(page, viewport, theme) {
  await prepareVisualPage(page, viewport, theme);
  const nav = page.locator('nav.workspace-nav');
  await goToSection(page, 'Сводный обзор');
  await expect(page.locator('.tile-free')).toBeVisible();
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
  const settings = page.getByRole('button', { name: 'Настроить главную', exact: true });
  await expect(choose).toBeVisible();
  await expect(settings).toBeVisible();
  await expect(settings).toHaveAccessibleName(/Настроить главную/);

  const add = nav.getByRole('button', { name: 'Операция', exact: true });
  await expect(add).toBeVisible();
  await expect(add).toHaveAccessibleName('Операция');
  expect(await contrastOf(add)).toBeGreaterThanOrEqual(4.5);

  const compact = page.viewportSize().width <= 720;
  const overview = nav.getByRole('button', { name: 'Главная', exact: true });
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
  await prepareVisualPage(page, viewport, theme);
}

for (const viewport of viewports) {
  if (!matchesFilter('MINTYFLOW_VISUAL_VIEWPORT', viewport.name)) continue;
  for (const theme of themes) {
    if (!matchesFilter('MINTYFLOW_VISUAL_THEME', theme)) continue;
    if (!process.env.MINTYFLOW_VISUAL_SCREEN)
      test(`visual overview ${viewport.name} ${theme}`, async ({ page, portfolio }) => {
        expect(portfolio.account('Зарплатный')).toBeTruthy();
        const nav = await openOverview(page, viewport, theme);
        await verifyAccessibilityAndLayout(page, nav);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('.tile-free')).toBeVisible();
        const flow = page.locator('.home-flow');
        await expect(flow).toBeVisible();
        expect(await flow.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await expect(page.locator('.home-attention')).toHaveCount(0);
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
            await expect(page.locator('.ledger-row').first()).toBeVisible();
          },
          fullPage: true,
        },
        {
          name: 'accounts',
          open: async () => {
            await goToSection(page, 'Портфели');
            const list = page.getByRole('list', { name: 'Доступные портфели' });
            await expect(list).toBeVisible();
            await list.locator(`a[href="/accounts/${portfolio.id}"]`).click();
            await expect(page).toHaveURL(`/accounts/${portfolio.id}`);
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
      const selectedScreens = screens.filter((screen) => matchesFilter('MINTYFLOW_VISUAL_SCREEN', screen.name));
      expect(selectedScreens.length, 'фильтр MINTYFLOW_VISUAL_SCREEN не выбрал ни одного экрана').toBeGreaterThan(
        0,
      );
      for (const screen of selectedScreens) {
        await prepareScreen(page, viewport, theme);
        await screen.open();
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
