import { readFileSync } from 'node:fs';
import { contrastOf } from './contrast.mjs';
import { expect, goToSection, test } from './fixtures.mjs';
import { measure } from '../docs/ux-audit/measure.mjs';

const themeCss = readFileSync(new URL('../docs/design/theme.css', import.meta.url), 'utf8');
const styleCss = readFileSync(new URL('../apps/web/src/style.css', import.meta.url), 'utf8');
const pickerCss = readFileSync(new URL('../apps/web/src/date-picker.css', import.meta.url), 'utf8');

const componentFixture = (width) => `
  <style>${themeCss}\n${styleCss}\n${pickerCss}</style>
  <div class="fixture" style="width:${width}px;max-width:100vw">
    <div class="button-row" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
      <button class="button button-primary button-sm" data-kind="primary-sm">Малая</button>
      <button class="button button-secondary button-md" data-kind="secondary-md">Обычная</button>
      <button class="button button-ghost button-lg" data-kind="ghost-lg">Крупная</button>
      <button class="button button-danger button-md" data-kind="danger-md">Удалить</button>
      <button class="button button-icon button-md" data-kind="icon-md" aria-label="Добавить"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2"/></svg></button>
      <button class="button button-primary button-md" data-kind="disabled-md" disabled>Недоступно</button>
      <button class="button button-primary button-md" data-kind="loading-md" aria-busy="true"><span class="button-spinner" aria-hidden="true"></span><span class="button-label">Загрузка</span></button>
      <button class="button button-secondary button-md" data-kind="long-md">Очень длинная подпись кнопки, которая должна переноситься внутри доступной ширины без обрезки</button>
    </div>
    <div class="form-grid" style="margin-top:12px">
      <label>Название<input class="control" aria-invalid="true" value="Ошибка" aria-describedby="fixture-error"></label>
      <label>Сумма<input class="control control-sm" inputmode="decimal" value="1 000"></label>
      <label>Тип<select class="control"><option>Основной</option></select></label>
      <label class="field-wide">Комментарий<textarea class="control"></textarea></label>
    </div>
    <p id="fixture-error" class="field-error">Проверьте поле</p>
    <div class="check-list" style="margin-top:12px">
      <label class="check-field" data-case="short">
        <input type="checkbox" data-box="short"><span class="check-field-text"><span>Короткая подпись</span></span>
      </label>
      <label class="check-field" data-case="long">
        <input type="checkbox" data-box="long"><span class="check-field-text"><span>Очень длинная подпись флажка, которая переносится на несколько строк и не должна обрезаться</span><small>Пояснение к полю</small></span>
      </label>
      <label class="check-field" data-case="other">
        <input type="checkbox" data-box="other"><span class="check-field-text"><span>Другое действие</span></span>
      </label>
    </div>
    <div class="period-field date-field" style="margin-top:12px">
      <button type="button" class="period-trigger date-trigger"><span class="period-trigger-text">31 декабря 2026</span></button>
    </div>
  </div>`;

test('common controls fit containers 288, 1142 and 1616px outside the old workspace', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1920, height: 1400 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  for (const width of [288, 1142, 1616]) {
    await page.setContent(componentFixture(width));
    const metrics = await page.evaluate(() => {
      const fixture = document.querySelector('.fixture');
      const rect = (selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { width: box.width, height: box.height, right: box.right, left: box.left };
      };
      const test = (selector) => document.querySelector(selector);
      const button = (kind) => rect(`[data-kind="${kind}"]`);
      return {
        overflow: fixture.scrollWidth - fixture.clientWidth,
        fixture: rect('.fixture'),
        grid: rect('.form-grid'),
        gridColumns: getComputedStyle(test('.form-grid')).gridTemplateColumns.split(' ').length,
        primarySm: button('primary-sm'),
        secondaryMd: button('secondary-md'),
        ghostLg: button('ghost-lg'),
        dangerMd: button('danger-md'),
        iconMd: button('icon-md'),
        disabledMd: button('disabled-md'),
        loadingMd: button('loading-md'),
        longMd: button('long-md'),
        errorColor: getComputedStyle(test('.field-error')).color,
        errorBorder: getComputedStyle(test('input[aria-invalid="true"]')).borderColor,
        disabledCursor: getComputedStyle(test('[data-kind="disabled-md"]')).cursor,
        loadingAnimation: getComputedStyle(test('.button-spinner')).animationName,
        dateTrigger: rect('.date-trigger'),
        checkField: rect('[data-case="long"]'),
      };
    });
    expect(metrics.overflow, `overflow ${width}`).toBeLessThanOrEqual(0);
    expect(metrics.grid.width, `grid width ${width}`).toBeLessThanOrEqual(Math.min(width, 880) + 1);
    expect(metrics.gridColumns, `columns ${width}`).toBe(width === 288 ? 1 : 3);
    expect(metrics.primarySm.height, `sm ${width}`).toBe(32);
    expect(metrics.secondaryMd.height, `md ${width}`).toBe(40);
    expect(metrics.ghostLg.height, `lg ${width}`).toBe(44);
    expect(metrics.dangerMd.height, `danger ${width}`).toBe(40);
    expect([metrics.iconMd.width, metrics.iconMd.height], `icon ${width}`).toEqual([40, 40]);
    expect(metrics.disabledMd.height, `disabled ${width}`).toBe(40);
    expect(metrics.loadingMd.height, `loading ${width}`).toBe(40);
    expect(metrics.longMd.height, `wrap ${width}`).toBeGreaterThanOrEqual(40);
    if (width === 288) expect(metrics.longMd.height, `wrap 288`).toBeGreaterThan(40);
    expect(metrics.longMd.right, `long right ${width}`).toBeLessThanOrEqual(metrics.fixture.right + 1);
    expect(metrics.dateTrigger.right, `date right ${width}`).toBeLessThanOrEqual(metrics.fixture.right + 1);
    expect(metrics.checkField.right, `check right ${width}`).toBeLessThanOrEqual(metrics.fixture.right + 1);
    expect(metrics.errorColor).toBe('rgb(199, 57, 64)');
    expect(metrics.errorBorder).toBe('rgb(199, 57, 64)');
    expect(metrics.disabledCursor).toBe('not-allowed');
    expect(metrics.loadingAnimation).toContain('button-spin');
    expect(
      await contrastOf(page.locator('[data-kind="danger-md"]')),
      `danger contrast ${width}`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(page.locator('[data-kind="secondary-md"]'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(page.locator('[data-kind="ghost-lg"]'))).toBeGreaterThanOrEqual(4.5);
    testInfo.annotations.push({
      type: 'ui-container',
      description: JSON.stringify({ width, ...metrics }),
    });
  }
});

test('common checkbox fields wrap and keep click targets inside the intended label and gap', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.setContent(componentFixture(288));
  const boxes = page.locator('.check-field input');
  const states = () =>
    boxes.evaluateAll((items) => Object.fromEntries(items.map((item) => [item.dataset.box, item.checked])));
  const reset = () =>
    boxes.evaluateAll((items) => {
      for (const item of items) item.checked = false;
    });
  const lines = (caseName) =>
    page.locator(`[data-case="${caseName}"] .check-field-text > span`).evaluate((element) => {
      const range = document.createRange();
      const text = element.firstChild;
      range.selectNodeContents(text);
      return [...range.getClientRects()]
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }));
    });
  const longLines = await lines('long');
  expect(longLines.length).toBeGreaterThan(1);
  const long = await page.locator('[data-case="long"]').boundingBox();
  const expected = { short: false, long: true, other: false };
  for (const line of [longLines[0], longLines.at(-1)]) {
    await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
    expect(await states()).toEqual(expected);
    await reset();
  }
  await page.mouse.click(long.x + 4, long.y + 4);
  expect(await states()).toEqual(expected);
  await reset();

  const short = await page.locator('[data-case="short"]').boundingBox();
  const gapY = (short.y + short.height + long.y) / 2;
  await page.mouse.click(short.x + short.width / 2, gapY);
  expect(await states()).toEqual({ short: false, long: false, other: false });
  const nextBox = page.locator('[data-case="other"]');
  await nextBox.click({ position: { x: 12, y: 12 } });
  expect(await states()).toEqual({ short: false, long: false, other: true });
  await reset();

  const geometry = await page.evaluate(measure);
  expect(geometry.effectiveSmall24).toBe(0);
  expect(geometry.spacingException).toEqual({ clear: 0, conflict: 0, review: 0 });
  testInfo.annotations.push({
    type: 'ui-check-fields',
    description: JSON.stringify({ geometry, longLines: longLines.length }),
  });
});

test('Dialog close button is an SVG icon with 40/44 target, focus and no heading overlap', async ({
  page,
}, testInfo) => {
  const closeMarkup = `
    <button type="button" class="plain dismiss dialog-close" aria-label="Закрыть">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>`;
  for (const viewport of [
    { width: 320, height: 568, target: 44 },
    { width: 390, height: 844, target: 44 },
    { width: 1440, height: 900, target: 40 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      for (const variant of ['header', 'corner']) {
        await page.setContent(`
          <style>${themeCss}\n${styleCss}</style>
          ${
            variant === 'header'
              ? `<dialog class="dialog dialog-sm" open>
                   <div class="dialog-header">
                     <div><h2>Длинный заголовок диалога</h2><p>Пояснение к диалогу</p></div>
                     ${closeMarkup}
                   </div>
                   <p>Содержимое</p>
                 </dialog>`
              : `<dialog class="dialog dialog-sm" open>
                   ${closeMarkup}
                   <h2>Длинный заголовок диалога</h2>
                   <p>Содержимое</p>
                 </dialog>`
          }
        `);
        const close = page.getByRole('button', { name: 'Закрыть', exact: true });
        await expect(close).toHaveAccessibleName('Закрыть');
        await expect(close.locator('svg')).toHaveCount(1);
        await expect(close.locator('svg')).toHaveAttribute('aria-hidden', 'true');
        expect((await close.innerText()).trim()).toBe('');
        const metrics = await page.evaluate(() => {
          const dialog = document.querySelector('dialog');
          const button = dialog.querySelector('.dialog-close');
          const svg = button.querySelector('svg');
          const heading = dialog.querySelector('h2');
          const range = document.createRange();
          range.selectNodeContents(heading);
          const text = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
          const box = button.getBoundingClientRect();
          const icon = svg.getBoundingClientRect();
          return {
            box: { width: box.width, height: box.height },
            icon: { width: icon.width, height: icon.height },
            centerDelta: {
              x: Math.abs(icon.left + icon.width / 2 - (box.left + box.width / 2)),
              y: Math.abs(icon.top + icon.height / 2 - (box.top + box.height / 2)),
            },
            textRight: Math.max(...text.map((rect) => rect.right)),
            buttonLeft: box.left,
            overflow: dialog.scrollWidth - dialog.clientWidth,
          };
        });
        expect(metrics.box.width, `${viewport.width} ${theme} ${variant}`).toBe(viewport.target);
        expect(metrics.box.height, `${viewport.width} ${theme} ${variant}`).toBe(viewport.target);
        expect(metrics.icon).toEqual({ width: 20, height: 20 });
        expect(metrics.centerDelta.x).toBeLessThanOrEqual(1);
        expect(metrics.centerDelta.y).toBeLessThanOrEqual(1);
        expect(metrics.textRight, `${viewport.width} ${theme} ${variant} heading`).toBeLessThanOrEqual(
          metrics.buttonLeft - 4,
        );
        expect(metrics.overflow, `${viewport.width} ${theme} ${variant} overflow`).toBeLessThanOrEqual(0);
      }
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Закрыть' })).toBeFocused();
      const focus = await page.getByRole('button', { name: 'Закрыть' }).evaluate((element) => {
        const style = getComputedStyle(element);
        return { width: style.outlineWidth, style: style.outlineStyle };
      });
      expect(focus.style, `focus ${viewport.width} ${theme}`).toBe('solid');
      expect(Number.parseFloat(focus.width), `focus ${viewport.width} ${theme}`).toBeGreaterThanOrEqual(2);
      testInfo.annotations.push({
        type: 'dialog-close',
        description: JSON.stringify({ width: viewport.width, theme }),
      });
    }
  }
});

test('Dialog sizes and mobile variants are available outside workspace styles', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [size, expected] of [
    ['sm', 420],
    ['md', 640],
    ['lg', 760],
    ['drawer', 480],
  ]) {
    await page.setContent(`
      <style>${themeCss}\n${styleCss}</style>
      <dialog class="dialog dialog-${size}" open><div class="dialog-header"><h2>Заголовок</h2></div><p>Текст</p></dialog>
    `);
    const box = await page.locator('dialog').boundingBox();
    expect(Math.round(box.width), size).toBe(expected);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [variant, expectedWidth] of [
    ['sheet', 390],
    ['full', 390],
  ]) {
    await page.setContent(`
      <style>${themeCss}\n${styleCss}</style>
      <dialog class="dialog dialog-md dialog-mobile-${variant}" open><div class="dialog-header"><h2>Заголовок</h2></div><p>Текст</p></dialog>
    `);
    const box = await page.locator('dialog').boundingBox();
    expect(Math.round(box.width), variant).toBe(expectedWidth);
  }
});

test('operation form dialog keeps focus, date picker return and values across an error', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date('2026-12-12T09:00:00.000Z'));
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const opener = page.getByRole('button', { name: 'Операция', exact: true }).filter({ visible: true }).last();
  await opener.click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/dialog/);
  const labelledBy = await dialog.getAttribute('aria-labelledby');
  expect(labelledBy).toBeTruthy();
  expect(await page.evaluate((id) => document.getElementById(id)?.textContent?.trim(), labelledBy)).toBe(
    'Новая операция',
  );
  const close = page.getByRole('button', { name: 'Закрыть', exact: true });
  await expect(close).toHaveAccessibleName('Закрыть');
  await expect(close.locator('svg')).toHaveCount(1);
  await expect(close.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  expect((await close.innerText()).trim()).toBe('');
  expect(await close.boundingBox()).toMatchObject({ width: 40, height: 40 });

  const amount = page.locator('dialog[open] input[name="amount"]');
  await expect(amount).toBeFocused();
  await amount.fill('1000');
  await expect(amount).toHaveValue('1 000');
  await amount.evaluate((input) => input.setSelectionRange(1, 1));
  await amount.press('5');
  await expect(amount).toHaveValue('15 000');
  expect(await amount.evaluate((input) => input.selectionStart)).toBe(2);
  await amount.fill('250');

  const dateTrigger = page.locator('dialog[open] .date-trigger');
  await dateTrigger.focus();
  await page.keyboard.press('Enter');
  const picker = page.locator('.picker-popover');
  await expect(picker).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.picker-popover'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(dateTrigger).toBeFocused();
  await expect(dialog).toBeVisible();

  const focusableSelector =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const focusEdge = async (edge) => {
    await page.evaluate(
      ({ selector, edge }) => {
        const current = document.querySelector('dialog[open]');
        const items = [...current.querySelectorAll(selector)].filter((el) => el.getClientRects().length > 0);
        (edge === 'first' ? items[0] : items.at(-1)).focus();
      },
      { selector: focusableSelector, edge },
    );
  };
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('dialog[open]'));
  const activeIsEdge = (edge) =>
    page.evaluate(
      ({ selector, edge }) => {
        const current = document.querySelector('dialog[open]');
        const items = [...current.querySelectorAll(selector)].filter((el) => el.getClientRects().length > 0);
        return document.activeElement === (edge === 'first' ? items[0] : items.at(-1));
      },
      { selector: focusableSelector, edge },
    );

  await focusEdge('first');
  await page.keyboard.press('Shift+Tab');
  expect(await inside()).toBe(true);
  expect(await activeIsEdge('last')).toBe(true);
  await page.keyboard.press('Tab');
  expect(await activeIsEdge('first')).toBe(true);
  await expect(close).toBeFocused();
  const closeFocus = await close.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(closeFocus.style).toBe('solid');
  expect(Number.parseFloat(closeFocus.width)).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(await inside()).toBe(true);
  }

  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  const name = page.locator('dialog[open] input[name="name"]');
  await name.fill('Проверка ошибки');
  await page.locator('dialog[open] select[name="accountId"]').selectOption({ label: 'Зарплатный' });
  await page.route('**/api/portfolios/*/operations', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    } else {
      await route.continue();
    }
  });
  await page.locator('dialog[open]').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.locator('dialog[open] [role="alert"]')).toBeVisible();
  await expect(amount).toHaveValue('250');
  await expect(name).toHaveValue('Проверка ошибки');
  await expect(page.locator('dialog[open] .date-trigger')).toContainText('12.12.2026');
  expect(await page.locator('dialog[open]').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
    1,
  );
  await page.unroute('**/api/portfolios/*/operations');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(opener).toBeFocused();
});
