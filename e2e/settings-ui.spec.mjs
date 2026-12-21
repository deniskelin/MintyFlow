import { expect, openSettingsSection, test } from './fixtures.mjs';

const desktopSections = [
  'Аккаунт',
  'Безопасность',
  'Устройства и действия',
  'Telegram-уведомления',
  'Приложение и состояние системы',
  'Опасная зона',
];

async function showSection(page, name) {
  const back = page.locator('.settings-back');
  if (await back.isVisible().catch(() => false)) await back.click();
  await page.locator('.settings-nav').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.settings-content').getByRole('heading', { name, exact: true }).first()).toBeVisible();
  if (name === 'Опасная зона') {
    await expect(page.locator('.settings-content .danger-card button').first()).toBeVisible();
  }
  await page.waitForLoadState('networkidle');
}

test('settings sections keep controls inside content and align device actions', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await openSettingsSection(page, 'Аккаунт');

  for (const name of desktopSections) {
    await showSection(page, name);
    const metrics = await page.evaluate(() => {
      const content = document.querySelector('.settings-content')?.getBoundingClientRect();
      if (!content) return { missing: true };
      const controls = [
        ...document.querySelectorAll('.settings-content button, .settings-content input, .settings-content select'),
      ].filter(
        (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
      );
      const outside = controls
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            text: (element.textContent || element.getAttribute('name') || element.tagName || '')
              .trim()
              .slice(0, 40),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            contentLeft: Math.round(content.left),
            contentRight: Math.round(content.right),
          };
        })
        .filter((item) => item.left < item.contentLeft - 1 || item.right > item.contentRight + 1);
      return {
        missing: false,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        controls: controls.length,
        outside,
      };
    });
    expect(metrics.missing, name).toBe(false);
    expect(metrics.horizontalOverflow, name).toBe(false);
    expect(metrics.controls, name).toBeGreaterThan(0);
    expect(metrics.outside, name).toEqual([]);
  }

  await showSection(page, 'Устройства и действия');
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
  const actions = await page
    .locator('.device')
    .first()
    .evaluate((device) => {
      return [...device.querySelectorAll('.device-actions .device-action')].map((button) => {
        const rect = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        return {
          text: (button.textContent || '').trim(),
          top: Math.round(rect.top),
          height: Math.round(rect.height),
          marginTop: style.marginTop,
          right: Math.round(rect.right),
          viewportWidth: innerWidth,
        };
      });
    });
  expect(actions.length).toBeGreaterThanOrEqual(3);
  for (const action of actions) {
    expect(action.marginTop, action.text).toBe('0px');
    expect(action.height, action.text).toBe(actions[0].height);
    expect(action.top, action.text).toBe(actions[0].top);
    expect(action.right, action.text).toBeLessThanOrEqual(action.viewportWidth);
  }
});

test('settings sections fit mobile viewport without horizontal overflow', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openSettingsSection(page, 'Аккаунт');

  for (const name of ['Аккаунт', 'Устройства и действия', 'Опасная зона']) {
    await showSection(page, name);
    const metrics = await page.evaluate(() => {
      const controls = [
        ...document.querySelectorAll('.settings-content button, .settings-content input, .settings-content select'),
      ].filter(
        (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
      );
      return {
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
        outside: controls
          .map((element) => ({
            text: (element.textContent || element.getAttribute('name') || element.tagName || '')
              .trim()
              .slice(0, 40),
            left: Math.round(element.getBoundingClientRect().left),
            right: Math.round(element.getBoundingClientRect().right),
          }))
          .filter((item) => item.left < -1 || item.right > innerWidth + 1),
      };
    });
    expect(metrics.pageWidth, name).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.outside, name).toEqual([]);
  }
});
