import { mockDeviceList } from './device-fixtures.mjs';
import { expect, openSettingsSection, test } from './fixtures.mjs';

// Keep the visible part of the email stable while each registration stays unique.
test.use({ userPrefix: 'user-12345678', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

const viewports = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '390x844', width: 390, height: 844 },
];

const themes = ['light', 'dark'];

async function openAccountSettings(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.route('**/api/auth/session*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (body.user && typeof body.user.email === 'string') body.user.email = 'user-12345678@example.test';
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.goto('/');
  await openSettingsSection(page, 'Аккаунт');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({
    content:
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;}html{scrollbar-width:none!important;}html::-webkit-scrollbar{display:none!important;}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  return page.locator('.settings-shell');
}

async function openDevicesSettings(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.route('**/api/auth/devices', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify({ ...(await response.json()), ...mockDeviceList() }),
    });
  });
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({
    content:
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;}html{scrollbar-width:none!important;}html::-webkit-scrollbar{display:none!important;}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  return page.locator('.settings-shell');
}

for (const viewport of viewports) {
  for (const theme of themes) {
    test(`settings visual ${viewport.name} ${theme}`, async ({ page, portfolio }) => {
      expect(portfolio.account('Зарплатный')).toBeTruthy();
      const shell = await openAccountSettings(page, viewport, theme);
      await expect(shell).toHaveScreenshot(`settings-${viewport.name}-${theme}.png`, {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.002,
      });
    });
  }
}

for (const viewport of viewports) {
  for (const theme of themes) {
    test(`settings devices visual ${viewport.name} ${theme}`, async ({ page, portfolio }) => {
      expect(portfolio.account('Зарплатный')).toBeTruthy();
      const shell = await openDevicesSettings(page, viewport, theme);
      await expect(shell).toHaveScreenshot(`settings-devices-${viewport.name}-${theme}.png`, {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.002,
      });
    });
  }
}
