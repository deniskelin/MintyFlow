import { apiGet, apiPost, button, expect, goToSection, test } from './fixtures.mjs';

async function expectPortfolioIconsCentered(page) {
  const icons = await page.evaluate(() =>
    [...document.querySelectorAll('.workspace-sidebar .portfolio-panel .choices button')].map((button) => {
      const box = button.getBoundingClientRect();
      const icon = button.querySelector('.portfolio-icon')?.getBoundingClientRect();
      return icon ? Math.abs(icon.x + icon.width / 2 - (box.x + box.width / 2)) : null;
    }),
  );
  expect(icons.length).toBeGreaterThan(0);
  for (const offset of icons) {
    expect(offset).not.toBeNull();
    expect(offset).toBeLessThanOrEqual(1);
  }
}

test('groups collapse, extra menu items persist and hidden accounts still allow adding a loan', async ({
  page,
  portfolio,
  user,
}) => {
  expect(portfolio.id).toBeTruthy();
  const path = '/api/auth/preferences';
  const settings = await apiGet(user.api, path);
  await apiPost(user.api, path, { ...settings, preferences: { visibility: { accounts: 'hide', loans: 'hide' } } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  await nav.getByRole('link', { name: 'Все возможности', exact: true }).click();
  await expect(page).toHaveURL(/\/capabilities\?portfolio=/);
  await expect(button(nav, 'Портфели')).toHaveCount(0);
  const menu = page.locator('.capabilities .navigation-menu');
  const desktopMenu = menu.locator('[data-menu-scope="desktop"]');
  const mobileMenu = menu.locator('[data-menu-scope="mobile"]');
  await expect(menu.getByRole('heading', { name: 'Меню', exact: true })).toBeVisible();
  await expect(desktopMenu.getByRole('heading', { name: 'На компьютере', exact: true })).toBeVisible();
  await expect(mobileMenu.getByRole('heading', { name: 'На телефоне', exact: true })).toBeVisible();
  await expect(menu.getByRole('heading', { name: 'Основные разделы', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('heading', { name: 'Счета и кредиты', exact: true })).toBeVisible();
  const operationsGroup = page
    .locator('.capabilities .navigation-groups')
    .getByRole('region', { name: 'Операции', exact: true });
  await button(operationsGroup, 'Новая операция').click();
  await expect(page.locator('dialog[open]')).toContainText('Что добавить?');
  await page.keyboard.press('Escape');
  await expect(button(menu, 'Закрепить История и корзина')).toHaveCount(0);
  await expect(desktopMenu.locator('.shortcut-row')).toHaveCount(6);
  await expect(mobileMenu.locator('.shortcut-row')).toHaveCount(6);
  const addItem = button(desktopMenu, 'Добавить ещё пункт');
  const plus = await addItem.locator('path').getAttribute('d');
  await addItem.click();
  expect(await addItem.locator('path').getAttribute('d')).not.toBe(plus);
  const picker = desktopMenu.locator('.shortcut-picker');
  await expect(picker.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
  await button(picker, 'История и корзина').click();
  await expect(button(desktopMenu.locator('.shortcut-row'), 'История и корзина')).toBeVisible();
  await menu.getByRole('link', { name: 'Добавить кредит', exact: true }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]+\/new\?base=LOAN$/);
  await expect(page.locator('select[name=typeId] option:checked')).toContainText('Кредит / Заём');
  await page.reload();
  await button(nav, 'История и корзина').click();
  const history = page.locator('.op-history');
  await button(history, 'Корзина').click();
  await expect(button(history, 'Корзина')).toHaveAttribute('aria-pressed', 'true');
});

test('portfolio trash shows an icon expanded and centers it when the sidebar collapses', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  const trashed = await apiPost(user.api, '/api/portfolios', { name: 'В корзину', minimum: '0' });
  await apiPost(user.api, `/api/portfolios/${trashed.id}/lifecycle`, { action: 'TRASH', name: 'В корзину' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const bin = page.locator('.workspace-sidebar .portfolio-panel > button.plain');
  await expect(bin).toBeVisible();
  await expect(bin).toContainText('Корзина (1)');
  const icon = bin.locator('svg');
  await expect(icon).toBeVisible();
  await button(page, 'Свернуть меню').click();
  const offset = await bin.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const iconBox = element.querySelector('svg').getBoundingClientRect();
    return Math.abs(iconBox.x + iconBox.width / 2 - (box.x + box.width / 2));
  });
  expect(offset).toBeLessThanOrEqual(1);
});

test('phone offers five default actions, reports via More, keyboard focus and saved shortcuts', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  const defaultLabels = ['Главная', 'Операции', 'Операция', 'Календарь', 'Ещё'];
  const navLabels = () =>
    nav
      .locator('button, a')
      .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') || item.textContent.trim()));
  await expect(nav.locator('button, a')).toHaveCount(5);
  expect(await navLabels()).toEqual(defaultLabels);
  for (const name of ['Главная', 'Операции', 'Операция', 'Календарь'])
    await expect(button(nav, name)).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Ещё', exact: true })).toBeVisible();
  await button(nav, 'Операция').click();
  const quick = page.locator('.navigation-menu');
  for (const action of ['Расход', 'Доход', 'Перевод', 'Запланировать', 'Платёж по кредиту'])
    await expect(button(quick, action)).toBeVisible();
  await page.keyboard.press('Escape');

  const more = nav.getByRole('link', { name: 'Ещё', exact: true });
  await more.click();
  await expect(page).toHaveURL(/\/capabilities\?portfolio=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Ещё', exact: true })).toBeFocused();
  const menu = page.locator('.capabilities .navigation-menu');
  const mobileMenu = menu.locator('[data-menu-scope="mobile"]');
  const appearance = menu.locator('.appearance-switcher');
  await expect(appearance.getByRole('radio', { name: 'Системная', exact: true })).toBeVisible();
  await expect(appearance.getByRole('radio', { name: 'Светлая', exact: true })).toBeVisible();
  await expect(appearance.getByRole('radio', { name: 'Тёмная', exact: true })).toBeVisible();
  await expect(appearance.getByRole('button', { name: /^Палитра: / })).toBeVisible();
  await expect(button(menu, 'Выйти')).toBeVisible();
  await button(mobileMenu.locator('.navigation-link'), 'Отчёты').click();
  await expect(page.getByRole('heading', { name: 'Отчёты', exact: true })).toBeVisible();
  await button(nav, 'Главная').click();
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();

  await more.click();
  await expect(mobileMenu.getByRole('heading', { name: 'На телефоне', exact: true })).toBeVisible();
  const grip = (name) => mobileMenu.getByRole('button', { name: 'Переместить ' + name, exact: true });
  await grip('Отчёты').dragTo(grip('Операции'));
  await expect(button(nav, 'Отчёты')).toBeVisible();
  await grip('Новая операция').press('ArrowDown');
  await expect(button(nav, 'Операция')).toHaveCount(0);
  await button(mobileMenu, 'Новая операция').click();
  await expect(button(page.locator('dialog'), 'Расход')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(nav, 'Отчёты').click();
  await expect(page.getByRole('heading', { name: 'Отчёты', exact: true })).toBeVisible();
  await page.reload();
  await expect(button(nav, 'Отчёты')).toBeVisible();
  expect(await navLabels()).toEqual(['Главная', 'Отчёты', 'Операции', 'Календарь', 'Ещё']);

  await nav.getByRole('link', { name: 'Ещё', exact: true }).click();
  await button(mobileMenu, 'Сбросить').click();
  expect(await navLabels()).toEqual(defaultLabels);
});

test('phone preserves legacy shortcuts and supports tapping the grip', async ({ page, user, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  const path = '/api/auth/preferences';
  const settings = await apiGet(user.api, path);
  await apiPost(user.api, path, {
    ...settings,
    preferences: { mobileShortcuts: ['accounts', 'analytics', 'overview'] },
  });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  await expect(nav.locator('button, a')).toHaveText(['Портфели', 'Отчёты', 'Операция', 'Главная', 'Ещё']);
  await nav.getByRole('link', { name: 'Ещё' }).click();
  const mobileMenu = page.locator('.capabilities .navigation-menu [data-menu-scope="mobile"]');
  await button(mobileMenu, 'Переместить Главная').click();
  await button(page, 'Переместить Главная, Позиция 5').click();
  await expect(nav.locator('button, a')).toHaveText(['Портфели', 'Отчёты', 'Операция', 'Операции', 'Ещё']);
});

test('desktop menu reorders items and changes their count by dragging across the divider', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  const navButton = (name) => nav.getByRole('button', { name, exact: true });
  for (const name of ['Главная', 'Операции', 'Операция', 'Календарь', 'Отчёты']) {
    await expect(navButton(name)).toBeVisible();
  }
  await expect(navButton('Портфели')).toHaveCount(0);
  await nav.getByRole('link', { name: 'Все возможности', exact: true }).click();
  const menu = page.locator('.capabilities .navigation-menu');
  const desktopMenu = menu.locator('[data-menu-scope="desktop"]');
  await expect(desktopMenu.getByRole('heading', { name: 'На компьютере', exact: true })).toBeVisible();
  const grip = (name) => desktopMenu.getByRole('button', { name: 'Переместить ' + name, exact: true });
  await expect(desktopMenu.locator('.shortcut-row')).toHaveCount(6);
  await expect(desktopMenu.locator('.shortcut-row[data-zone="panel"]')).toHaveCount(5);

  await grip('Отчёты').dragTo(grip('Главная'));
  await grip('Новая операция').dragTo(grip('Портфели'));
  await expect(desktopMenu.locator('.shortcut-row[data-zone="panel"]')).toHaveCount(4);
  await grip('Портфели').dragTo(grip('Главная'));
  await expect(desktopMenu.locator('.shortcut-row[data-zone="panel"]')).toHaveCount(5);
  await expect(navButton('Портфели')).toBeVisible();
  await expect(navButton('Операция')).toHaveCount(0);

  await page.reload();
  await expect(navButton('Портфели')).toBeVisible();
  const labels = await nav
    .locator('button:not(.sidebar-toggle), a')
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') || item.textContent.trim()));
  expect(labels).toEqual(['Отчёты', 'Портфели', 'Главная', 'Операции', 'Календарь', 'Все возможности']);

  await page.getByRole('link', { name: 'Все возможности', exact: true }).click();
  const reloaded = page.locator('.capabilities .navigation-menu [data-menu-scope="desktop"]');
  await button(reloaded, 'Новая операция').click();
  await expect(page.locator('dialog[open]')).toContainText('Что добавить?');
  await page.keyboard.press('Escape');
  await button(reloaded, 'Сбросить').click();
  for (const name of ['Главная', 'Операции', 'Операция', 'Календарь', 'Отчёты']) {
    await expect(navButton(name)).toBeVisible();
  }
  await expect(navButton('Портфели')).toHaveCount(0);

  await button(reloaded, 'Добавить ещё пункт').click();
  await button(reloaded.locator('.shortcut-picker'), 'Импорт и экспорт').click();
  const added = button(reloaded.locator('.shortcut-row'), 'Импорт и экспорт');
  await expect(added).toBeVisible();
  await expect(navButton('Импорт и экспорт')).toBeVisible();
  await button(reloaded, 'Убрать из меню Импорт и экспорт').click();
  await expect(added).toHaveCount(0);
  await expect(navButton('Импорт и экспорт')).toHaveCount(0);
});

test('desktop menu toggles extra blocks and edits the phone menu from a computer', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const sidebar = page.locator('.workspace-sidebar');
  const portfolioPanel = page.locator('.workspace-sidebar > .portfolio-panel');
  await expect(portfolioPanel).toBeVisible();
  await page.locator('nav.workspace-nav').getByRole('link', { name: 'Все возможности', exact: true }).click();
  const menu = page.locator('.capabilities .navigation-menu');
  const desktopMenu = menu.locator('[data-menu-scope="desktop"]');
  const mobileMenu = menu.locator('[data-menu-scope="mobile"]');
  const portfolioBlock = desktopMenu.getByRole('checkbox', { name: 'Портфели', exact: true });
  const planning = desktopMenu.getByRole('checkbox', { name: 'Планирование', exact: true });
  await expect(portfolioBlock).toBeChecked();
  await expect(planning).not.toBeChecked();
  await portfolioBlock.uncheck();
  await expect(portfolioPanel).toHaveCount(0);
  await planning.check();
  const block = sidebar.getByRole('region', { name: 'Планирование', exact: true });
  await expect(block).toBeVisible();
  await expect(block.getByRole('button', { name: 'Календарь на месяц', exact: true })).toBeVisible();

  const phoneOrder = () =>
    mobileMenu.locator('.shortcut-row').evaluateAll((rows) =>
      rows
        .map((row) => ({ row, order: Number(row.style.order || 0) }))
        .sort((a, b) => a.order - b.order)
        .map(({ row }) => {
          const first = row.querySelector('button');
          return first?.getAttribute('aria-label') || first?.textContent?.trim();
        }),
    );
  expect((await phoneOrder()).slice(0, 4)).toEqual(['Главная', 'Операции', 'Новая операция', 'Календарь']);
  await mobileMenu.getByRole('button', { name: 'Переместить Отчёты', exact: true }).press('ArrowUp');
  await page.reload();
  const phoneMenu = page.locator('.capabilities .navigation-menu [data-menu-scope="mobile"]');
  await expect(phoneMenu.getByRole('heading', { name: 'На телефоне', exact: true })).toBeVisible();
  expect(
    (
      await phoneMenu.locator('.shortcut-row').evaluateAll((rows) =>
        rows
          .map((row) => ({ row, order: Number(row.style.order || 0) }))
          .sort((a, b) => a.order - b.order)
          .map(({ row }) => {
            const first = row.querySelector('button');
            return first?.getAttribute('aria-label') || first?.textContent?.trim();
          }),
      )
    ).slice(0, 4),
  ).toEqual(['Главная', 'Операции', 'Новая операция', 'Отчёты']);
  await expect(portfolioPanel).toHaveCount(0);
  await expect(sidebar.getByRole('region', { name: 'Планирование', exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');
  await expect(button(nav, 'Отчёты')).toBeVisible();
  await expect(button(nav, 'Календарь')).toHaveCount(0);
});

test('settings use the unified menu and portfolio reaches settings from it', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.locator('.tile-free')).toBeVisible();
    const nav = page.locator('nav.workspace-nav');
    if (viewport.width <= 720) {
      await nav.getByRole('link', { name: 'Ещё', exact: true }).click();
      await button(page.locator('.navigation-menu .navigation-link'), 'Открыть настройки').click();
    } else {
      await button(page.locator('.workspace-sidebar'), 'Настройки').click();
    }
    await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
    await expect(nav).toBeVisible();
    await expect(page.locator('.settings-root')).toBeVisible();
    await expect(page.locator('.workspace-sidebar .shell-settings')).toHaveAttribute('aria-current', 'page');
    if (viewport.width <= 720) {
      await button(nav, 'Главная').click();
      await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    } else {
      await page.locator('.workspace-sidebar .portfolio-panel-title').click();
      await expect(page.getByRole('heading', { name: 'Портфели', exact: true })).toBeVisible();
    }
    await expect(page.locator('.workspace-main')).toBeVisible();
    await expect(page.locator('.settings-page')).toHaveCount(0);
    await expect(page.locator('.workspace-sidebar')).toBeVisible();
  }
});

test('unified menu routes between settings, journal and portfolios from both entry points', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await apiPost(user.api, '/api/portfolios', { name: 'Дача', minimum: '0' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');

  await nav.getByRole('link', { name: 'Все возможности', exact: true }).click();
  const menu = page.locator('.navigation-menu');
  const openSettings = menu.getByRole('button', { name: 'Открыть настройки', exact: true });
  await expect(openSettings).toBeVisible();
  await openSettings.click();
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  await expect(nav).toBeVisible();
  await expect(page.locator('.workspace-sidebar .shell-settings')).toHaveAttribute('aria-current', 'page');

  await page.locator('.settings-root').getByRole('link', { name: 'Безопасность', exact: true }).click();
  await expect(page).toHaveURL('/settings/security');
  await expect(
    page.locator('.settings-content').getByRole('heading', { name: 'Безопасность', exact: true }),
  ).toBeVisible();

  await button(nav, 'Операции').click();
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
  await expect(page.locator('.settings-page')).toHaveCount(0);
  await expect(nav.locator('[aria-current="page"]')).toContainText('Операции');

  await button(page.locator('.workspace-sidebar'), 'Настройки').click();
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  await expect(page.locator('.settings-root')).toBeVisible();

  const dacha = page.locator('.workspace-sidebar .portfolio-panel .choices button[title="Дача"]');
  await dacha.click();
  await expect(page.getByRole('heading', { name: 'Дача', exact: true })).toBeVisible();
  await expect(page.locator('.settings-page')).toHaveCount(0);
  await expect(dacha).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.workspace-sidebar .portfolio-panel-title')).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Все возможности', exact: true })).not.toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
});

test('portfolio screens fall back to the overflow link only when the portfolio block is disabled', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/accounts/${portfolio.id}`);
  const title = page.locator('.workspace-sidebar .portfolio-panel-title');
  const more = page.locator('nav.workspace-nav').getByRole('link', { name: 'Все возможности', exact: true });
  await expect(title).toHaveAttribute('aria-current', 'page');
  await expect(more).not.toHaveAttribute('aria-current', 'page');
  await expect(page.locator('nav.workspace-nav [aria-current="page"]')).toHaveCount(0);

  const path = '/api/auth/preferences';
  const settings = await apiGet(user.api, path);
  await apiPost(user.api, path, {
    ...settings,
    preferences: { ...settings.preferences, desktopBlocks: [] },
  });
  await page.reload();
  await expect(page.locator('.workspace-sidebar > .portfolio-panel')).toHaveCount(0);
  await expect(more).toHaveAttribute('aria-current', 'page');
});

test('menu opens a requested settings section and mobile settings keep the bottom menu', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const nav = page.locator('nav.workspace-nav');

  await nav.getByRole('link', { name: 'Все возможности', exact: true }).click();
  await page
    .locator('.navigation-menu .navigation-link')
    .getByRole('button', { name: 'Безопасность', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/security');
  await expect(
    page.locator('.settings-content').getByRole('heading', { name: 'Безопасность', exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await nav.getByRole('link', { name: 'Ещё', exact: true }).click();
  await button(page.locator('.navigation-menu'), 'Открыть настройки').click();
  await expect(page).toHaveURL('/settings');
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Ещё', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.settings-root')).toBeVisible();

  await page.locator('.settings-root').getByRole('link', { name: 'Устройства и действия', exact: true }).click();
  await expect(page).toHaveURL('/settings/devices');
  await expect(
    page.locator('.settings-content').getByRole('heading', { name: 'Устройства и действия', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Путь экрана' })
    .getByRole('link', { name: 'Настройки', exact: true })
    .click();
  await expect(page).toHaveURL('/settings');
  await expect(page.locator('.settings-root')).toBeVisible();

  await button(nav, 'Главная').click();
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  await expect(page.locator('.settings-page')).toHaveCount(0);
});

test('collapsed sidebar keeps settings available and remembers its state', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await button(page, 'Свернуть меню').click();
  await expect(page.locator('.workspace-sidebar')).toHaveClass(/collapsed/);
  await expectPortfolioIconsCentered(page);

  await button(page, 'Настройки').click();
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  await expect(page.locator('.workspace-sidebar')).toHaveClass(/collapsed/);
  await expect(page.locator('.workspace-sidebar .shell-settings')).toHaveAttribute('aria-current', 'page');

  await page.locator('.workspace-sidebar .portfolio-panel-title').click();
  await expect(page.getByRole('heading', { name: 'Портфели', exact: true })).toBeVisible();
  await expect(page.locator('.workspace-sidebar')).toHaveClass(/collapsed/);
});

test('shell keeps the sidebar outside content and uses the full available width', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  for (const [width, height, sidebar] of [
    [1920, 1080, 240],
    [1440, 900, 240],
    [1199, 800, 72],
    [1024, 768, 72],
    [768, 1024, 72],
    [721, 800, 72],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.tile-free')).toBeVisible();
    await expect(page.locator('.workspace-main')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Свернуть меню', exact: true })).toHaveCount(
      width >= 1200 ? 1 : 0,
    );
    if (width >= 1200) {
      const appearance = page.locator('.workspace-sidebar .shell-appearance');
      await expect(appearance.getByRole('radio', { name: 'Системная', exact: true })).toBeVisible();
      await expect(appearance.getByRole('button', { name: /^Палитра: / })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible();
    } else {
      await expectPortfolioIconsCentered(page);
    }
    const metrics = await page.evaluate(() => {
      const side = document.querySelector('.workspace-sidebar').getBoundingClientRect();
      const workspace = document.querySelector('.workspace').getBoundingClientRect();
      const main = document.querySelector('.workspace-main');
      const mainRect = main.getBoundingClientRect();
      const header = document.querySelector('.workspace > .screen-path').getBoundingClientRect();
      const style = getComputedStyle(main);
      return {
        sideX: side.x,
        sideY: side.y,
        sideWidth: side.width,
        sideHeight: side.height,
        headerHeight: header.height,
        mainTop: mainRect.top,
        headerBottom: header.bottom,
        mainWidth: mainRect.width,
        workspaceWidth: workspace.width,
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
        paddingLeft: parseFloat(style.paddingLeft),
        paddingRight: parseFloat(style.paddingRight),
      };
    });
    const expectedPadding = Math.min(32, Math.max(16, width * 0.02));
    expect(metrics.pageWidth, `${width}: нет горизонтального переполнения`).toBeLessThanOrEqual(
      metrics.viewportWidth,
    );
    expect(metrics.sideX, `${width}: панель у левого края`).toBeCloseTo(0, 1);
    expect(metrics.sideY, `${width}: панель от верха`).toBeCloseTo(0, 1);
    expect(metrics.sideWidth, `${width}: ширина панели`).toBeCloseTo(sidebar, 1);
    expect(metrics.sideHeight, `${width}: высота панели`).toBeCloseTo(height, 1);
    expect(metrics.headerHeight, `${width}: высота заголовка`).toBeCloseTo(64, 1);
    expect(metrics.mainTop, `${width}: панель не добавляет строку`).toBeCloseTo(metrics.headerBottom, 1);
    expect(metrics.paddingLeft, `${width}: левый отступ`).toBeCloseTo(expectedPadding, 1);
    expect(metrics.paddingRight, `${width}: правый отступ`).toBeCloseTo(expectedPadding, 1);
    expect(metrics.mainWidth, `${width}: колонка контента`).toBeCloseTo(metrics.workspaceWidth - sidebar, 1);
    const inner = metrics.mainWidth - metrics.paddingLeft - metrics.paddingRight;
    expect(inner, `${width}: полезная ширина`).toBeCloseTo(
      metrics.workspaceWidth - sidebar - expectedPadding * 2,
      1,
    );
  }
});

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`calendar keeps the view and accounts show balances above the fold at ${width}`, async ({
    page,
    portfolio,
  }) => {
    expect(portfolio.id).toBeTruthy();
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date('2026-12-12T09:00:00Z'));
    await page.goto('/');
    const nav = page.locator('nav.workspace-nav');
    const more = nav.getByRole('link', { name: width === 390 ? 'Ещё' : 'Все возможности', exact: true });
    const menu = page.locator('.navigation-groups');
    await more.click();
    const calendar = button(
      page.locator(`.capabilities .navigation-menu [data-menu-scope="${width === 390 ? 'mobile' : 'desktop'}"]`),
      'Календарь',
    );
    await expect(calendar).toHaveCount(1);
    await calendar.click();
    const view = page.getByLabel('Представление', { exact: true });
    await view.selectOption('week');
    await button(nav, 'Главная').click();
    await button(nav, 'Календарь').click();
    await expect(view).toHaveValue('week');
    await more.click();
    await button(menu, 'Календарь на месяц').click();
    await expect(view).toHaveValue('month');
    await goToSection(page, 'Портфели');
    await page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', { name: /Семья/ }).click();
    await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
    const row = page.locator('.accounts .account-row').filter({ hasText: 'Зарплатный' });
    await expect(row.locator('strong')).toContainText('300 000 ₽');
    const bottom = width === 390 ? (await nav.boundingBox()).y : height;
    await expect
      .poll(async () => row.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(bottom);
  });
}
