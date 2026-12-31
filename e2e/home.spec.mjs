import { contrastOf } from './contrast.mjs';
import { seedDecember } from './december.mjs';
import {
  addAccount,
  addOperation,
  apiGet,
  button,
  createPortfolio,
  expect,
  goToSection,
  pickAsOf,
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
    await button(page, 'Настроить главную').click();
    await page.getByRole('combobox', { name: 'Кредиты и долги', exact: true }).selectOption(mode);
    await button(page.locator('dialog'), 'Закрыть').last().click();
    await expect
      .poll(async () => (await apiGet(user.api, '/api/auth/preferences')).preferences.visibility?.loans)
      .toBe(mode);
  };
  await expect(home.locator('.home-empty')).toBeVisible();
  await expect(button(home, 'Добавить счёт')).toBeVisible();
  await expect(link).toHaveCount(0);
  await settings('show');
  await expect(link).toBeVisible();
  await settings('auto');
  await expect(link).toHaveCount(0);
  await addAccount(user.api, p.id, { name: 'Кредит', base: 'LOAN', balance: '-5000' });
  await page.reload();
  await expect(home.locator('.home-briefing')).toBeVisible();
  await expect(link).toBeVisible();
  await expect(home.locator('.tile-debt')).toContainText('5 000 ₽');
  await expect(room).toContainText('₽');
  const value = await room.textContent();
  await settings('hide');
  await page.reload();
  await expect(room).toHaveText(value);
  await expect(link).toHaveCount(0);
  await expect(home.locator('.tile-debt')).toHaveCount(0);
  await page.getByRole('button', { name: 'Операция', exact: true }).filter({ visible: true }).last().click();
  await expect(page.locator('dialog')).toBeVisible();
});

test('calm overview puts the spendable amount first and keeps both calculations explainable', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/');
    const hero = page.locator('.home-briefing');
    await expect(hero).toBeVisible();
    await expect(hero).toHaveClass(/is-calm/);
    await expect(hero).toContainText('Ближайших разрывов нет');
    await expect(hero).toContainText('Проверено до');
    const free = page.locator('.tile-free');
    const room = page.locator('.tile-room');
    expect((await room.boundingBox()).x).toBeLessThan((await hero.locator('.home-briefing-title').boundingBox()).x);
    const chart = await page.locator('.home-flow').boundingBox();
    const events = await page.locator('.tile-next').boundingBox();
    expect(events.x).toBeGreaterThanOrEqual(chart.x + chart.width);
    await expect(free).toBeVisible();
    await expect(free).toContainText('Свободные деньги');
    await expect(room).toContainText('Можно потратить');
    await expect(free.locator('strong')).not.toHaveText((await room.locator('strong').innerText()).trim());
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.tile-free strong')).color))
      .toBe('rgb(255, 255, 255)');
    const styles = await page.evaluate(() => {
      const hero = document.querySelector('.home-briefing');
      const free = document.querySelector('.tile-free');
      return {
        heroBg: getComputedStyle(hero).backgroundImage,
        freeColor: getComputedStyle(free.querySelector('strong')).color,
        freeNoteColor: getComputedStyle(free.querySelector('.stat-note')).color,
        freeNote: free.querySelector('.stat-note')?.textContent?.trim(),
        roomNote: document.querySelector('.tile-room .stat-note')?.textContent?.trim(),
      };
    });
    expect(styles.heroBg).toContain('rgb(7, 89, 71)');
    expect(styles.heroBg).toContain('rgb(9, 129, 97)');
    expect(styles.freeColor).toBe('rgb(255, 255, 255)');
    expect(styles.freeNoteColor).toBe('rgb(242, 253, 250)');
    expect(styles.freeNote).toContain('Сейчас на свободных счетах');
    expect(styles.freeNote).toContain('12 декабря');
    expect(styles.roomNote).toContain('До 31 декабря');
    expect(styles.roomNote).toContain('сверх минимума');
  }

  // Ручной выбор светлой темы сохраняется вопреки тёмной системной.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/settings/appearance');
  await page.locator('.appearance-controls').getByRole('radio', { name: 'Светлая', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.goto('/');

  await page.locator('.tile-free').click();
  await expect(page.locator('dialog[open]')).toContainText('Будущие плановые операции здесь не учтены');
  await page.keyboard.press('Escape');
  await page.locator('.tile-room').click();
  await expect(page.locator('dialog[open]')).toContainText('сверх неснижаемого остатка');
});

test('gap briefing leads the page and is not repeated in attention', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.goto('/');
  const scope = await seedDecember(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?scope=' + scope);
  const hero = page.locator('.home-briefing.is-alert');
  await expect(hero).toBeVisible();
  await expect(hero).toHaveAttribute('data-status', 'gap');
  await expect(hero).toContainText('Проверено до 30 ноября 2027');
  await expect(hero).toContainText('13 декабря');
  await expect(hero).toContainText('Не хватит');
  await expect(hero).toContainText('50 000 ₽');
  await expect(hero).toContainText('Минимум −50 000 ₽');
  await expect(hero).toContainText('К вечеру 50 000 ₽');
  await expect(hero.locator('.home-briefing-primary')).toContainText('Разобрать 13 декабря');
  await expect(hero.locator(':scope > *').first()).toHaveClass('home-briefing-copy');
  const attention = page.locator('.tile-attention');
  await expect(attention).not.toContainText('Нехватка на счёте');
  await expect(attention).toContainText('Кредитка 2');
  const heroBox = await hero.boundingBox();
  const attentionBox = await attention.boundingBox();
  const flowBox = await page.locator('.home-flow').boundingBox();
  expect(heroBox.y + heroBox.height).toBeLessThanOrEqual(attentionBox.y);
  expect(attentionBox.y + attentionBox.height).toBeLessThanOrEqual(flowBox.y);
  await hero.locator('.home-briefing-primary').click();
  await expect(page.locator('.cal-panel')).toContainText('13 декабря');
});

test('attention separates overdue from product hints and keeps order above the forecast', async ({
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
    const flowBox = await page.locator('.home-flow').boundingBox();
    expect(attentionBox.y + attentionBox.height).toBeLessThanOrEqual(flowBox.y);
    expect(attentionBox.width).toBeGreaterThanOrEqual(flowBox.width);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.locator('.home-offers .notice-text').click();
  await expect(page.locator('.calendar-notice')).toBeVisible();
});

test('home settings hide optional blocks and return focus', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await expect(page.locator('.tile-savings')).toHaveCount(1);
  const settingsButton = page.getByRole('button', { name: 'Настроить главную', exact: true });
  await settingsButton.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Настроить главную', exact: true })).toBeVisible();
  await dialog.getByLabel('Накопления', { exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(settingsButton).toBeFocused();
  await expect(page.locator('.tile-savings')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.tile-free')).toBeVisible();
  await expect(page.locator('.tile-savings')).toHaveCount(0);
  await expect(page.locator('.tile-net')).toHaveCount(1);
});

test('more metrics are expanded by default and open explanations', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const more = page.locator('.home-more');
  await expect(more).toBeVisible();
  await expect(more).toHaveAttribute('open', '');
  await expect(more.locator('.tile-net')).toBeVisible();
  const summary = more.locator('summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(more).not.toHaveAttribute('open', '');
  await expect(more.locator('.tile-net')).not.toBeVisible();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('open', '');
  await expect(more.locator('.tile-net')).toBeVisible();
  await more.locator('.tile-net .stat').click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('Чистый капитал');
  await expect(dialog).toContainText('Зарплатный');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('background workspace refresh keeps the home briefing without loading flicker', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const hero = page.locator('.home-briefing');
  await expect(hero).toHaveAttribute('data-status', 'calm');
  const title = hero.locator('.home-briefing-title');
  const previousTitle = await title.innerText();
  const previousRoom = await hero.locator('.tile-room strong').innerText();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const routePattern = '**/api/portfolios/forecast*';
  await page.route(routePattern, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await addOperation(user.api, portfolio.id, {
      name: 'Фоновое изменение',
      kind: 'EXPENSE',
      amount: '100',
      date: '2026-12-20',
      accountId: portfolio.account('Зарплатный').id,
      done: false,
    });
    const forecast = page.waitForRequest((request) => request.url().includes('/api/portfolios/forecast'));
    await page.evaluate(() => window.dispatchEvent(new Event('mintyflow-sync')));
    await forecast;
    await expect(hero).toHaveAttribute('data-status', 'calm');
    await expect(title).toHaveText(previousTitle);
    await expect(hero.locator('.tile-room strong')).toHaveText(previousRoom);
    await expect(hero).not.toContainText('Расчёт');
    const response = page.waitForResponse((item) => item.url().includes('/api/portfolios/forecast'));
    release();
    await response;
  } finally {
    release();
  }
  await page.unroute(routePattern);
  await expect(hero).toHaveAttribute('data-status', 'calm');
  await expect(title).toHaveText(previousTitle);
});

test('background workspace failure keeps the current screen', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.goto('/');
  const hero = page.locator('.home-briefing');
  await expect(hero).toHaveAttribute('data-status', 'calm');
  const routePattern = /\/api\/portfolios\?/;
  await page.route(routePattern, (route) => route.abort());
  try {
    const failed = page.waitForEvent('requestfailed', (request) => routePattern.test(request.url()));
    await page.evaluate(() => window.dispatchEvent(new Event('mintyflow-sync')));
    await failed;
    await page.waitForTimeout(100);
    await expect(hero).toBeVisible();
    await expect(hero).toHaveAttribute('data-status', 'calm');
  } finally {
    await page.unroute(routePattern);
  }
  const restored = page.waitForResponse((response) => routePattern.test(response.url()));
  await page.evaluate(() => window.dispatchEvent(new Event('mintyflow-sync')));
  await restored;
  await expect(hero).toHaveAttribute('data-status', 'calm');
});

test('forecast failure shows a local retry and recovers', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.route('**/api/portfolios/forecast*', (route) => route.abort());
  await page.goto('/');
  const hero = page.locator('.home-briefing.is-error');
  await expect(hero).toBeVisible();
  await expect(hero).toContainText('Не удалось проверить остатки');
  await expect(hero).toContainText('Не удалось связаться с сервером');
  const retry = hero.getByRole('button', { name: 'Проверить ещё раз', exact: true });
  await expect(retry).toBeVisible();
  await page.unroute('**/api/portfolios/forecast*');
  await retry.click();
  await expect(page.locator('.home-briefing.is-calm')).toBeVisible();
  await expect(page.locator('.tile-free strong')).not.toHaveText('…');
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
  await expect(page.locator('.home-briefing')).toBeVisible();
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
  await goToSection(page, 'Портфели');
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
  for (const section of ['Операции', 'Портфели', 'Аналитика', 'Прогноз']) {
    await goToSection(page, section);
    await expect(page.locator('.context-hint')).toHaveCount(0);
  }
});

test('mobile first screen keeps verdict, both figures and quick entry at 320x568', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  const hero = page.locator('.home-briefing');
  await expect(hero).toBeVisible();
  await expect(hero.locator('.home-briefing-title')).toContainText('Ближайших разрывов нет');
  const navBox = await page.locator('nav.workspace-nav').boundingBox();
  for (const selector of [
    '.home-briefing-title',
    '.home-briefing-primary',
    '.tile-free strong',
    '.tile-room strong',
    '.tile-room .stat-note',
  ]) {
    const box = await page.locator(selector).first().boundingBox();
    expect(box, selector).not.toBeNull();
    expect(box.y, selector).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, selector).toBeLessThanOrEqual(navBox.y + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.locator('nav.workspace-nav').getByRole('button', { name: 'Операция', exact: true }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await button(page, 'Запланировать').click();
  await expect(page.locator('dialog[open] .operation-form')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('mobile 390x844 shows spendable money first and skips empty alerts', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const hero = page.locator('.home-briefing');
  await expect(hero).toBeVisible();
  const navBox = await page.locator('nav.workspace-nav').boundingBox();
  const heroBox = await hero.boundingBox();
  await expect(page.locator('.tile-attention')).toHaveCount(0);
  await expect(hero.locator('.home-figure').first()).toHaveClass(/tile-room/);
  const flowBox = await page.locator('.home-flow').boundingBox();
  expect(heroBox.y + heroBox.height).toBeLessThanOrEqual(navBox.y + 1);
  expect((await page.locator('.tile-room').boundingBox()).y).toBeLessThan(
    (await hero.locator('.home-briefing-title').boundingBox()).y,
  );
  const events = await page.locator('.tile-next').boundingBox();
  expect(events.y + events.height).toBeLessThanOrEqual(flowBox.y);
  expect(flowBox.y).toBeLessThan(navBox.y);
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
    await expect(page.locator('.home-briefing')).toBeVisible();
    await expect(page.locator('.tile-next')).toContainText('Очень длинное название операции');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(1);
    const overflow = await page
      .locator('.home-briefing, .home-figure, .tile-next, .home-accounts, .home-more, .home-attention')
      .evaluateAll((items) => items.map((item) => item.scrollWidth - item.clientWidth));
    expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
  }
});

for (const width of [390, 1440]) {
  test(`${width} changed spending horizon never displays a previous result while pending or after failure`, async ({
    page,
    portfolio,
  }) => {
    expect(portfolio.id).toBeTruthy();
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(fixedNow);
    await page.goto('/');
    const hero = page.locator('.home-briefing');
    const room = hero.locator('.tile-room');
    await expect(hero).toHaveAttribute('data-status', 'calm');
    await expect(room).toContainText('До 31 декабря');
    const previous = await room.locator('strong').innerText();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const routePattern = '**/api/portfolios/forecast*';
    await page.route(routePattern, async (route) => {
      await gate;
      await route.abort();
    });
    try {
      await button(page, 'Настроить главную').click();
      await page.getByRole('button', { name: /Горизонт · Можно потратить/ }).click();
      await page.locator('.picker-chip').filter({ hasText: '3 мес.' }).click();
      await page.locator('.picker-apply').click();
      await page.keyboard.press('Escape');
      await expect(room).toContainText('До 28 февраля');
      await expect(room.locator('strong')).not.toHaveText(previous);
      await expect(hero).toHaveAttribute('data-status', 'loading');
      await expect(room).toBeDisabled();
    } finally {
      release();
    }
    await expect(hero).toHaveAttribute('data-status', 'error');
    await expect(room).toBeDisabled();
    await expect(hero.locator('.tile-free')).toBeEnabled();
    await expect(room.locator('strong')).not.toHaveText(previous);
    await page.unroute(routePattern);
    await button(hero, 'Проверить ещё раз').click();
    await expect(hero).toHaveAttribute('data-status', 'calm');
    await expect(room).toBeEnabled();
    await expect(room).toContainText('До 28 февраля');
  });

  test(`${width} events show their horizon and date changes preserve focus`, async ({ page, portfolio }) => {
    expect(portfolio.id).toBeTruthy();
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(fixedNow);
    await page.goto('/');
    await button(page, 'Настроить главную').click();
    await page.locator('dialog[open]').getByLabel('Остаток по дням', { exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await expect(page.locator('.tile-next')).toContainText('До 31 декабря');
    await expect(page.locator('.home-flow')).toHaveCount(0);
    await pickAsOf(page, '2026-12-15');
    await expect(page.locator('.tile-free')).toContainText('15 декабря');
    await expect(page.locator('.home-briefing')).toHaveAttribute('data-status', 'calm');
    await expect(page.locator('.home-title .as-of .period-trigger')).toBeFocused();
  });
}

test('home search dialog spaces heading, field and result buttons without overlap', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(fixedNow);
    await page.goto('/');
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    const heading = dialog.getByRole('heading', { name: 'Поиск', exact: true });
    const input = dialog.getByRole('searchbox', { name: 'Поиск', exact: true });
    await expect(heading).toBeVisible();
    await expect(input).toBeFocused();
    const [headingBox, inputBox, firstButtonBox] = await Promise.all([
      heading.boundingBox(),
      input.boundingBox(),
      dialog.getByRole('button', { name: 'Календарь', exact: true }).boundingBox(),
    ]);
    expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(inputBox.y);
    expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(firstButtonBox.y);
    const buttons = dialog.locator('.home-search > button');
    const boxes = await buttons.evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
      }),
    );
    for (let i = 1; i < boxes.length; i += 1) {
      expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});
