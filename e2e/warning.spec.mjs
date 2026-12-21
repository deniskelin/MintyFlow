import { contrastOf } from './contrast.mjs';
import { seedDecember } from './december.mjs';
import { expect, test } from './fixtures.mjs';

test('December warning in both themes with reduced motion and keyboard', async ({ page, user }, testInfo) => {
  expect(user.email).toBeTruthy();
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await seedDecember(page);
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1440, 900],
  ]) {
    for (const colorScheme of ['light', 'dark']) {
      await test.step(`${width} ${colorScheme}`, async () => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.goto('/');
        const warning = page.locator('.tile-gap button');
        await expect(warning).toHaveAccessibleName(/13 декабря.*Минимум −50\s000 ₽.*К вечеру 50\s000 ₽/);
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
        expect(await warning.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        for (const part of await warning.locator('span, strong, b').all()) {
          expect(await contrastOf(part)).toBeGreaterThanOrEqual(4.5);
        }
        const durations = await warning.evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.animationDuration, style.transitionDuration].flatMap((value) =>
            value.split(',').map((seconds) => Number.parseFloat(seconds) * 1000),
          );
        });
        expect(Math.max(...durations)).toBeLessThanOrEqual(0.01);
        for (let i = 0; i < 50 && !(await warning.evaluate((el) => el === document.activeElement)); i++) {
          await page.keyboard.press('Tab');
        }
        await expect(warning).toBeFocused();
        await expect(warning).not.toHaveCSS('outline-style', 'none');
        await expect(warning).toBeInViewport({ ratio: 1 });
        const unobscured = await warning.evaluate((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return [top + 2, bottom - 2].every((y) => el.contains(document.elementFromPoint((left + right) / 2, y)));
        });
        expect(unobscured, 'Панели не перекрывают предупреждение').toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`gap-${width}-${colorScheme}.png`) });
        await page.keyboard.press('Enter');
        await expect(page.locator('.cal-panel')).toContainText('13 декабря');
      });
    }
  }
});
