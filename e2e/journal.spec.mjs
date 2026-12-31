import { request } from '@playwright/test';
import { ADMIN_STATE, BASE_URL } from './config.mjs';
import {
  addOperation,
  apiGet,
  applyPeriod,
  button,
  createPortfolio,
  expect,
  fill,
  openJournalTab,
  openPicker,
  openSettingsSection,
  setDeviceInfo,
  setDevicePin,
  test,
} from './fixtures.mjs';

const auditPath = (url) => new URL(url).pathname;

async function waitForAudit(page, path, action) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        auditPath(response.url()) === path &&
        new URL(response.url()).searchParams.get('limit') === '50',
    ),
    action(),
  ]);
  return new URL(response.url());
}

async function openFilterPanel(journal) {
  const panel = journal.page().locator('.journal-filter-panel');
  const button = journal.locator('.journal-filters-button');
  await button.click();
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('id', 'journal-filters-panel');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(button).toHaveAttribute('aria-controls', 'journal-filters-panel');
  await expect(panel.locator('.journal-filter-close')).toBeFocused();
  return panel;
}

async function expandSection(panel, title) {
  const section = panel.locator('.journal-filter-section').filter({ hasText: title });
  const head = section.locator('.journal-filter-section-head');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  return section;
}

async function seedOperation(user, portfolio, name = 'Операция для журнала') {
  await addOperation(user.api, portfolio.id, {
    name,
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-12',
    categoryId: portfolio.category('Продукты')?.id,
    done: false,
  });
}

test('forgotten devices keep anonymous snapshot and filter in personal and admin journals', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const initialAudit = await apiGet(user.api, '/api/audit?limit=1');
  const currentDeviceId = initialAudit.events[0].deviceId;
  expect(currentDeviceId).toBeTruthy();

  const otherContext = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  const other = await otherContext.newPage();
  try {
    await other.goto('/');
    await fill(other, 'email', user.email);
    await fill(other, 'password', user.password);
    await button(other, 'Войти').click();
    await expect(other.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await openSettingsSection(other, 'Устройства и действия');
    await setDeviceInfo(other, user, { name: 'Забытый телефон' });
    await setDevicePin(other, user, '012345');
  } finally {
    await otherContext.close();
  }

  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  const forgetTab = page.getByRole('tab', { name: 'Устройства', exact: true });
  const journalTab = page.getByRole('tab', { name: 'Журнал действий', exact: true });
  const journal = page.locator('.admin-journal');
  const forgottenCard = page.locator('.device').filter({ hasText: 'Забытый телефон' });
  await expect(forgottenCard).toBeVisible();
  await journalTab.click();
  await expect(journal).toBeVisible();
  await expect(journal.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();

  let panel = await openFilterPanel(journal);
  let deviceSection = await expandSection(panel, 'Устройство');
  await expect(deviceSection.locator('input[value="forgotten"]')).toHaveCount(0);
  await panel.locator('.journal-filter-close').click();
  await expect(panel).toHaveCount(0);
  await expect(journal.locator('.journal-filters-button')).toBeFocused();

  await forgetTab.click();
  await forgottenCard.getByRole('button', { name: /^Забыть устройство:/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Забыть устройство?' })).toBeVisible();
  await waitForAudit(page, '/api/audit', () =>
    dialog.getByRole('button', { name: 'Забыть устройство', exact: true }).click(),
  );
  await expect(forgottenCard).toHaveCount(0);
  await journalTab.click();
  await expect(journal.locator('.admin-event').filter({ hasText: 'Забывание устройства' }).first()).toBeVisible();

  panel = await openFilterPanel(journal);
  deviceSection = await expandSection(panel, 'Устройство');
  await expect(deviceSection.locator('input[value="forgotten"]')).toBeAttached();
  await deviceSection.locator('input[value="forgotten"]').check();
  const forgottenUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(forgottenUrl.searchParams.get('device')).toBe('forgotten');
  expect(forgottenUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.admin-event').first()).toContainText('Забытое устройство · iPhone · Safari');
  await expect(journal).not.toContainText('Забытый телефон');

  panel = await openFilterPanel(journal);
  deviceSection = await expandSection(panel, 'Устройство');
  await deviceSection.locator('.journal-check-all input').check();
  await deviceSection.locator('input[value="' + currentDeviceId + '"]').check();
  await expect(deviceSection.locator('input[value="forgotten"]')).not.toBeChecked();
  const currentDeviceUrl = await waitForAudit(page, '/api/audit', () =>
    panel.locator('.journal-filter-apply').click(),
  );
  expect(currentDeviceUrl.searchParams.get('device')).toBe(currentDeviceId);
  await expect(journal.locator('.admin-event').first()).not.toContainText('Забытое устройство');

  panel = await openFilterPanel(journal);
  deviceSection = await expandSection(panel, 'Устройство');
  await deviceSection.locator('.journal-check-all input').check();
  const allUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(allUrl.searchParams.has('device')).toBe(false);
  await expect(journal.locator('.admin-event').filter({ hasText: 'Забывание устройства' }).first()).toBeVisible();

  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const adminPage = await adminContext.newPage();
  try {
    await adminPage.goto('/');
    await adminPage.getByRole('button', { name: 'Администратор', exact: true }).click();
    await expect(adminPage.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
    await adminPage.locator('input[name="query"]').fill(user.email);
    await button(adminPage, 'Найти').click();
    const card = adminPage.locator('.admin-cards .admin-user-card').filter({ hasText: user.email });
    await card.getByRole('button', { name: 'Открыть', exact: true }).click();
    await expect(adminPage.getByRole('heading', { name: user.email, exact: true })).toBeVisible();

    const adminJournal = adminPage.locator('.admin-journal');
    const adminPath = '/api/admin/users/' + user.id + '/audit';
    await expect(adminJournal.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
    await expect(adminJournal.locator('.journal-toolbar .period-input')).not.toHaveValue('');
    await expect(adminJournal.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0);
    await expect(adminJournal.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled();

    const adminPanel = await openFilterPanel(adminJournal);
    const adminDevices = await expandSection(adminPanel, 'Устройство');
    await expect(adminDevices.locator('input[value="forgotten"]')).toBeAttached();
    await adminDevices.locator('input[value="forgotten"]').check();
    const adminForgottenUrl = await waitForAudit(adminPage, adminPath, () =>
      adminPanel.locator('.journal-filter-apply').click(),
    );
    expect(adminForgottenUrl.searchParams.get('device')).toBe('forgotten');
    await expect(adminJournal.locator('.admin-event').first()).toContainText(
      'Забытое устройство · iPhone · Safari',
    );
    await expect(adminJournal).not.toContainText('Забытый телефон');

    const adminPanelAgain = await openFilterPanel(adminJournal);
    const adminDevicesAgain = await expandSection(adminPanelAgain, 'Устройство');
    await adminDevicesAgain.locator('.journal-check-all input').check();
    await adminDevicesAgain.locator('input[value="' + currentDeviceId + '"]').check();
    const adminDeviceUrl = await waitForAudit(adminPage, adminPath, () =>
      adminPanelAgain.locator('.journal-filter-apply').click(),
    );
    expect(adminDeviceUrl.searchParams.get('device')).toBe(currentDeviceId);
    await expect(adminJournal.locator('.admin-event').first()).not.toContainText('Забытое устройство');
  } finally {
    await adminContext.close();
  }
});

test('personal journal supports period field, multi-select filters, search, refresh and error recovery', async ({
  page,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const secondPortfolio = await createPortfolio(user.api, { name: 'Второй портфель' });
  const audit = await apiGet(user.api, '/api/audit?limit=1');
  const eventDate = audit.events[0].createdAt.slice(0, 10);
  const deviceId = audit.events[0].deviceId;
  expect(deviceId).toBeTruthy();
  const anonymous = await request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { origin: BASE_URL },
  });
  try {
    await anonymous.post('/api/auth/login', {
      data: { email: user.email, password: 'wrong-password-e2e' },
    });
  } finally {
    await anonymous.dispose();
  }
  await page.clock.setFixedTime(new Date());

  await page.goto('/');
  await openJournalTab(page);
  const journal = page.locator('.admin-journal');
  const trigger = journal.locator('.journal-toolbar .period-trigger');
  const periodInput = journal.locator('.journal-toolbar .period-input');
  const searchInput = journal.locator('.journal-search input');

  await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();
  await expect(periodInput).toHaveValue('За всё время');
  await expect(periodInput).toHaveAttribute('aria-label', /^Период:/);
  await expect(journal.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0);
  await expect(journal.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled();
  await expect(journal.getByRole('button', { name: 'Обновить', exact: true })).toHaveAttribute(
    'aria-label',
    'Обновить',
  );
  await expect(journal.locator('.journal-reset-all')).toHaveCount(0);

  // Пресет из режима «Месяцы» применяется кнопкой пикера и синхронизирует текстовое поле периода.
  let picker = await openPicker(page, trigger);
  await expect(picker.getByRole('button', { name: 'За всё время', exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Этот месяц', exact: true }).click();
  await expect(picker.getByRole('tab', { name: 'Месяцы', exact: true })).toHaveAttribute('aria-selected', 'true');
  const monthUrl = await waitForAudit(page, '/api/audit', () =>
    picker.getByRole('button', { name: 'Применить', exact: true }).click(),
  );
  expect(monthUrl.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-01$/);
  expect(monthUrl.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(monthUrl.searchParams.get('page')).toBe('1');
  await expect(periodInput).toHaveValue(/\d{4}$/);
  await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();

  // «За всё время» возвращает диапазон без ограничений дат.
  picker = await openPicker(page, trigger);
  await picker.getByRole('button', { name: 'За всё время', exact: true }).click();
  await expect(picker.getByRole('tab', { name: 'Даты', exact: true })).toHaveAttribute('aria-selected', 'true');
  const allTimeUrl = await waitForAudit(page, '/api/audit', () =>
    picker.getByRole('button', { name: 'Применить', exact: true }).click(),
  );
  expect(allTimeUrl.searchParams.has('from')).toBe(false);
  expect(allTimeUrl.searchParams.has('to')).toBe(false);
  await expect(periodInput).toHaveValue('За всё время');

  // Enter в открытом пикере применяет выбранный период.
  picker = await openPicker(page, trigger);
  await picker.locator('.picker-presets').getByRole('button', { name: 'Следующий месяц', exact: true }).click();
  await expect(picker.locator('.picker-apply')).toBeEnabled();
  const enterUrl = await waitForAudit(page, '/api/audit', () => page.keyboard.press('Enter'));
  expect(enterUrl.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(enterUrl.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(picker).toHaveCount(0);

  // Явный диапазон дат из календаря.
  const nextDay = new Date(eventDate + 'T12:00:00Z');
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const nextDate = nextDay.toISOString().slice(0, 10);
  const pickerDatesUrl = await waitForAudit(page, '/api/audit', () =>
    applyPeriod(page, trigger, eventDate, nextDate, 'dates'),
  );
  expect(pickerDatesUrl.searchParams.get('from')).toBe(eventDate);
  expect(pickerDatesUrl.searchParams.get('to')).toBe(nextDate);
  await expect(periodInput).toHaveValue(
    eventDate.split('-').reverse().join('.') + ' — ' + nextDate.split('-').reverse().join('.'),
  );

  // Вставка диапазона из буфера в текстовое поле и применение по Enter.
  await periodInput.fill('2026-12-10 — 2026-12-11');
  const pastedUrl = await waitForAudit(page, '/api/audit', () => periodInput.press('Enter'));
  expect(pastedUrl.searchParams.get('from')).toBe('2026-12-10');
  expect(pastedUrl.searchParams.get('to')).toBe('2026-12-11');
  await expect(periodInput).toHaveValue('10.12.2026 — 11.12.2026');
  await expect(trigger).toHaveAttribute('aria-label', /10\.12\.2026/);

  // Крестик в поле периода сбрасывает явный диапазон.
  const clearPeriodUrl = await waitForAudit(page, '/api/audit', () => journal.locator('.period-clear').click());
  expect(clearPeriodUrl.searchParams.has('from')).toBe(false);
  expect(clearPeriodUrl.searchParams.has('to')).toBe(false);
  await expect(periodInput).toHaveValue('За всё время');
  await expect(journal.locator('.period-clear')).toHaveCount(0);

  let panel = await openFilterPanel(journal);
  await expect(panel.locator('.journal-filter-close')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(panel.locator('.journal-filter-apply')).toBeFocused();
  const categorySection = panel.locator('.journal-filter-section').filter({ hasText: 'Категория' });
  await expect(categorySection.locator('.journal-filter-section-head')).toHaveAttribute('aria-expanded', 'true');
  await categorySection.locator('input[value="operations"]').check();
  const operationsTotal = (await apiGet(user.api, '/api/audit?category=operations&limit=1')).total;
  await expect(panel.locator('.journal-filter-apply')).toHaveText('Показать ' + operationsTotal);
  await categorySection.locator('input[value="security"]').check();
  await expect(panel.locator('.journal-match-toggle')).toHaveCount(0);
  const anyTotal = (await apiGet(user.api, '/api/audit?category=operations,security&limit=1')).total;
  await expect(panel.locator('.journal-filter-apply')).toHaveText('Показать ' + anyTotal);

  // Сворачиваемый раздел портфеля и мультивыбор; «И/ИЛИ» доступно только для портфелей.
  const portfolioSection = panel.locator('.journal-filter-section').filter({ hasText: 'Портфель' });
  await expect(portfolioSection.locator('.journal-filter-section-head')).toHaveAttribute('aria-expanded', 'false');
  await portfolioSection.locator('.journal-filter-section-head').click();
  await expect(portfolioSection.locator('.journal-filter-section-head')).toHaveAttribute('aria-expanded', 'true');
  await portfolioSection.locator('input[value="' + portfolio.id + '"]').check();
  await portfolioSection.locator('input[value="' + secondPortfolio.id + '"]').check();
  await expect(portfolioSection.locator('.journal-match-toggle')).toBeVisible();
  await portfolioSection.getByRole('button', { name: 'Все выбранные', exact: true }).click();
  await expect(panel.locator('.journal-filter-apply')).toHaveText('Показать 0');
  await portfolioSection.getByRole('button', { name: 'Любой из', exact: true }).click();
  const anyPortfolioTotal = (
    await apiGet(
      user.api,
      '/api/audit?category=operations,security&portfolio=' + portfolio.id + ',' + secondPortfolio.id + '&limit=1',
    )
  ).total;
  await expect(panel.locator('.journal-filter-apply')).toHaveText('Показать ' + anyPortfolioTotal);
  await portfolioSection.locator('input[value="' + secondPortfolio.id + '"]').uncheck();
  await expect(panel.locator('.journal-match-toggle')).toHaveCount(0);
  const filteredUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(filteredUrl.searchParams.get('category')).toBe('operations,security');
  expect(filteredUrl.searchParams.get('portfolio')).toBe(portfolio.id);
  expect(filteredUrl.searchParams.has('categoryMatch')).toBe(false);
  expect(filteredUrl.searchParams.has('portfolioMatch')).toBe(false);
  expect(filteredUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.journal-filters-button')).toBeFocused();
  await expect(journal.locator('.journal-chip')).toHaveCount(3);
  await expect(journal.locator('.journal-filter-count')).toHaveText('3');

  // Фильтр устройства и подпись устройства у события.
  panel = await openFilterPanel(journal);
  const deviceSection = await expandSection(panel, 'Устройство');
  await expect(deviceSection.locator('input[value="none"]')).toBeAttached();
  await deviceSection.locator('input[value="' + deviceId + '"]').check();
  const deviceUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(deviceUrl.searchParams.get('device')).toBe(deviceId);
  expect(deviceUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.admin-event').first()).toContainText('Создание операции');
  await expect(journal.locator('.admin-event').first()).not.toContainText('Без устройства');
  await expect(journal.locator('.journal-chip')).toHaveCount(4);

  // Детали открываются поверх выбранных фильтров и не сбрасывают их.
  const filteredDetailsButton = journal.locator('[data-testid="journal-details-button"]').first();
  await filteredDetailsButton.click();
  const filteredDrawer = page.locator('[data-testid="journal-details"]');
  await expect(filteredDrawer).toBeVisible();
  await expect(journal.locator('.journal-chip')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(filteredDrawer).toBeHidden();
  await expect(filteredDetailsButton).toBeFocused();
  await expect(journal.locator('.journal-chip')).toHaveCount(4);

  // Поиск по журналу с задержкой и сохранением остальных фильтров.
  await searchInput.fill('operation.create');
  const searchUrl = await waitForAudit(page, '/api/audit', () => searchInput.press('Enter'));
  expect(searchUrl.searchParams.get('q')).toBe('operation.create');
  expect(searchUrl.searchParams.get('device')).toBe(deviceId);
  expect(searchUrl.searchParams.get('category')).toBe('operations,security');
  expect(searchUrl.searchParams.get('page')).toBe('1');

  // Обновление показывает загрузку, сохраняет фильтры и не сдвигает поля.
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const delayedRoute = async (route) => {
    await refreshGate;
    await route.continue();
  };
  await page.route('**/api/audit?*', delayedRoute);
  const beforeBox = await searchInput.boundingBox();
  const refreshResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      auditPath(response.url()) === '/api/audit' &&
      new URL(response.url()).searchParams.get('limit') === '50',
  );
  await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
  const refreshing = journal.getByRole('button', { name: 'Обновление…', exact: true });
  await expect(refreshing).toBeDisabled();
  await expect(refreshing).toHaveAttribute('aria-busy', 'true');
  const duringBox = await searchInput.boundingBox();
  expect(Math.abs(duringBox.x - beforeBox.x)).toBeLessThan(0.5);
  expect(Math.abs(duringBox.y - beforeBox.y)).toBeLessThan(0.5);
  await expect(journal.locator('.journal-chip')).toHaveCount(4);
  await expect(searchInput).toHaveValue('operation.create');
  releaseRefresh();
  const refreshed = await refreshResponse;
  expect(new URL(refreshed.url()).searchParams.get('q')).toBe('operation.create');
  expect(new URL(refreshed.url()).searchParams.get('device')).toBe(deviceId);
  await expect(journal.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled();
  await page.unroute('**/api/audit?*', delayedRoute);

  // Ошибка загрузки не теряет введённые фильтры.
  const abortRoute = (route) => route.abort();
  await page.route('**/api/audit?*', abortRoute);
  await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect(journal.getByRole('alert')).toContainText('Не удалось связаться с сервером');
  await expect(journal.locator('.journal-chip')).toHaveCount(4);
  await expect(searchInput).toHaveValue('operation.create');
  await expect(periodInput).toHaveValue('За всё время');
  await page.unroute('**/api/audit?*', abortRoute);
  await waitForAudit(page, '/api/audit', () =>
    journal.getByRole('button', { name: 'Обновить', exact: true }).click(),
  );
  await expect(journal.getByRole('alert')).toHaveCount(0);
  await expect(journal.locator('.journal-chip')).toHaveCount(4);

  // Сброс внутри блока очищает черновик, а внешняя кнопка сбрасывает все фильтры.
  const searchOnlyTotal = (await apiGet(user.api, '/api/audit?q=operation.create&limit=1')).total;
  panel = await openFilterPanel(journal);
  await panel.locator('.journal-filter-reset').click();
  await expect(panel.locator('.journal-filter-apply')).toHaveText('Показать ' + searchOnlyTotal);
  await panel.locator('.journal-filter-close').click();
  await expect(panel).toHaveCount(0);
  await expect(journal.locator('.journal-filters-button')).toBeFocused();
  await expect(journal.locator('.journal-chip')).toHaveCount(4);

  const resetUrl = await waitForAudit(page, '/api/audit', () =>
    journal.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click(),
  );
  expect(resetUrl.searchParams.has('category')).toBe(false);
  expect(resetUrl.searchParams.has('portfolio')).toBe(false);
  expect(resetUrl.searchParams.has('device')).toBe(false);
  expect(resetUrl.searchParams.has('from')).toBe(false);
  expect(resetUrl.searchParams.has('to')).toBe(false);
  expect(resetUrl.searchParams.has('q')).toBe(false);
  expect(resetUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.journal-chip')).toHaveCount(0);
  await expect(searchInput).toHaveValue('');
  await expect(journal.locator('.journal-filter-count')).toHaveCount(0);

  // Всплывающий выбор периода не уходит за границы невысокого окна.
  await page.setViewportSize({ width: 1280, height: 560 });
  await trigger.evaluate((node) => node.scrollIntoView({ block: 'end' }));
  await trigger.click();
  const viewportPopover = page.locator('.picker-popover');
  await expect(viewportPopover).toBeVisible();
  const box = await viewportPopover.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(560 + 1);
  await expect(viewportPopover.getByRole('button', { name: 'Применить', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewportPopover).toHaveCount(0);

  // Клавиатура и телефон: фокус, Escape, мобильный блок фильтров и отсутствие переполнения.
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.focus();
  await page.keyboard.press('Enter');
  picker = page.locator('.picker-popover');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Применить', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  panel = await openFilterPanel(journal);
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(panel.locator('.journal-filter-apply')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(journal.locator('.journal-filters-button')).toBeFocused();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});

test('administrator journal for a selected user shares the same toolbar and filter panel', async ({
  browser,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const userAudit = await apiGet(user.api, '/api/audit?limit=1');
  const deviceId = userAudit.events[0].deviceId;
  expect(deviceId).toBeTruthy();
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await adminContext.newPage();
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Администратор', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
    await page.locator('input[name="query"]').fill(user.email);
    await button(page, 'Найти').click();
    const card = page.locator('.admin-cards .admin-user-card').filter({ hasText: user.email });
    await card.getByRole('button', { name: 'Открыть', exact: true }).click();
    await expect(page.getByRole('heading', { name: user.email, exact: true })).toBeVisible();

    const journal = page.locator('.admin-journal');
    const trigger = journal.locator('.journal-toolbar .period-trigger');
    const periodInput = journal.locator('.journal-toolbar .period-input');
    const path = '/api/admin/users/' + user.id + '/audit';

    await expect(journal.getByText('Журнал действий', { exact: true })).toBeVisible();
    await expect(periodInput).toHaveValue('За всё время');
    await expect(journal.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0);
    await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();

    let panel = await openFilterPanel(journal);
    const categorySection = panel.locator('.journal-filter-section').filter({ hasText: 'Категория' });
    await categorySection.locator('input[value="operations"]').check();
    const categoryUrl = await waitForAudit(page, path, () => panel.locator('.journal-filter-apply').click());
    expect(categoryUrl.searchParams.get('category')).toBe('operations');
    expect(categoryUrl.searchParams.get('page')).toBe('1');
    expect(categoryUrl.searchParams.has('from')).toBe(false);
    await expect(journal.locator('.admin-event').first()).toContainText('Создание операции');

    panel = await openFilterPanel(journal);
    const portfolioSection = await expandSection(panel, 'Портфель');
    await portfolioSection.locator('input[value="' + portfolio.id + '"]').check();
    const portfolioUrl = await waitForAudit(page, path, () => panel.locator('.journal-filter-apply').click());
    expect(portfolioUrl.searchParams.get('category')).toBe('operations');
    expect(portfolioUrl.searchParams.get('portfolio')).toBe(portfolio.id);

    panel = await openFilterPanel(journal);
    const deviceSection = await expandSection(panel, 'Устройство');
    await deviceSection.locator('input[value="' + deviceId + '"]').check();
    const deviceUrl = await waitForAudit(page, path, () => panel.locator('.journal-filter-apply').click());
    expect(deviceUrl.searchParams.get('device')).toBe(deviceId);
    expect(deviceUrl.searchParams.get('category')).toBe('operations');
    expect(deviceUrl.searchParams.get('portfolio')).toBe(portfolio.id);
    expect(deviceUrl.searchParams.get('page')).toBe('1');
    await expect(journal.locator('.admin-event').first()).not.toContainText('Без устройства');
    await expect(journal.locator('.journal-chip')).toHaveCount(3);

    let picker = await openPicker(page, trigger);
    await picker.locator('.picker-presets').getByRole('button', { name: 'Следующий месяц', exact: true }).click();
    const datesUrl = await waitForAudit(page, path, () =>
      picker.getByRole('button', { name: 'Применить', exact: true }).click(),
    );
    expect(datesUrl.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(datesUrl.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(datesUrl.searchParams.get('category')).toBe('operations');
    expect(datesUrl.searchParams.get('portfolio')).toBe(portfolio.id);
    expect(datesUrl.searchParams.get('device')).toBe(deviceId);
    await expect(periodInput).not.toHaveValue('');

    picker = await openPicker(page, trigger);
    await picker.getByRole('button', { name: 'За всё время', exact: true }).click();
    const allTimeUrl = await waitForAudit(page, path, () =>
      picker.getByRole('button', { name: 'Применить', exact: true }).click(),
    );
    expect(allTimeUrl.searchParams.has('from')).toBe(false);
    expect(allTimeUrl.searchParams.has('to')).toBe(false);
    await expect(periodInput).toHaveValue('За всё время');

    // Ошибка обновления сохраняет выбранные фильтры и позволяет повторить запрос.
    const abortRoute = (route) => route.abort();
    await page.route('**/api/admin/users/*/audit?*', abortRoute);
    await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
    await expect(journal.getByRole('alert')).toContainText('Не удалось связаться с сервером');
    await expect(journal.locator('.journal-chip')).toHaveCount(3);
    await page.unroute('**/api/admin/users/*/audit?*', abortRoute);
    await waitForAudit(page, path, () => journal.getByRole('button', { name: 'Обновить', exact: true }).click());
    await expect(journal.getByRole('alert')).toHaveCount(0);

    const resetUrl = await waitForAudit(page, path, () =>
      journal.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click(),
    );
    expect(resetUrl.searchParams.has('category')).toBe(false);
    expect(resetUrl.searchParams.has('portfolio')).toBe(false);
    expect(resetUrl.searchParams.has('device')).toBe(false);
    expect(resetUrl.searchParams.has('from')).toBe(false);
    expect(resetUrl.searchParams.has('to')).toBe(false);
    expect(resetUrl.searchParams.get('page')).toBe('1');
    await expect(journal.locator('.journal-chip')).toHaveCount(0);
    await expect(journal.locator('.journal-filter-count')).toHaveCount(0);
  } finally {
    await adminContext.close();
  }
});

test('journal filters, page and selected event are restored from the URL and reset on filter change', async ({
  page,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await openJournalTab(page);
  const journal = page.locator('.admin-journal');
  await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();

  let panel = await openFilterPanel(journal);
  const categorySection = panel.locator('.journal-filter-section').filter({ hasText: 'Категория' });
  await categorySection.locator('input[value="operations"]').check();
  await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  await expect(page).toHaveURL(/tab=journal/);
  await expect(page).toHaveURL(/category=operations/);
  await expect(journal.locator('.journal-chip')).toHaveCount(1);

  await page.reload();
  await expect(journal).toBeVisible();
  await expect(journal.locator('.journal-chip')).toContainText('Категория');
  await expect(journal.locator('.journal-chip')).toContainText('Операции');

  const detailsButton = journal.locator('[data-testid="journal-details-button"]').first();
  await detailsButton.click();
  await expect(page.locator('[data-testid="journal-details"]')).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('event')).toBeTruthy();
  const eventId = new URL(page.url()).searchParams.get('event');
  await page.reload();
  await expect(page.locator('[data-testid="journal-details"]')).toBeVisible();

  // Смена условий закрывает детали и убирает event из адреса.
  const search = journal.locator('.journal-search input');
  await search.fill('Создание');
  await waitForAudit(page, '/api/audit', () => search.press('Enter'));
  await expect(page.locator('[data-testid="journal-details"]')).toBeHidden();
  await expect.poll(() => new URL(page.url()).searchParams.has('event')).toBe(false);
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Создание');
  expect(eventId).toBeTruthy();

  // Неизвестный event показывает уведомление, не сбрасывая фильтры.
  await page.goto('/settings/devices?tab=journal&event=00000000-0000-4000-8000-000000000000');
  await expect(page.locator('.journal-event-unavailable')).toContainText('Событие недоступно в текущей выборке.');
});

test('journal filters by actor and target type', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  await page.goto('/');
  await openJournalTab(page);
  const journal = page.locator('.admin-journal');

  let panel = await openFilterPanel(journal);
  const actorSection = await expandSection(panel, 'Актор');
  await expect(actorSection.locator('input[value="self"]')).toBeAttached();
  await actorSection.locator('input[value="self"]').check();
  const actorUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(actorUrl.searchParams.get('actor')).toBe('self');
  await expect(journal.locator('.journal-chip')).toContainText('Актор');

  panel = await openFilterPanel(journal);
  const targetSection = await expandSection(panel, 'Тип объекта');
  await targetSection.locator('input[value="operation"]').check();
  const targetUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(targetUrl.searchParams.get('actor')).toBe('self');
  expect(targetUrl.searchParams.get('targetType')).toBe('operation');
  await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();
});

test('journal export downloads CSV and JSON with the current fields', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  await page.goto('/');
  await openJournalTab(page);
  const journal = page.locator('.admin-journal');
  await expect(journal.locator('.admin-event').first()).toBeVisible();
  await journal.locator('.journal-export-toggle').click();
  await expect(journal.locator('.journal-export-panel')).toContainText('Журнал хранится бессрочно');

  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    journal.getByRole('button', { name: 'Скачать CSV', exact: true }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe('mintyflow-audit.csv');
  const fs = await import('node:fs');
  const csvText = fs.readFileSync(await csv.path(), 'utf8');
  expect(csvText.charCodeAt(0)).toBe(0xfeff);
  expect(csvText).toContain('id;occurredAt;occurredAtLocal;timezone;');
  expect(csvText).toContain('operation.create');

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    journal.getByRole('button', { name: 'Скачать JSON', exact: true }).click(),
  ]);
  expect(jsonDownload.suggestedFilename()).toBe('mintyflow-audit.json');
  const rows = JSON.parse(fs.readFileSync(await jsonDownload.path(), 'utf8'));
  expect(Array.isArray(rows)).toBe(true);
  expect(rows.some((row) => row.actionCode === 'operation.create' && row.categoryCode === 'operations')).toBe(true);
});

test('journal checks for new events without shifting the current rows', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  await page.clock.install();
  await page.goto('/');
  await openJournalTab(page);
  const journal = page.locator('.admin-journal');
  await expect(journal.locator('.admin-event').first()).toBeVisible();
  const totalText = await journal.locator('.journal-results-context').innerText();
  const total = Number(/Событий:\s*(\d+)/.exec(totalText)?.[1]);
  expect(total).toBeGreaterThan(0);

  await seedOperation(user, portfolio);
  await page.clock.fastForward(60_000);
  const newEvents = journal.locator('.journal-new-events');
  await expect(newEvents).toContainText('Есть новые события');
  expect(await journal.locator('.journal-results-context').innerText()).toContain('Событий: ' + total);

  await waitForAudit(page, '/api/audit', () => newEvents.click());
  await expect(journal.locator('.journal-results-context')).toContainText('Событий: ' + (total + 1));
  await expect(newEvents).toHaveCount(0);
});

test('journal pagination keeps the page on refresh and clamps to the last available page', async ({
  page,
  user,
  portfolio,
}) => {
  for (let index = 0; index < 55; index += 1) {
    await seedOperation(user, portfolio, 'Массовая операция ' + index);
  }
  await page.goto('/');
  await openJournalTab(page);
  const journal = page.locator('.admin-journal');
  const pager = journal.locator('.admin-pager');
  await expect(pager).toContainText(/Страница 1 из [2-9]\d*/);

  const nextResponse = waitForAudit(page, '/api/audit', () =>
    pager.getByRole('button', { name: 'Вперёд', exact: true }).click(),
  );
  const nextUrl = await nextResponse;
  expect(nextUrl.searchParams.get('page')).toBe('2');
  await expect(pager).toContainText('Страница 2 из');
  await expect(journal.locator('.admin-event')).not.toHaveCount(0);

  const refreshUrl = await waitForAudit(page, '/api/audit', () =>
    journal.getByRole('button', { name: 'Обновить', exact: true }).click(),
  );
  expect(refreshUrl.searchParams.get('page')).toBe('2');
  await expect(pager).toContainText('Страница 2 из');

  // Последняя запись страницы доступна, открывает детали и возвращает фокус.
  const lastRow = journal.locator('.admin-event').last();
  await lastRow.scrollIntoViewIfNeeded();
  await expect(lastRow).toBeVisible();
  const lastDetails = lastRow.locator('[data-testid="journal-details-button"]');
  await lastDetails.click();
  const detailPanel = page.locator('[data-testid="journal-details"]');
  await expect(detailPanel).toBeVisible();
  await expect(detailPanel.getByRole('heading').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detailPanel).toBeHidden();
  await expect(lastDetails).toBeFocused();
  await expect(pager).toContainText('Страница 2 из');

  let intercepted = false;
  const requestedPages = [];
  const clampRoute = async (route) => {
    const url = new URL(route.request().url());
    requestedPages.push(url.searchParams.get('page'));
    if (!intercepted && url.searchParams.get('page') === '2') {
      intercepted = true;
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        status: response.status(),
        contentType: 'application/json',
        body: JSON.stringify({ ...body, page: 2, total: 50, totalPages: 1, events: [] }),
      });
      return;
    }
    await route.continue();
  };
  await page.route('**/api/audit?*', clampRoute);
  const clampedPageResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      auditPath(response.url()) === '/api/audit' &&
      new URL(response.url()).searchParams.get('page') === '1' &&
      new URL(response.url()).searchParams.get('limit') === '50',
  );
  await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
  await clampedPageResponse;
  await expect(pager).toContainText('Страница 1 из');
  expect(requestedPages).toEqual(['2', '1']);
  await page.unroute('**/api/audit?*', clampRoute);
});
