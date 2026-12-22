import { contrastOf } from './contrast.mjs';
import {
  addAccount,
  addOperation,
  apiGet,
  button,
  createPortfolio,
  expect,
  goToSection,
  test,
} from './fixtures.mjs';

const fixedNow = new Date('2026-12-12T12:00:00');

test('daily overview adapts to the first loan and preserves forecast when hidden', async ({ user, page }) => {
  const p = await createPortfolio(user.api, { name: 'Личный' });
  await page.goto('/');
  const home = page.locator('.home');
  const link = button(home.locator('.home-links'), 'Кредиты и долги');
  const room = home.locator('.tile-room strong');
  const settings = async (mode) => {
    await button(page, '⚙ Настроить главную').click();
    await page.getByRole('combobox', { name: 'Кредиты и долги', exact: true }).selectOption(mode);
    await button(page.locator('dialog'), 'Закрыть').last().click();
    await expect
      .poll(async () => (await apiGet(user.api, '/api/auth/preferences')).preferences.visibility?.loans)
      .toBe(mode);
  };
  await expect(home.locator('.home-grid > .tile').first()).toHaveClass(/tile-free/);
  await expect(button(home, 'Добавить счёт')).toBeVisible();
  await expect(link).toHaveCount(0);
  await settings('show');
  await expect(link).toBeVisible();
  await settings('auto');
  await expect(link).toHaveCount(0);
  await addAccount(user.api, p.id, { name: 'Кредит', base: 'LOAN', balance: '-5000' });
  await page.reload();
  await expect(link).toBeVisible();
  await expect(home.locator('.tile-debt')).toContainText('5 000 ₽');
  await expect(room).toContainText('₽');
  const value = await room.textContent();
  await settings('hide');
  await page.reload();
  await expect(room).toHaveText(value);
  await expect(link).toHaveCount(0);
  await expect(home.locator('.tile-debt')).toHaveCount(0);
  await button(home, 'Добавить · Расход').click();
  await expect(page.locator('dialog')).toBeVisible();
});

test('free money is the primary metric and spending room is explained as secondary', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/');
    const free = page.locator('.tile-free');
    const room = page.locator('.tile-room');
    await expect(free).toBeVisible();
    await expect(free).toContainText('Свободные деньги');
    await expect(room).toContainText('Можно потратить');
    await expect(free.locator('strong')).not.toHaveText((await room.locator('strong').innerText()).trim());
    const styles = await page.evaluate(() => {
      const freeTile = document.querySelector('.tile-free');
      const roomTile = document.querySelector('.tile-room');
      const freeButton = freeTile.querySelector('button.stat');
      return {
        freeBg: getComputedStyle(freeTile).backgroundImage,
        roomBg: getComputedStyle(roomTile).backgroundImage,
        freeColor: getComputedStyle(freeButton).color,
        freeNoteColor: getComputedStyle(freeTile.querySelector('.stat-note')).color,
        freeNote: freeTile.querySelector('.stat-note')?.textContent?.trim(),
        roomNote: roomTile.querySelector('.stat-note')?.textContent?.trim(),
      };
    });
    expect(styles.freeBg).toContain('rgb(7, 89, 71)');
    expect(styles.freeBg).toContain('rgb(9, 129, 97)');
    expect(styles.roomBg).toBe('none');
    expect(styles.freeColor).toBe('rgb(255, 255, 255)');
    expect(styles.freeNoteColor).toBe('rgb(242, 253, 250)');
    expect(styles.freeNote).toBe('Сейчас на свободных счетах');
    expect(styles.roomNote).toBe('После планов до даты и сверх минимума');
    expect(await contrastOf(room.locator('strong'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(room.locator('.stat-note'))).toBeGreaterThanOrEqual(4.5);
  }

  // Ручной выбор светлой темы сохраняется вопреки тёмной системной.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await button(page, '⚙ Настроить главную').click();
  await page.getByRole('combobox', { name: 'Тема', exact: true }).selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.locator('.tile-free button.stat').click();
  await expect(page.locator('dialog[open]')).toContainText('Будущие плановые операции здесь не учтены');
  await page.keyboard.press('Escape');
  await page.locator('.tile-room button.stat').click();
  await expect(page.locator('dialog[open]')).toContainText('сверх неснижаемого остатка');
});

test('attention separates overdue from product hints and does not stretch cards', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(fixedNow);
  const salary = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Просроченный платёж',
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-10',
    accountId: salary.id,
    done: false,
  });
  for (let i = 0; i < 5; i += 1) {
    await addOperation(user.api, portfolio.id, {
      name: 'План ' + (i + 1),
      kind: 'EXPENSE',
      amount: '100',
      date: '2026-12-1' + (5 + i),
      accountId: salary.id,
      done: false,
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/');
    const overdue = page.locator('.tile-attention .notice-overdue');
    await expect(overdue).toBeVisible();
    await expect(overdue).toContainText('Просрочена');
    await expect(overdue.locator('svg.notice-icon')).toBeVisible();
    await expect(
      overdue.getByRole('button', { name: 'Отложить до завтра', exact: true }).locator('svg'),
    ).toBeVisible();
    expect(await contrastOf(overdue.locator('.notice-text'))).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(overdue.locator('svg.notice-icon'))).toBeGreaterThanOrEqual(3);
    await expect(page.locator('.tile-attention')).not.toContainText('производственный календарь');
    const offers = page.locator('.home-offers');
    await expect(offers).toContainText('Загрузить производственный календарь');
    const attentionBox = await page.locator('.tile-attention').boundingBox();
    const nextBox = await page.locator('.tile-next').boundingBox();
    expect(attentionBox.height).toBeLessThan(nextBox.height);
    expect(await page.locator('.tile-attention').evaluate((el) => getComputedStyle(el).alignSelf)).toBe('start');
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.locator('.home-offers .notice-text').click();
  await expect(page.locator('.calendar-notice')).toBeVisible();
});

test('widget order persists after reload and keyboard close returns focus', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  const order = () =>
    page
      .locator('.home-grid .tile')
      .evaluateAll((items) =>
        items.map((item) => [...item.classList].find((name) => name.startsWith('tile-') && name !== 'tile-wide')),
      );
  const initial = await order();
  expect(initial.slice(0, 2)).toEqual(['tile-free', 'tile-room']);
  const settingsButton = page.getByRole('button', { name: '⚙ Настроить главную', exact: true });
  await settingsButton.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Настроить главную', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Выполнить раньше · Остаток на конец месяца', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(settingsButton).toBeFocused();
  const moved = await order();
  expect(moved.slice(0, 4)).toEqual(['tile-free', 'tile-room', 'tile-end', 'tile-gap']);
  await page.reload();
  await expect.poll(order).toEqual(moved);
});

test('context hints are compact, dismissible and stay disabled across screens', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const hint = page.locator('.context-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('В журнале можно отфильтровать');
  expect((await hint.boundingBox()).height).toBeLessThanOrEqual(110);
  await expect(button(hint, 'Скрыть подсказку')).toBeVisible();
  await expect(button(hint, 'Отключить все подсказки')).toBeVisible();
  await button(hint, 'Скрыть подсказку').click();
  await expect(hint).toHaveCount(0);
  await expect
    .poll(async () => (await apiGet(user.api, '/api/portfolios')).seenHints ?? [])
    .toContain('operations');
  await page.reload();
  await goToSection(page, 'Операции');
  await expect(page.locator('.context-hint')).toHaveCount(0);
  await goToSection(page, 'Счета');
  await expect(page.locator('.context-hint')).toContainText('Остатки на счетах');
  await goToSection(page, 'Аналитика');
  await expect(page.locator('.context-hint')).toContainText('Выберите период отчёта');
  await goToSection(page, 'Прогноз');
  const forecastHint = page.locator('.context-hint');
  await expect(forecastHint).toContainText('В календаре выберите день');
  await button(forecastHint, 'Отключить все подсказки').click();
  await expect(page.locator('.context-hint')).toHaveCount(0);
  await expect.poll(async () => (await apiGet(user.api, '/api/portfolios')).seenHints ?? []).toContain('disabled');
  await page.reload();
  for (const section of ['Операции', 'Счета', 'Аналитика', 'Прогноз']) {
    await goToSection(page, section);
    await expect(page.locator('.context-hint')).toHaveCount(0);
  }
});

test('mobile first screen keeps the primary metric and quick actions visible at 320x568', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  const navBox = await page.locator('nav.workspace-nav').boundingBox();
  for (const selector of [
    '.tile-free button.stat > span:first-child',
    '.tile-free button.stat strong',
    '.tile-room button.stat > span:first-child',
    '.tile-room button.stat strong',
  ]) {
    const box = await page.locator(selector).boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(navBox.y + 1);
  }
  const quick = page.locator('.home-quick .daily-actions button');
  await expect(quick).toHaveCount(3);
  for (let i = 0; i < 3; i += 1) {
    const box = await quick.nth(i).boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(navBox.y + 1);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button(page, 'Добавить · Расход').click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('long names and amounts do not overflow the home screen', async ({ page, user, portfolio }) => {
  const longAccount = await addAccount(user.api, portfolio.id, {
    name: 'Очень длинное название накопительного счёта для семейных целей и резерва',
    base: 'DEBIT',
    balance: '999999999999.99',
  });
  await addOperation(user.api, portfolio.id, {
    name: 'Очень длинное название операции для проверки переноса и отсутствия переполнения',
    kind: 'EXPENSE',
    amount: '1',
    date: '2026-12-15',
    accountId: longAccount.id,
    done: false,
  });
  await page.clock.setFixedTime(fixedNow);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.goto('/');
    await expect(page.locator('.tile-free')).toBeVisible();
    await expect(page.locator('.tile-next')).toContainText('Очень длинное название операции');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(1);
    const overflow = await page
      .locator('.home-grid .tile')
      .evaluateAll((items) => items.map((item) => item.scrollWidth - item.clientWidth));
    expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
  }
});
