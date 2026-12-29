import { expect, test } from './fixtures.mjs';
import { contrastOf } from './contrast.mjs';

for (const theme of ['light', 'dark']) {
  test('icon contrast on ' + theme + ' surfaces tracks palette and custom colors', async ({ page, portfolio }) => {
    expect(portfolio.id).toBeTruthy();
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('link', { name: 'Создать портфель', exact: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
    const dialog = page.locator('.modal-screen');
    const warning = dialog.getByText(/Значок сливается/);
    const color = dialog.locator('input[type=color]');
    const preview = dialog.locator('.color svg');
    async function check() {
      await expect
        .poll(async () => {
          const ratio = await contrastOf(preview, 'stroke');
          if (!Number.isFinite(ratio)) throw new Error('Не удалось измерить контраст');
          return ratio < 3 === (await warning.isVisible());
        })
        .toBe(true);
    }
    const swatches = dialog.locator('.icon-swatches button');
    await expect(swatches).toHaveCount(8);
    for (const choice of await swatches.all()) {
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      await check();
    }
    for (const hex of ['#ffffff', '#000000', '#a1b2c3', '#949494', '#959595']) {
      await color.fill(hex);
      await expect(preview).toHaveAttribute('stroke', hex);
      await check();
    }
  });
}
