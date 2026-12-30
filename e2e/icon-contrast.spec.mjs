import { expect, openSettingsSection, test } from './fixtures.mjs';
import { contrastOf } from './contrast.mjs';

function rgbOf(hex) {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

for (const theme of ['light', 'dark']) {
  test('icon contrast on ' + theme + ' surfaces tracks palette and custom colors', async ({ page, portfolio }) => {
    expect(portfolio.id).toBeTruthy();
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('link', { name: 'Создать портфель', exact: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
    const dialog = page.locator('.modal-screen');
    const warning = dialog.getByText(/Значок сливается/);
    const preview = dialog.locator('.color svg').first();
    async function check() {
      await expect
        .poll(async () => {
          const ratio = await contrastOf(preview, 'stroke');
          if (!Number.isFinite(ratio)) throw new Error('Не удалось измерить контраст');
          return ratio < 3 === (await warning.isVisible());
        })
        .toBe(true);
    }
    const swatches = dialog.getByRole('group', { name: 'Цвет значка' });
    const buttons = swatches.getByRole('button');
    await expect(buttons).toHaveCount(17);
    await expect(buttons.first()).toHaveAccessibleName('В цвете темы');
    await expect(buttons.last()).toHaveAccessibleName('Свой цвет');
    await expect(dialog.getByRole('combobox', { name: 'Палитра цветов' })).toHaveValue('popular');
    for (let index = 0; index < 16; index += 1) {
      const choice = buttons.nth(index);
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      await expect(warning).toBeHidden();
      await check();
    }
    const custom = buttons.last();
    await custom.click();
    await expect(custom).toHaveAttribute('aria-expanded', 'true');
    const controls = await custom.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    const panel = dialog.locator(`[id="${controls}"]`);
    await expect(panel).toBeVisible();
    const hexField = panel.getByLabel(/HEX/i);
    for (const hex of ['#ffffff', '#000000', '#a1b2c3', '#949494', '#959595']) {
      await hexField.fill(hex);
      await expect(preview).toHaveCSS('stroke', rgbOf(hex));
      await check();
    }
  });
}

const palettes = {
  ruby: 'Рубин',
  terracotta: 'Терракота',
  amber: 'Янтарь',
  olive: 'Олива',
  pine: 'Хвоя',
  standard: 'Мята',
  lagoon: 'Лагуна',
  ocean: 'Океан',
  indigo: 'Индиго',
  iris: 'Ирис',
  plum: 'Слива',
  berry: 'Смородина',
  rose: 'Роза',
  sand: 'Песок',
  graphite: 'Графит',
};

for (const theme of ['light', 'dark']) {
  test(
    'theme and adaptive colors do not warn on built-in palettes in ' + theme,
    async ({ page, context, portfolio }) => {
      expect(portfolio.id).toBeTruthy();
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await openSettingsSection(page, 'Визуализация');
      for (const [palette, name] of Object.entries(palettes)) {
        await page.locator('.palette-picker').getByRole('radio', { name }).check();
        await expect(page.locator('html')).toHaveAttribute('data-palette', palette);
        const form = await context.newPage();
        try {
          await form.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
          await form.goto('/accounts/new');
          await expect(form.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
          await expect(form.locator('html')).toHaveAttribute('data-palette', palette);
          await expect(form.locator('html')).toHaveAttribute('data-theme', theme);
          const screen = form.locator('.modal-screen');
          const warning = screen.getByText(/Значок сливается/);
          const preview = screen.locator('.color svg').first();
          const buttons = screen.getByRole('group', { name: 'Цвет значка' }).getByRole('button');
          await expect(buttons).toHaveCount(17);
          async function expectNoWarning() {
            await expect
              .poll(async () => {
                const ratio = await contrastOf(preview, 'stroke');
                if (!Number.isFinite(ratio)) throw new Error('Не удалось измерить контраст');
                return ratio >= 3 && !(await warning.isVisible());
              })
              .toBe(true);
          }
          await expect(buttons.first()).toHaveAttribute('aria-pressed', 'true');
          await expectNoWarning();
          const yellow = buttons.nth(5);
          await expect(yellow).toHaveAccessibleName('Жёлтый');
          await yellow.click();
          await expect(yellow).toHaveAttribute('aria-pressed', 'true');
          await expectNoWarning();
        } finally {
          await form.close();
        }
      }
    },
  );
}
