import { contrastOf } from './contrast.mjs';
import { seedDecember } from './december.mjs';
import { expect, test } from './fixtures.mjs';

test('December warning in both themes with reduced motion and keyboard', async ({ page, user }, testInfo) => {
  expect(user.email).toBeTruthy();
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  const scope = await seedDecember(page);
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1440, 900],
  ]) {
    for (const colorScheme of ['light', 'dark']) {
      await test.step(`${width} ${colorScheme}`, async () => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.goto('/?scope=' + scope);
        const hero = page.locator('.home-briefing.is-alert');
        await expect(hero).toBeVisible();
        await expect(hero).toHaveAttribute('data-status', 'gap');
        await expect(hero).toContainText('13 декабря');
        await expect(hero).toContainText('Минимум −50 000 ₽');
        await expect(hero).toContainText('К вечеру 50 000 ₽');
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
        expect(await hero.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        for (const part of [
          hero.locator('.home-briefing-kicker'),
          hero.locator('.home-briefing-title'),
          hero.locator('.home-briefing-number'),
          hero.locator('.home-briefing-text'),
        ]) {
          expect(await contrastOf(part)).toBeGreaterThanOrEqual(4.5);
        }
        const durations = await hero.evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.animationDuration, style.transitionDuration].flatMap((value) =>
            value.split(',').map((seconds) => Number.parseFloat(seconds) * 1000),
          );
        });
        expect(Math.max(...durations)).toBeLessThanOrEqual(0.01);
        const cta = hero.locator('.home-briefing-primary');
        await expect(cta).toHaveAccessibleName(/Разобрать 13 декабря/);
        await page.evaluate(() => {
          document.documentElement.scrollTo(0, 0);
          document.activeElement?.blur?.();
        });
        let reached = false;
        for (let i = 0; i < 80; i += 1) {
          await page.keyboard.press('Tab');
          if (await cta.evaluate((el) => el === document.activeElement)) {
            reached = true;
            break;
          }
        }
        expect(reached, 'Кнопка разбора дня доступна с клавиатуры').toBe(true);
        await expect(cta).toBeFocused();
        await expect(cta).not.toHaveCSS('outline-style', 'none');
        await expect(cta).toBeInViewport({ ratio: 1 });
        const unobscured = await cta.evaluate((el) => {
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
