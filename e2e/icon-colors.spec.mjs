import { button, expect, fill, getPortfolio, test } from './fixtures.mjs';
import { brandLink } from './screen-path-helpers.mjs';

function rgbOf(hex) {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

async function openCustomPanel(scope) {
  const swatches = scope.getByRole('group', { name: 'Цвет значка' });
  const custom = swatches.getByRole('button', { name: 'Свой цвет', exact: true });
  if ((await custom.getAttribute('aria-expanded')) !== 'true') await custom.click();
  await expect(custom).toHaveAttribute('aria-expanded', 'true');
  const controls = await custom.getAttribute('aria-controls');
  expect(controls).toBeTruthy();
  const panel = scope.locator(`[id="${controls}"]`);
  await expect(panel).toBeVisible();
  return { swatches, custom, panel };
}

function panelFields(panel) {
  return {
    h: panel.getByLabel(/Оттенок/),
    s: panel.getByLabel(/Насыщенность/),
    l: panel.getByLabel(/Светлота/),
    r: panel.getByLabel(/Красный канал/),
    g: panel.getByLabel(/Зелёный канал/),
    b: panel.getByLabel(/Синий канал/),
    hex: panel.getByLabel(/HEX/i),
    save: panel.getByRole('button', { name: 'Сохранить', exact: true }),
  };
}

test('theme and adaptive colors are stored as references and follow theme changes', async ({ page, user }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/accounts/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  const swatches = page.getByRole('group', { name: 'Цвет значка' });
  const buttons = swatches.getByRole('button');
  await expect(buttons).toHaveCount(17);
  const names = [
    'В цвете темы',
    'Красный',
    'Коралловый',
    'Оранжевый',
    'Янтарный',
    'Жёлтый',
    'Лаймовый',
    'Зелёный',
    'Изумрудный',
    'Бирюзовый',
    'Голубой',
    'Синий',
    'Индиго',
    'Фиолетовый',
    'Розовый',
    'Серо-синий',
    'Свой цвет',
  ];
  for (const [index, name] of names.entries()) {
    await expect(buttons.nth(index)).toHaveAccessibleName(name);
  }
  const palette = page.getByRole('combobox', { name: 'Палитра цветов' });
  await expect(palette).toHaveValue('popular');
  await expect(palette.locator('option')).toHaveText(['Популярные', 'Яркие']);
  const paletteBox = await palette.boundingBox();
  const swatchesBox = await swatches.boundingBox();
  expect(paletteBox).toBeTruthy();
  expect(swatchesBox).toBeTruthy();
  expect(paletteBox.y).toBeLessThan(swatchesBox.y);
  const themeChoice = buttons.first();
  const emerald = swatches.getByRole('button', { name: 'Изумрудный', exact: true });
  const preview = page.locator('.color svg').first();
  await expect(themeChoice).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveCSS('stroke', rgbOf('#057c59'));
  await emerald.click();
  await expect(emerald).toHaveAttribute('aria-pressed', 'true');
  await expect(themeChoice).toHaveAttribute('aria-pressed', 'false');
  await expect(preview).toHaveCSS('stroke', rgbOf('#047857'));
  await themeChoice.click();
  await expect(themeChoice).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveCSS('stroke', rgbOf('#057c59'));
  await emerald.click();
  await expect(preview).toHaveCSS('stroke', rgbOf('#047857'));
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(emerald).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveCSS('stroke', rgbOf('#34d399'));
  await fill(page, 'name', 'Адаптивный');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Адаптивный', exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').filter(Boolean).pop();
  const saved = await getPortfolio(user.api, id);
  expect(saved.color).toBe('palette:popular:emerald');
  const headerIcon = page.getByRole('heading', { name: 'Адаптивный', exact: true }).locator('svg');
  await expect(headerIcon).toHaveCSS('stroke', rgbOf('#34d399'));
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(headerIcon).toHaveCSS('stroke', rgbOf('#047857'));
  expect((await getPortfolio(user.api, id)).color).toBe('palette:popular:emerald');
});

test('vivid palette offers bright red and survives theme changes', async ({ page, user }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/accounts/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  const palette = page.getByRole('combobox', { name: 'Палитра цветов' });
  await palette.selectOption('vivid');
  const swatches = page.getByRole('group', { name: 'Цвет значка' });
  await expect(swatches.getByRole('button')).toHaveCount(17);
  const brightRed = swatches.getByRole('button', { name: 'Ярко-красный', exact: true });
  await brightRed.click();
  await expect(brightRed).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.color').first()).toContainText('Ярко-красный');
  const preview = page.locator('.color svg').first();
  await expect(preview).toHaveCSS('stroke', rgbOf('#d62222'));
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await expect(preview).toHaveCSS('stroke', rgbOf('#ff5c5c'));
  await expect(brightRed).toHaveAttribute('aria-pressed', 'true');
  await fill(page, 'name', 'Яркий');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Яркий', exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').filter(Boolean).pop();
  expect((await getPortfolio(user.api, id)).color).toBe('palette:vivid:red');
});

test('custom color panel syncs HSL, RGB and HEX and validates input before saving', async ({
  page,
  user,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/accounts/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  await fill(page, 'name', 'Кастомный');
  const { custom, panel } = await openCustomPanel(page);
  const fields = panelFields(panel);
  await expect(fields.h).toBeFocused();
  const slider = panel.getByRole('slider', { name: 'Слайдер оттенка' });
  await expect(slider).toHaveAttribute('type', 'range');
  await expect(slider).toHaveAttribute('min', '0');
  await expect(slider).toHaveAttribute('max', '359');
  const preview = page.locator('.color svg').first();
  await fields.hex.fill('#a94dc1');
  await expect(fields.h).toHaveValue('288');
  await expect(fields.s).toHaveValue('48');
  await expect(fields.l).toHaveValue('53');
  await expect(fields.r).toHaveValue('169');
  await expect(fields.g).toHaveValue('77');
  await expect(fields.b).toHaveValue('193');
  await expect(preview).toHaveCSS('stroke', rgbOf('#a94dc1'));
  await fields.hex.fill('  A94DC1  ');
  await fields.hex.press('Enter');
  await expect(fields.hex).toHaveValue('#a94dc1');
  await fields.r.fill('255');
  await expect(fields.hex).toHaveValue('#ff4dc1');
  await fields.hex.fill('#a94dc1');
  await expect(fields.r).toHaveValue('169');
  await fields.hex.fill('#12345');
  await expect(fields.hex).toHaveAttribute('aria-invalid', 'true');
  await expect(fields.save).toBeDisabled();
  await fields.hex.fill('#a94dc1');
  await fields.h.fill('360');
  await fields.h.press('Enter');
  await expect(fields.h).toHaveValue('0');
  await fields.hex.fill('#a94dc1');
  await expect(fields.h).toHaveValue('288');
  await panel.getByRole('button', { name: /Копировать/i }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('#a94dc1');
  await fields.hex.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/\/accounts\/new$/);
  await fields.save.click();
  await expect(panel).toBeHidden();
  await expect(custom).toHaveAttribute('aria-pressed', 'true');
  await expect(custom).toHaveAttribute('aria-expanded', 'false');
  await expect(custom).toBeFocused();
  await expect(page.locator('.color').first()).toContainText('Свой цвет · #a94dc1');
  await expect(page).toHaveURL(/\/accounts\/new$/);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Кастомный', exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').filter(Boolean).pop();
  expect((await getPortfolio(user.api, id)).color).toBe('#a94dc1');
});

test('numeric channel scrubbers change values by dragging and arrow keys', async ({ page, user }) => {
  expect(user.id).toBeTruthy();
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/accounts/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  const { panel } = await openCustomPanel(page);
  const fields = panelFields(panel);
  await fields.hex.fill('#808080');
  await expect(fields.r).toHaveValue('128');
  const scrub = panel.getByRole('button', { name: 'Значение R: изменить перетаскиванием' });
  const box = await scrub.boundingBox();
  expect(box).toBeTruthy();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await fields.r.inputValue())).toBeGreaterThan(128);
  const afterUp = Number(await fields.r.inputValue());
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await fields.r.inputValue())).toBeLessThan(afterUp);
  await fields.g.focus();
  await page.keyboard.press('ArrowUp');
  await expect(fields.g).toHaveValue('129');
  await page.keyboard.press('ArrowDown');
  await expect(fields.g).toHaveValue('128');
  await scrub.click();
  await expect(fields.r).toBeFocused();
});

test('custom color panel cancels with Escape and repeated press without dirtying the outer dialog', async ({
  page,
  portfolio,
}) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/accounts/' + portfolio.id);
  await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeVisible();
  await page.locator('#tab-budget').click();
  await button(page, 'Добавить категорию').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await button(dialog, 'Значок категории').click();
  const swatches = dialog.getByRole('group', { name: 'Цвет значка' });
  await expect(swatches.getByRole('button')).toHaveCount(17);
  const themeChoice = swatches.getByRole('button', { name: 'В цвете темы', exact: true });
  await expect(themeChoice).toHaveAttribute('aria-pressed', 'true');
  const custom = swatches.getByRole('button', { name: 'Свой цвет', exact: true });
  await custom.click();
  await expect(custom).toHaveAttribute('aria-expanded', 'true');
  const controls = await custom.getAttribute('aria-controls');
  expect(controls).toBeTruthy();
  const panel = dialog.locator(`[id="${controls}"]`);
  await expect(panel).toBeVisible();
  await custom.click();
  await expect(custom).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();
  await expect(custom).toHaveAttribute('aria-pressed', 'false');
  await expect(themeChoice).toHaveAttribute('aria-pressed', 'true');
  await custom.click();
  await expect(panel).toBeVisible();
  await panel.getByLabel(/HEX/i).fill('#a94dc1');
  await panel.getByLabel(/HEX/i).press('Escape');
  await expect(panel).toBeHidden();
  await expect(custom).toHaveAttribute('aria-expanded', 'false');
  await expect(custom).toHaveAttribute('aria-pressed', 'false');
  await expect(themeChoice).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Есть несохранённые изменения')).toHaveCount(0);
});

test('color change asks before leaving while palette change and cancelled draft do not', async ({
  page,
  portfolio,
}) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(`/accounts/${portfolio.id}/settings`);
  await expect(page.getByRole('heading', { level: 1, name: 'Настройки портфеля', exact: true })).toBeVisible();
  const palette = page.getByRole('combobox', { name: 'Палитра цветов' });
  await expect(palette).toHaveValue('popular');
  await palette.selectOption({ label: 'Популярные' });
  const { swatches, custom, panel } = await openCustomPanel(page);
  await panel.getByLabel(/HEX/i).fill('#a94dc1');
  await panel.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(custom).toHaveAttribute('aria-pressed', 'false');
  await expect(swatches.getByRole('button', { name: 'В цвете темы', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await brandLink(page).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByText('Есть несохранённые изменения')).toHaveCount(0);
  await page.goto(`/accounts/${portfolio.id}/settings`);
  await expect(page.getByRole('heading', { level: 1, name: 'Настройки портфеля', exact: true })).toBeVisible();
  await page
    .getByRole('group', { name: 'Цвет значка' })
    .getByRole('button', { name: 'Красный', exact: true })
    .click();
  await expect(page.locator('.color svg').first()).toHaveCSS('stroke', rgbOf('#b91c1c'));
  await brandLink(page).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Есть несохранённые изменения');
  await button(confirm, 'Остаться').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/settings`);
});

test('icon picker has no horizontal overflow at 320, 390 and 1440 px', async ({ page, user }) => {
  expect(user.id).toBeTruthy();
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/accounts/new');
      await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
      const swatches = page.getByRole('group', { name: 'Цвет значка' });
      const buttons = swatches.getByRole('button');
      await expect(buttons).toHaveCount(17);
      await expect(buttons.last()).toHaveAccessibleName('Свой цвет');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${theme} ${width}: закрытая панель`).toBeLessThanOrEqual(0);
      const lastBox = await buttons.last().boundingBox();
      expect(lastBox).toBeTruthy();
      expect(lastBox.x).toBeGreaterThanOrEqual(0);
      expect(lastBox.x + lastBox.width).toBeLessThanOrEqual(width + 1);
      const { panel } = await openCustomPanel(page);
      const panelOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(panelOverflow, `${theme} ${width}: открытая панель`).toBeLessThanOrEqual(0);
      const panelBox = await panel.boundingBox();
      expect(panelBox).toBeTruthy();
      expect(panelBox.x).toBeGreaterThanOrEqual(-1);
      expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(width + 1);
      await expect(panel.getByRole('button', { name: 'Сохранить', exact: true })).toBeVisible();
    }
  }
});
