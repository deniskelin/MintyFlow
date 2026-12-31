import { contrastOf } from './contrast.mjs';
import { addOperation, apiPost, button, confirmOperation, expect, goToSection, test } from './fixtures.mjs';

const fixedNow = new Date('2026-12-12T12:00:00');

function rubles(value) {
  const text = String(value);
  const negative = text.startsWith('-');
  const digits = text.replace('-', '').padStart(3, '0');
  const fraction = digits.slice(-2);
  const whole = digits.slice(0, -2);
  return (
    (negative ? '−' : '') + BigInt(whole).toLocaleString('ru-RU') + (fraction === '00' ? '' : ',' + fraction) + ' ₽'
  );
}

async function textLineTops(locator) {
  return locator.evaluate((element) => {
    const tops = new Set();
    const walker = document.createTreeWalker(element, globalThis.NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) tops.add(Math.round(rect.top));
      }
    }
    return [...tops];
  });
}

async function brokenWords(locator) {
  return locator.evaluate((root) => {
    const broken = [];
    const walker = document.createTreeWalker(root, globalThis.NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent?.trim()) continue;
      const parent = node.parentElement;
      if (parent?.closest('small, .visually-hidden')) continue;
      const pattern = /\S+/gu;
      let match;
      while ((match = pattern.exec(node.textContent))) {
        if (match[0].length < 2) continue;
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const tops = new Set(
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0 && rect.height > 0)
            .map((rect) => Math.round(rect.top)),
        );
        if (tops.size > 1) broken.push({ word: match[0], tops: [...tops] });
      }
    }
    return broken;
  });
}

async function expectTarget(locator, minimum) {
  const box = await locator.boundingBox();
  expect(box, await locator.evaluate((element) => element.outerHTML.slice(0, 120))).not.toBeNull();
  expect(box.width).toBeGreaterThanOrEqual(minimum - 0.5);
  expect(box.height).toBeGreaterThanOrEqual(minimum - 0.5);
}

async function openForecast(page, portfolio) {
  await page.goto('/');
  await expect(page.locator('nav.workspace-nav')).toBeVisible();
  const portfolioButton = page.locator(
    '.workspace-sidebar .portfolio-panel .choices button[title="' + portfolio.portfolio.name + '"]',
  );
  if (await portfolioButton.isVisible().catch(() => false)) await portfolioButton.click();
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.cal-controls')).toBeVisible();
  const viewSelect = page.getByLabel('Представление', { exact: true });
  if ((await viewSelect.inputValue().catch(() => '')) !== 'month') await viewSelect.selectOption('month');
  await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
  await expect(page.locator('.cal-controls .snapshots-open')).toBeVisible();
}

test('календарь: селекты, сетка месяца и клавиатура на всех ширинах', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  const viewports = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ];
  for (const viewport of viewports) {
    await test.step(`${viewport.width}x${viewport.height}`, async () => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
      await openForecast(page, portfolio);
      const viewSelect = page.getByLabel('Представление', { exact: true });
      const metricSelect = page.getByLabel('Показатель', { exact: true });
      await expect(viewSelect).toHaveValue('month');
      await expect(metricSelect).toHaveValue('free');
      await expect(page.locator('.cal-grid [data-date]')).toHaveCount(31);
      await expect(page.locator('.cal-grid > small')).toHaveCount(7);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, 'горизонтальное переполнение').toBeLessThanOrEqual(0);

      const mobile = viewport.width <= 720;
      const viewBox = await viewSelect.boundingBox();
      const metricBox = await metricSelect.boundingBox();
      expect(viewBox.width).toBeGreaterThan(100);
      expect(metricBox.width).toBeGreaterThan(100);
      expect(viewBox.height).toBeGreaterThanOrEqual(mobile ? 43.5 : 39.5);
      expect(metricBox.height).toBeGreaterThanOrEqual(mobile ? 43.5 : 39.5);
      if (mobile) {
        expect(viewBox.width, 'значение представления видно').toBeGreaterThanOrEqual(110);
        expect(metricBox.width, 'значение показателя видно').toBeGreaterThanOrEqual(150);
        expect(metricBox.x, 'селекты не перекрываются').toBeGreaterThanOrEqual(viewBox.x + viewBox.width);
        expect(Math.abs(metricBox.y - viewBox.y), 'селекты в одной строке').toBeLessThan(2);
      }

      for (const name of ['Снимки плана', 'Закрыть месяц', 'Сценарии']) {
        const control = button(page, name);
        await expect(control).toBeVisible();
        await expectTarget(control, mobile ? 44 : 40);
        expect(await control.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe('nowrap');
        expect((await textLineTops(control)).length, `${name}: одна строка`).toBeLessThanOrEqual(1);
        expect(
          await control.evaluate((element) => element.scrollWidth - element.clientWidth),
          `${name}: текст помещается`,
        ).toBeLessThanOrEqual(1);
        expect(await brokenWords(control), `${name}: без разрывов слов`).toEqual([]);
      }

      const boxes = await page.locator('.cal-grid [data-date]').evaluateAll((cells) =>
        cells.map((cell) => {
          const rect = cell.getBoundingClientRect();
          return {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          };
        }),
      );
      expect(boxes).toHaveLength(31);
      for (const box of boxes) {
        expect(box.width).toBeGreaterThanOrEqual(24);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(-0.5);
        expect(box.right).toBeLessThanOrEqual(viewport.width + 0.5);
        if (viewport.width === 320) expect(box.width).toBeLessThanOrEqual(43.5);
      }
      for (let index = 0; index < boxes.length; index += 1) {
        for (let other = index + 1; other < boxes.length; other += 1) {
          const a = boxes[index];
          const b = boxes[other];
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5;
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
          expect(overlapX && overlapY, 'дни месяца не накладываются').toBe(false);
        }
      }

      if ([320, 390, 1440].includes(viewport.width)) {
        await viewSelect.focus();
        await page.keyboard.press('ArrowDown');
        await expect(viewSelect).toHaveValue('week');
        await expect(page.locator('.cal-grid [data-date]')).toHaveCount(7);
        await page.keyboard.press('ArrowUp');
        await expect(viewSelect).toHaveValue('month');
        await expect(page.locator('.cal-grid [data-date]')).toHaveCount(31);

        await metricSelect.focus();
        await page.keyboard.press('ArrowDown');
        await expect(metricSelect).toHaveValue('available');
        await expect(page.locator('.cal-grid [data-date]')).toHaveCount(31);
        await page.keyboard.press('ArrowUp');
        await expect(metricSelect).toHaveValue('free');
        await expect(page.locator('.cal-grid [data-date]')).toHaveCount(31);
      }
    });
  }
});

test('календарь: мобильная шторка дня модальна, удерживает фокус и возвращает его на день', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openForecast(page, portfolio);
  const day = page.locator('.cal-cell[data-date="2026-12-15"] .cal-pick');
  const panel = page.locator('.cal-panel');
  await day.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toHaveAttribute('role', 'dialog');
  await expect(panel).toHaveAttribute('aria-modal', 'true');
  await expect(panel).toHaveAttribute('aria-label', /15 декабря/);
  expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  for (let index = 0; index < 14; index += 1) {
    await page.keyboard.press('Tab');
    expect(
      await panel.evaluate((element) => element.contains(document.activeElement)),
      'Tab остаётся внутри шторки',
    ).toBe(true);
  }
  for (let index = 0; index < 14; index += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(
      await panel.evaluate((element) => element.contains(document.activeElement)),
      'Shift+Tab остаётся внутри шторки',
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(day).toBeFocused();

  await day.click();
  await expect(panel).toHaveAttribute('role', 'dialog');
  await panel.locator('.cal-panel-close').click();
  await expect(panel).toBeHidden();
  await expect(day).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel).toBeVisible();
  expect(await panel.getAttribute('role')).toBeNull();
  expect(await panel.getAttribute('aria-modal')).toBeNull();
  await day.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  expect(await panel.getAttribute('role')).toBeNull();
  expect(await panel.getAttribute('aria-modal')).toBeNull();
  expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(false);
  expect(await day.evaluate((element) => element === document.activeElement)).toBe(true);
});

test('календарь: плановые и подтверждённые операции различаются формой и статусом', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  const account = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Плановый платёж',
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-14',
    accountId: account.id,
  });
  const confirmed = await addOperation(user.api, portfolio.id, {
    name: 'Подтверждённый платёж',
    kind: 'EXPENSE',
    amount: '2000',
    date: '2026-12-14',
    accountId: account.id,
  });
  await confirmOperation(user.api, portfolio.id, confirmed.id, {
    date: '2026-12-14',
    amount: '2000',
    accountId: account.id,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openForecast(page, portfolio);
  await page.locator('.cal-cell[data-date="2026-12-14"] .cal-pick').click();
  const panel = page.locator('.cal-panel');
  const planned = panel.locator('.cal-event[data-state="planned"]');
  const actual = panel.locator('.cal-event[data-state="actual"]');
  await expect(planned).toHaveCount(1);
  await expect(actual).toHaveCount(1);
  await expect(planned).toContainText('Плановый платёж');
  await expect(actual).toContainText('Подтверждённый платёж');
  await expect(planned.locator('.cal-status')).toContainText('В плане');
  await expect(actual.locator('.cal-status')).toContainText('Выполнена');
  await expect(planned.locator('.cal-status-dot')).toHaveCount(1);
  await expect(actual.locator('.cal-status svg')).toHaveCount(1);
  await expect(planned.locator('.cal-event-main')).toHaveCSS('border-top-style', 'dashed');
  await expect(actual.locator('.cal-event-main')).toHaveCSS('border-top-style', 'solid');
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    expect(await contrastOf(planned.locator('.cal-status'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(actual.locator('.cal-status'))).toBeGreaterThanOrEqual(4.5);
  }

  await page.getByLabel('Представление', { exact: true }).selectOption('day');
  await expect(page.locator('.cal-changes > span[data-state="planned"]')).toHaveCSS('border-left-style', 'dashed');
  await expect(page.locator('.cal-changes > span[data-state="actual"]')).toHaveCSS('border-left-style', 'solid');

  await page.getByLabel('Представление', { exact: true }).selectOption('list');
  const month = page
    .locator('.month-row')
    .filter({ hasText: /декабрь/ })
    .first();
  if ((await month.getAttribute('aria-expanded')) !== 'true') await month.click();
  const plannedMovement = page.locator('.movement[data-state="planned"]').filter({ hasText: 'Плановый платёж' });
  const actualMovement = page
    .locator('.movement[data-state="actual"]')
    .filter({ hasText: 'Подтверждённый платёж' });
  await expect(plannedMovement).toHaveCount(1);
  await expect(actualMovement).toHaveCount(1);
  await expect(plannedMovement.locator('.cal-status')).toContainText('В плане');
  await expect(actualMovement.locator('.cal-status')).toContainText('Выполнена');
  await expect(plannedMovement.locator('.plain')).toHaveCSS('border-top-style', 'dashed');
  await expect(actualMovement.locator('.plain')).toHaveCSS('border-top-style', 'solid');
});

test('календарь: переносы событий, стрелка переноса и 31 разрыв марта', async ({ page, user, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  const account = portfolio.account('Зарплатный');
  const longName = 'Коммунальные платежи за декабрь и интернет';
  for (const [name, amount] of [
    [longName, '12000'],
    ['Ещё один платёж', '8000'],
  ]) {
    await addOperation(user.api, portfolio.id, {
      name,
      kind: 'EXPENSE',
      amount,
      date: '2026-12-15',
      accountId: account.id,
    });
  }
  for (let day = 1; day <= 31; day += 1) {
    await addOperation(user.api, portfolio.id, {
      name: 'Плановый расход ' + day,
      kind: 'EXPENSE',
      amount: '500000',
      date: '2027-03-' + String(day).padStart(2, '0'),
      accountId: account.id,
    });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openForecast(page, portfolio);
  await page.locator('.cal-cell[data-date="2026-12-15"] .cal-pick').click();
  const panel = page.locator('.cal-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.cal-event')).toHaveCount(2);
  for (const event of await panel.locator('.cal-event').all()) {
    expect(await event.evaluate((element) => getComputedStyle(element).overflowWrap)).not.toBe('anywhere');
    expect(await event.locator('.cal-event-main').evaluate((element) => getComputedStyle(element).wordBreak)).toBe(
      'normal',
    );
    expect(await brokenWords(event.locator('.cal-event-name')), 'слова события не рвутся').toEqual([]);
    for (const action of await event.locator('button').all()) {
      const overflow = await action.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    }
  }
  const earlier = panel.getByRole('button', { name: 'Выполнить раньше' });
  await expect(earlier).toBeVisible();
  await expect(earlier).toHaveAttribute('title', 'Выполнить раньше');
  await expect(earlier.locator('svg')).toHaveCount(1);
  await expectTarget(earlier, 40);

  const forecast = await page.evaluate(async (id) => {
    const response = await fetch(
      '/api/portfolios/forecast?metric=free&months=36&start=2027-03-01&today=2026-12-12&portfolio=' +
        encodeURIComponent(id),
    );
    if (!response.ok) throw new Error('forecast ' + response.status + ' ' + (await response.text()));
    return response.json();
  }, portfolio.id);
  const expected = forecast
    .filter((day) => day.date >= '2027-03-01' && day.date <= '2027-03-31' && BigInt(day.freeLow) < 0n)
    .map((day) => ({ date: day.date, freeLow: day.freeLow }));
  expect(expected).toHaveLength(31);

  for (const first of ['2027-01-01', '2027-02-01', '2027-03-01']) {
    await button(page, 'Вперёд на период').click();
    await expect(page.locator('.cal-grid [data-date]').first()).toHaveAttribute('data-date', first);
  }
  const gaps = page.locator('.cal-gaps');
  const rows = gaps.locator('.cal-gap-row');
  await expect(gaps.locator('summary')).toContainText('Кассовые разрывы · 31');
  await expect(gaps.locator('details')).toHaveCount(0);
  await expect(rows).toHaveCount(31);
  const closedHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(closedHeight).toBeLessThan(2600);
  expect(await gaps.evaluate((element) => element.hasAttribute('open'))).toBe(false);
  const rendered = await rows.evaluateAll((items) =>
    items.map((item) => ({ date: item.dataset.date, freeLow: item.dataset.amount })),
  );
  expect(rendered).toEqual(expected);
  await gaps.locator('summary').click();
  await expect(gaps).toHaveAttribute('open', '');
  for (const [index, item] of expected.entries()) {
    const row = rows.nth(index);
    await expect(row).toContainText(rubles(item.freeLow));
    await expect(row.locator('.cal-gap-warning')).toContainText('Кассовый разрыв');
    await expect(row.locator('.cal-gap-warning svg')).toHaveCount(1);
  }
  const openHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(openHeight - closedHeight).toBeLessThan(700);
  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  await last.focus();
  await expect(last).toBeFocused();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);

  for (const theme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    expect(await contrastOf(rows.first().locator('.cal-gap-warning'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(rows.first().locator('.cal-gap-amount'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(page.locator('.cal-gaps > summary'))).toBeGreaterThanOrEqual(4.5);
  }
  // Ручной выбор светлой темы при тёмной системной теме должен менять палитру.
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const theme = page.locator('.workspace-sidebar .shell-appearance');
  await theme.getByRole('radio', { name: 'Светлая', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await contrastOf(rows.first().locator('.cal-gap-warning'))).toBeGreaterThanOrEqual(4.5);
  expect(await contrastOf(rows.first().locator('.cal-gap-amount'))).toBeGreaterThanOrEqual(4.5);
  await theme.getByRole('radio', { name: 'Тёмная', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(gaps).toHaveAttribute('open', '');
  await expect(rows).toHaveCount(31);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  const mobileHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(mobileHeight).toBeLessThan(3300);
});

test('вид «Список»: траты, предупреждения и ручная тема', async ({ page, user, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await addOperation(user.api, portfolio.id, {
    name: 'Просроченная подписка',
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-10',
    accountId: portfolio.account('Зарплатный').id,
  });
  for (const viewport of [
    { width: 320, height: 568, target: 44 },
    { width: 390, height: 844, target: 44 },
    { width: 1440, height: 900, target: 40 },
  ]) {
    await test.step(`${viewport.width}x${viewport.height}`, async () => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
      await openForecast(page, portfolio);
      await page.getByLabel('Представление', { exact: true }).selectOption('list');
      const spending = page.locator('.spending');
      await expect(spending).toBeVisible();
      await expect(spending.locator('.room-values strong').first()).toContainText('₽');
      await expectTarget(spending.locator('.spending-picker .period-trigger'), viewport.target);
      const overdue = spending.locator('details');
      await expect(overdue.locator('summary')).toContainText('Просроченные планы');
      await expectTarget(overdue.locator('summary'), viewport.target);
      await overdue.locator('summary').click();
      const overdueButton = overdue.getByRole('button', { name: /Просроченная подписка/ });
      await expect(overdueButton).toBeVisible();
      await expectTarget(overdueButton, viewport.target);
      expect(await brokenWords(overdueButton)).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0);
      if (viewport.width === 1440) {
        await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        expect(await contrastOf(spending.locator('summary'))).toBeGreaterThanOrEqual(4.5);
        await page
          .locator('.workspace-sidebar .shell-appearance')
          .getByRole('radio', { name: 'Светлая', exact: true })
          .check();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
        expect(await contrastOf(spending.locator('summary'))).toBeGreaterThanOrEqual(4.5);
        expect(await contrastOf(spending.locator('.room-values strong').first())).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

test('диалоги снимков, сценариев и закрытия месяца: цели, переносы, длинные списки и фокус', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await addOperation(user.api, portfolio.id, {
    name: 'Просроченная подписка',
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-10',
    accountId: portfolio.account('Зарплатный').id,
  });
  for (let index = 1; index <= 16; index += 1) {
    await apiPost(user.api, `/api/portfolios/${portfolio.id}/snapshots`, {
      name: 'Снимок ' + String(index).padStart(2, '0') + ' с длинным названием',
      today: '2026-12-12',
    });
    await apiPost(user.api, `/api/portfolios/${portfolio.id}/scenarios`, {
      name: 'Сценарий ' + String(index).padStart(2, '0') + ' с длинным названием',
      changes: [],
    });
  }

  for (const viewport of [
    { width: 320, height: 568, target: 44 },
    { width: 1440, height: 900, target: 40 },
  ]) {
    await test.step(`${viewport.width}x${viewport.height}`, async () => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
      await openForecast(page, portfolio);

      const snapshotsOpen = button(page, 'Снимки плана');
      await snapshotsOpen.click();
      const dialog = page.locator('dialog[open]');
      await expect(dialog).toBeVisible();
      const close = dialog.locator('.dialog-close');
      await expect(close).toHaveAccessibleName('Закрыть');
      await expectTarget(close, viewport.target);
      const snapshotItems = dialog.locator('.snapshots-list li');
      await expect(snapshotItems).toHaveCount(16);
      const firstSnapshot = snapshotItems.first();
      const compare = firstSnapshot.getByRole('button', { name: 'Сравнить', exact: true });
      await expectTarget(compare, viewport.target);
      expect(await compare.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe('nowrap');
      expect((await textLineTops(compare)).length).toBeLessThanOrEqual(1);
      const removeSnapshot = firstSnapshot.locator('.snapshot-remove');
      await expect(removeSnapshot).toHaveAccessibleName('Удалить снимок');
      await expect(removeSnapshot.locator('svg')).toHaveCount(1);
      await expectTarget(removeSnapshot, viewport.target);
      expect(await brokenWords(dialog)).toEqual([]);
      const lastSnapshot = snapshotItems.last();
      await lastSnapshot.scrollIntoViewIfNeeded();
      await expect(lastSnapshot).toBeVisible();
      await lastSnapshot.getByRole('button', { name: 'Сравнить', exact: true }).click();
      await expect(dialog.locator('.snapshot-compare')).toBeVisible();
      await expect(dialog.locator('.snapshot-table tbody tr')).toHaveCount(12);
      await expect(dialog).toContainText('Что изменилось');
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(snapshotsOpen).toBeFocused();

      const scenariosOpen = button(page, 'Сценарии');
      await scenariosOpen.click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.dialog-close')).toHaveAccessibleName('Закрыть');
      await expectTarget(dialog.locator('.dialog-close'), viewport.target);
      const scenarioItems = dialog.locator('.scenarios-list li');
      await expect(scenarioItems).toHaveCount(16);
      const firstScenario = scenarioItems.first();
      for (const name of ['Сравнить', 'Изменить']) {
        const action = firstScenario.getByRole('button', { name, exact: true });
        await expectTarget(action, viewport.target);
        expect(await action.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe('nowrap');
        expect((await textLineTops(action)).length).toBeLessThanOrEqual(1);
      }
      const removeScenario = firstScenario.locator('.scenario-remove');
      await expect(removeScenario).toHaveAccessibleName('Удалить сценарий');
      await expect(removeScenario.locator('svg')).toHaveCount(1);
      await expectTarget(removeScenario, viewport.target);
      expect(await brokenWords(dialog)).toEqual([]);

      await firstScenario.getByRole('button', { name: 'Изменить', exact: true }).click();
      const saveCompare = dialog.getByRole('button', { name: 'Сохранить и сравнить', exact: true });
      await expect(saveCompare).toBeVisible();
      await expectTarget(saveCompare, viewport.target);
      expect((await textLineTops(saveCompare)).length).toBeLessThanOrEqual(1);
      expect(await brokenWords(saveCompare)).toEqual([]);
      await dialog.getByRole('button', { name: '← К списку', exact: true }).click();
      await expect(scenarioItems).toHaveCount(16);
      const lastScenario = scenarioItems.last();
      await lastScenario.scrollIntoViewIfNeeded();
      await expect(lastScenario).toBeVisible();
      await lastScenario.getByRole('button', { name: 'Сравнить', exact: true }).click();
      await expect(dialog.locator('.scenario-compare')).toBeVisible();
      await expect(dialog.locator('.scenario-table tbody tr')).toHaveCount(12);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(scenariosOpen).toBeFocused();

      const monthCloseOpen = button(page, 'Закрыть месяц');
      await monthCloseOpen.click();
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Закрытие месяца');
      await expect(dialog).toContainText('Декабрь 2026');
      await expect(dialog.locator('.dialog-close')).toHaveAccessibleName('Закрыть');
      await expectTarget(dialog.locator('.dialog-close'), viewport.target);
      const salary = dialog.locator('.month-close-account').filter({ hasText: 'Зарплатный' });
      await expect(salary).toContainText('300 000 ₽');
      await salary.getByRole('textbox').fill('295000');
      await expect(salary).toContainText('Корректировка: −5 000 ₽');
      const reconcile = dialog.getByRole('button', { name: 'Сверить остатки', exact: true });
      await expectTarget(reconcile, viewport.target);
      expect((await textLineTops(reconcile)).length).toBeLessThanOrEqual(1);
      await expect(dialog).toContainText('Просроченная подписка');
      await expect(dialog).toContainText('Просрочена');
      const openOverdue = dialog.locator('.month-close-row').getByRole('button', { name: 'Открыть', exact: true });
      await expect(openOverdue).toBeVisible();
      await expectTarget(openOverdue, viewport.target);
      expect((await textLineTops(openOverdue)).length).toBeLessThanOrEqual(1);
      const finish = dialog.getByRole('button', { name: 'Создать снимок и закрыть месяц', exact: true });
      await expect(finish).toBeVisible();
      await expectTarget(finish, viewport.target);
      expect(await brokenWords(finish)).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(monthCloseOpen).toBeFocused();
    });
  }
});
