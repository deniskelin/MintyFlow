import { button, expect, openSettingsSection, test } from './fixtures.mjs';

for (const width of [390, 1440]) {
  test('palette follows system independently of mode at ' + width, async ({ page, portfolio }) => {
    expect(portfolio.id).toBeTruthy();
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await openSettingsSection(page, 'Визуализация');
    const root = page.locator('html');
    const picker = page.locator('.palette-picker');
    const radios = picker.getByRole('radio');
    const logo = page.locator('.screen-path-logo');
    await expect(radios).toHaveCount(15);
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await expect(root).toHaveAttribute('data-theme', colorScheme);
      const backgrounds = new Set();
      for (const radio of await radios.all()) {
        await radio.check();
        const palette = await radio.getAttribute('value');
        await expect(root).toHaveAttribute('data-palette', palette);
        backgrounds.add(await root.evaluate((el) => getComputedStyle(el).getPropertyValue('--background')));
        await expect(logo).toHaveAttribute('src', `/icons/${palette}/${colorScheme}/icon-rounded-64.png`);
        await expect(page.locator('link[data-app-icon="rounded-32"]')).toHaveAttribute(
          'href',
          `/icons/${palette}/${colorScheme}/icon-rounded-32.png`,
        );
        await expect(page.locator('link[data-app-icon="square-180"]')).toHaveAttribute(
          'href',
          `/icons/${palette}/${colorScheme}/icon-180.png`,
        );
        await expect.poll(() => logo.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
        expect(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
      expect(backgrounds.size).toBe(15);
    }
    await radios.first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(root).toHaveAttribute('data-palette', 'terracotta');
    await page.getByRole('combobox', { name: 'Тема', exact: true }).selectOption('light');
    await expect(root).toHaveAttribute('data-theme', 'light');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(root).toHaveAttribute('data-theme', 'light');
    await expect(root).toHaveAttribute('data-palette', 'terracotta');
  });
}

test('login screen keeps the last applied theme and palette after logout and reload', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Визуализация');
  await page.getByRole('combobox', { name: 'Тема', exact: true }).selectOption('dark');
  await page.getByRole('radio', { name: 'Ирис' }).check();
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveAttribute('data-palette', 'iris');
  await openSettingsSection(page, 'Аккаунт');
  await button(page, 'Выйти').click();
  await expect(button(page, 'Войти')).toBeVisible();
  await expect(page.locator('.auth-header .brand img')).toHaveAttribute(
    'src',
    '/icons/iris/dark/icon-rounded-64.png',
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveAttribute('data-palette', 'iris');
  await page.reload();
  await expect(button(page, 'Войти')).toBeVisible();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveAttribute('data-palette', 'iris');
  await expect(page.locator('.auth-header .brand img')).toHaveAttribute(
    'src',
    '/icons/iris/dark/icon-rounded-64.png',
  );
  await expect(page.locator('link[data-app-icon="rounded-16"]')).toHaveAttribute(
    'href',
    '/icons/iris/dark/icon-rounded-16.png',
  );
});
