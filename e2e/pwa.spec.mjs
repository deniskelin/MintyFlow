import { contrastOf } from './contrast.mjs';
import { goToSection, button, expect, pwaManifest, test } from './fixtures.mjs';

test('compact navigation, theme settings, search and calendar notice on mobile', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', { name: /Семья/ }).click();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('.portfolio-switcher')).toBeVisible();
    expect((await page.locator('.portfolio-switcher').boundingBox()).height).toBeLessThan(130);
    const settings = page.getByRole('link', { name: 'Настройки портфеля', exact: true });
    await settings.hover();
    await expect.poll(() => contrastOf(settings)).toBeGreaterThanOrEqual(4.5);
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/menu-' + colorScheme + '.png' });
  }
  const bar = page.locator('nav.workspace-nav');
  const tab = (name) => bar.getByRole(name === 'Ещё' ? 'link' : 'button', { name, exact: true });
  await expect(tab('Ещё')).toHaveAttribute('aria-current', 'page');
  await tab('Главная').click();
  await expect(tab('Главная')).toHaveAttribute('aria-current', 'page');
  const dateField = page.locator('.home-title .as-of .period-trigger');
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await expect(dateField).toHaveCSS('color-scheme', colorScheme);
  }
  await expect(page.locator('.tile-room strong')).toHaveText('294 999,50 ₽');
  await expect(page.locator('.home-briefing')).toContainText('Ближайших разрывов нет');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await tab('Календарь').click();
  await expect(tab('Календарь')).toHaveAttribute('aria-current', 'page');
  await tab('Главная').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, 'Настроить главную').click();
  await page.getByRole('combobox', { name: 'Плотность', exact: true }).selectOption('compact');
  await page.getByLabel('Накопления', { exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await page.goto('/settings/appearance');
  await page.locator('.appearance-controls').getByRole('radio', { name: 'Тёмная', exact: true }).check();
  await page.locator('.appearance-controls').getByRole('radio', { name: 'Ирис' }).check();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'iris');
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await expect(page.locator('.tile-savings')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox').fill('Зарплатный');
  await expect(page.locator('dialog')).toContainText('Семья');
  await page.locator('dialog .dismiss').click();
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/mobile-overview.png' });
  await page.locator('.notice button').first().click();
  await expect(page.locator('.calendar-notice')).toBeInViewport();
  await tab('Главная').click();
  await tab('Календарь').click();
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  await expect(tab('Календарь')).toHaveAttribute('aria-current', 'page');
  await goToSection(page, 'Портфели');
  await tab('Операция').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tab('Ещё')).toHaveAttribute('aria-current', 'page');
  await tab('Календарь').click();
  await tab('Главная').click();
  await goToSection(page, 'Портфели');
});

test('portfolio picker stays clear of the date across breakpoints and desktop navigation', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Портфели');
  await page.setViewportSize({ width: 1440, height: 900 });
  await goToSection(page, 'Главная');
  for (const width of [390, 721, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(button(page, 'Выбрать портфели')).toBeVisible();
    const choose = await button(page, 'Выбрать портфели').boundingBox();
    const date = await page.locator('.home-title .as-of .period-trigger').boundingBox();
    expect(date.x >= choose.x + choose.width || date.y >= choose.y + choose.height).toBe(true);
    if (width === 721) {
      await expect(page.locator('.workspace-sidebar')).toHaveCSS('width', '72px');
      await goToSection(page, 'Календарь');
      await expect(page.getByRole('combobox', { name: 'Портфель', exact: true })).toBeVisible();
      await goToSection(page, 'Главная');
    }
  }
  await goToSection(page, 'Портфели');
  const menu = page.locator('nav.workspace-nav');
  const tab = (name) => menu.getByRole('button', { name, exact: true });
  await expect(page.locator('.workspace-sidebar .portfolio-panel-title')).toHaveAttribute('aria-current', 'page');
  await tab('Главная').click();
  await expect(tab('Главная')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.tile-room strong')).toHaveText('294 999,50 ₽');
  await page.mouse.move(0, 0);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/desktop-overview.png' });
  await tab('Календарь').press('Enter');
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  await tab('Главная').click();
  await expect(page.locator('.tile-room strong')).toHaveText('294 999,50 ₽');
  for (const name of ['Отчёты', 'Операции']) {
    await button(page, name).click();
    await expect(tab(name)).toHaveAttribute('aria-current', 'page');
  }
  await page.locator('.workspace-sidebar .portfolio-panel-title').click();
  await expect(page.locator('.workspace-sidebar .portfolio-panel-title')).toHaveAttribute('aria-current', 'page');
  expect(await page.locator('.workspace-main').evaluate((node) => node.clientWidth)).toBeGreaterThan(1100);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
});

test('browser considers the app installable and keeps manifest on the current origin', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.enable');
  const manifest = await cdp.send('Page.getAppManifest');
  expect(manifest.url).toBe(new URL('/manifest.webmanifest', page.url()).toString());
  expect(manifest.errors).toEqual([]);
  const parsed = JSON.parse(manifest.data || '{}');
  expect(parsed).toMatchObject({
    name: pwaManifest.name,
    start_url: pwaManifest.start_url,
    scope: pwaManifest.scope,
    display: pwaManifest.display,
  });
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors).toEqual([]);
});

test('offline shell serves cached assets and restores the session online', async ({ page, context, user }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await expect(page.getByRole('button', { name: `${user.email} — Настройки` })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: `${user.email} — Настройки` })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Нет подключения к серверу')).toBeVisible();
  const paths = await page.evaluate(async () => {
    const keys = await caches.keys();
    const files = await Promise.all(keys.map(async (key) => (await caches.open(key)).keys()));
    return files.flat().map((request) => new URL(request.url).pathname);
  });
  expect(paths).toContain('/');
  for (const screen of ['settings', 'analytics', 'forecast', 'portfolio-details', 'account-page', 'exchange']) {
    expect(paths.some((path) => path.startsWith('/assets/' + screen + '-') && path.endsWith('.js'))).toBe(true);
  }
  expect(paths.every((path) => path === '/' || path.startsWith('/assets/'))).toBe(true);
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: `${user.email} — Настройки` })).toBeVisible({ timeout: 15000 });
});

test.describe('lazy routes without service worker interception', () => {
  test.use({ serviceWorkers: 'block' });

  test('failed accounts chunk can be retried in place', async ({ page, portfolio }) => {
    expect(portfolio.id).toBeTruthy();
    const gate = Promise.withResolvers();
    const chunk = '**/assets/portfolio-details-*.js';
    await page.route(chunk, async (route) => {
      await gate.promise;
      await route.abort();
    });
    await page.goto('/accounts/' + portfolio.id);
    try {
      await expect(page.getByRole('status').filter({ hasText: 'Загружаем раздел' })).toBeVisible();
    } finally {
      gate.resolve();
    }
    await expect(page.getByRole('alert')).toContainText('Не удалось загрузить раздел');
    await page.unroute(chunk);
    await button(page, 'Повторить загрузку раздела').click();
    await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
    await goToSection(page, 'Главная');
    await goToSection(page, 'Портфели');
    await page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', { name: /Семья/ }).click();
    await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  });
});
