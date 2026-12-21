import { request } from '@playwright/test';
import { ADMIN_STATE, BASE_URL } from './config.mjs';
import {
  addOperation,
  apiGet,
  applyPeriod,
  button,
  expect,
  fill,
  openPicker,
  openSettingsSection,
  test,
} from './fixtures.mjs';

const auditPath = (url) => new URL(url).pathname;

async function waitForAudit(page, path, action) {
  const [response] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === 'GET' && auditPath(response.url()) === path),
    action(),
  ]);
  return new URL(response.url());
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
    await expect(other.getByRole('heading', { name: 'Финансовый обзор', exact: true })).toBeVisible();
    await openSettingsSection(other, 'Устройства и действия');
    await button(other, 'Установить PIN').click();
    await fill(other, 'name', 'Забытый телефон');
    await fill(other, 'pin', '012345');
    await fill(other, 'repeat', '012345');
    await fill(other, 'password', user.password);
    await button(other, 'Запомнить устройство').click();
    await expect(other.getByRole('heading', { name: 'Аккаунт', exact: true })).toBeVisible();
  } finally {
    await otherContext.close();
  }

  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  const journal = page.locator('.admin-journal');
  const deviceFilter = journal.locator('select[name="device"]');
  const forgottenCard = page.locator('.device').filter({ hasText: 'Забытый телефон' });
  await expect(forgottenCard).toBeVisible();
  await expect(journal.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
  await expect(deviceFilter.locator('option[value=""]')).toHaveText('Все устройства');
  await expect(deviceFilter.locator('option[value="none"]')).toHaveText('Без устройства');
  await expect(deviceFilter.locator('optgroup[label="Забытые устройства"]')).toHaveCount(0);

  await forgottenCard.getByRole('button', { name: 'Забыть устройство', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Забыть устройство?' })).toBeVisible();
  await waitForAudit(page, '/api/audit', () =>
    dialog.getByRole('button', { name: 'Забыть устройство', exact: true }).click(),
  );
  await expect(forgottenCard).toHaveCount(0);
  await expect(journal.locator('.admin-event').filter({ hasText: 'Забывание устройства' }).first()).toBeVisible();

  const forgottenGroup = deviceFilter.locator('optgroup[label="Забытые устройства"]');
  await expect(forgottenGroup).toBeAttached();
  await expect(forgottenGroup.locator('option[value="forgotten"]')).toHaveText('Все забытые устройства');
  await expect(
    forgottenGroup.locator('option', { hasText: 'Забытое устройство · iPhone · Safari' }),
  ).toBeAttached();
  await expect(deviceFilter.locator('option', { hasText: 'Забытый телефон' })).toHaveCount(0);

  const forgottenUrl = await waitForAudit(page, '/api/audit', () => deviceFilter.selectOption('forgotten'));
  expect(forgottenUrl.searchParams.get('device')).toBe('forgotten');
  expect(forgottenUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.admin-event').first()).toContainText(
    'Устройство: Забытое устройство · iPhone · Safari',
  );
  await expect(journal).not.toContainText('Забытый телефон');

  const currentDeviceUrl = await waitForAudit(page, '/api/audit', () => deviceFilter.selectOption(currentDeviceId));
  expect(currentDeviceUrl.searchParams.get('device')).toBe(currentDeviceId);
  await expect(journal.locator('.admin-event').first()).toContainText('Устройство:');
  await expect(journal.locator('.admin-event').first()).not.toContainText('Забытое устройство');

  const allUrl = await waitForAudit(page, '/api/audit', () => deviceFilter.selectOption(''));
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
    const adminDeviceFilter = adminJournal.locator('select[name="device"]');
    const adminPath = '/api/admin/users/' + user.id + '/audit';
    await expect(adminJournal.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
    await expect(adminJournal.locator('.admin-filters .period-trigger')).toContainText('За всё время');
    await expect(adminJournal.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0);
    await expect(adminJournal.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled();
    await expect(adminJournal.getByRole('button', { name: 'Сбросить', exact: true })).toBeEnabled();
    await expect(adminDeviceFilter.locator('option[value=""]')).toHaveText('Все устройства');
    await expect(adminDeviceFilter.locator('option[value="none"]')).toHaveText('Без устройства');
    const adminForgottenGroup = adminDeviceFilter.locator('optgroup[label="Забытые устройства"]');
    await expect(adminForgottenGroup).toBeAttached();
    await expect(
      adminForgottenGroup.locator('option', { hasText: 'Забытое устройство · iPhone · Safari' }),
    ).toBeAttached();

    const adminForgottenUrl = await waitForAudit(adminPage, adminPath, () =>
      adminDeviceFilter.selectOption('forgotten'),
    );
    expect(adminForgottenUrl.searchParams.get('device')).toBe('forgotten');
    await expect(adminJournal.locator('.admin-event').first()).toContainText(
      'Устройство: Забытое устройство · iPhone · Safari',
    );
    await expect(adminJournal).not.toContainText('Забытый телефон');

    const adminDeviceUrl = await waitForAudit(adminPage, adminPath, () =>
      adminDeviceFilter.selectOption(currentDeviceId),
    );
    expect(adminDeviceUrl.searchParams.get('device')).toBe(currentDeviceId);
    await expect(adminJournal.locator('.admin-event').first()).toContainText('Устройство:');
  } finally {
    await adminContext.close();
  }
});

test('personal journal supports period picker, instant filters, refresh and error recovery', async ({
  page,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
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
  await openSettingsSection(page, 'Устройства и действия');
  const journal = page.locator('.admin-journal');
  const trigger = journal.locator('.admin-filters .period-trigger');
  const category = journal.locator('select[name="category"]');
  const portfolioFilter = journal.locator('select[name="portfolio"]');
  const deviceFilter = journal.locator('select[name="device"]');

  await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();
  await expect(trigger).toContainText('За всё время');
  await expect(trigger).toHaveAttribute('aria-label', 'Период: За всё время');
  await expect(journal.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0);
  await expect(journal.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled();
  await expect(journal.getByRole('button', { name: 'Обновить', exact: true })).toHaveAttribute(
    'aria-label',
    'Обновить',
  );
  await expect(journal.getByRole('button', { name: 'Сбросить', exact: true })).toHaveAttribute(
    'aria-label',
    'Сбросить',
  );

  // Пресет из режима «Месяцы» применяется по кнопке пикера и сразу перезагружает журнал.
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
  await expect(trigger).not.toContainText('За всё время');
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
  await expect(trigger).toContainText('За всё время');

  // Явный диапазон дат, отличный от границ «За всё время».
  const nextDay = new Date(eventDate + 'T12:00:00Z');
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const nextDate = nextDay.toISOString().slice(0, 10);
  const datesUrlPromise = waitForAudit(page, '/api/audit', () =>
    applyPeriod(page, trigger, eventDate, nextDate, 'dates'),
  );
  const datesUrl = await datesUrlPromise;
  expect(datesUrl.searchParams.get('from')).toBe(eventDate);
  expect(datesUrl.searchParams.get('to')).toBe(nextDate);
  await expect(trigger).toContainText(eventDate.split('-').reverse().join('.'));
  await expect(trigger).toContainText(nextDate.split('-').reverse().join('.'));

  // Фильтр устройства показывает подпись устройства у события и «Без устройства» для входа без cookie.
  await expect(deviceFilter.locator('option[value="none"]')).toBeAttached();
  const deviceUrl = await waitForAudit(page, '/api/audit', () => deviceFilter.selectOption(deviceId));
  expect(deviceUrl.searchParams.get('device')).toBe(deviceId);
  expect(deviceUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.admin-event').first()).toContainText('Устройство:');
  await expect(journal.locator('.admin-event').first()).not.toContainText('Устройство: Без устройства');

  const noneUrl = await waitForAudit(page, '/api/audit', () => deviceFilter.selectOption('none'));
  expect(noneUrl.searchParams.get('device')).toBe('none');
  expect(noneUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.admin-event').filter({ hasText: 'Вход в аккаунт' }).first()).toContainText(
    'Устройство: Без устройства',
  );
  await waitForAudit(page, '/api/audit', () => deviceFilter.selectOption(deviceId));
  await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();

  // Категория и портфель применяются сразу, без отдельной кнопки; пустой журнал показывает состояние.
  const emptyUrl = await waitForAudit(page, '/api/audit', () => category.selectOption('telegram'));
  expect(emptyUrl.searchParams.get('category')).toBe('telegram');
  expect(emptyUrl.searchParams.get('from')).toBe(eventDate);
  expect(emptyUrl.searchParams.get('device')).toBe(deviceId);
  expect(emptyUrl.searchParams.get('page')).toBe('1');
  await expect(journal.getByText('Действий пока нет', { exact: true })).toBeVisible();

  const categoryUrl = await waitForAudit(page, '/api/audit', () => category.selectOption('operations'));
  expect(categoryUrl.searchParams.get('category')).toBe('operations');
  expect(categoryUrl.searchParams.get('from')).toBe(eventDate);
  expect(categoryUrl.searchParams.get('device')).toBe(deviceId);
  expect(categoryUrl.searchParams.get('page')).toBe('1');
  await expect(journal.locator('.admin-event').first()).toContainText('Создание операции');

  const portfolioUrl = await waitForAudit(page, '/api/audit', () => portfolioFilter.selectOption(portfolio.id));
  expect(portfolioUrl.searchParams.get('category')).toBe('operations');
  expect(portfolioUrl.searchParams.get('portfolio')).toBe(portfolio.id);
  expect(portfolioUrl.searchParams.get('device')).toBe(deviceId);
  expect(portfolioUrl.searchParams.get('from')).toBe(eventDate);
  expect(portfolioUrl.searchParams.get('page')).toBe('1');

  // Обновление показывает загрузку, сохраняет фильтры и страницу.
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const delayedRoute = async (route) => {
    await refreshGate;
    await route.continue();
  };
  await page.route('**/api/audit?*', delayedRoute);
  const refreshResponse = page.waitForResponse(
    (response) => response.request().method() === 'GET' && auditPath(response.url()) === '/api/audit',
  );
  await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
  const refreshing = journal.getByRole('button', { name: 'Обновление…', exact: true });
  await expect(refreshing).toBeDisabled();
  await expect(refreshing).toHaveAttribute('aria-busy', 'true');
  await expect(category).toHaveValue('operations');
  await expect(portfolioFilter).toHaveValue(portfolio.id);
  await expect(deviceFilter).toHaveValue(deviceId);
  releaseRefresh();
  const refreshed = await refreshResponse;
  expect(new URL(refreshed.url()).searchParams.get('category')).toBe('operations');
  expect(new URL(refreshed.url()).searchParams.get('portfolio')).toBe(portfolio.id);
  expect(new URL(refreshed.url()).searchParams.get('device')).toBe(deviceId);
  await expect(journal.getByRole('button', { name: 'Обновить', exact: true })).toBeEnabled();
  await page.unroute('**/api/audit?*', delayedRoute);

  // Ошибка загрузки не теряет введённые фильтры.
  const abortRoute = (route) => route.abort();
  await page.route('**/api/audit?*', abortRoute);
  await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect(journal.getByRole('alert')).toContainText('Не удалось связаться с сервером');
  await expect(category).toHaveValue('operations');
  await expect(portfolioFilter).toHaveValue(portfolio.id);
  await expect(deviceFilter).toHaveValue(deviceId);
  await expect(trigger).toContainText(eventDate.split('-').reverse().join('.'));
  await page.unroute('**/api/audit?*', abortRoute);
  await waitForAudit(page, '/api/audit', () =>
    journal.getByRole('button', { name: 'Обновить', exact: true }).click(),
  );
  await expect(journal.getByRole('alert')).toHaveCount(0);
  await expect(category).toHaveValue('operations');
  await expect(portfolioFilter).toHaveValue(portfolio.id);
  await expect(deviceFilter).toHaveValue(deviceId);

  // Сброс возвращает значения по умолчанию и перезагружает журнал.
  const resetUrl = await waitForAudit(page, '/api/audit', () =>
    journal.getByRole('button', { name: 'Сбросить', exact: true }).click(),
  );
  expect(resetUrl.searchParams.has('category')).toBe(false);
  expect(resetUrl.searchParams.has('portfolio')).toBe(false);
  expect(resetUrl.searchParams.has('device')).toBe(false);
  expect(resetUrl.searchParams.has('from')).toBe(false);
  expect(resetUrl.searchParams.has('to')).toBe(false);
  expect(resetUrl.searchParams.get('page')).toBe('1');
  await expect(category).toHaveValue('');
  await expect(portfolioFilter).toHaveValue('');
  await expect(deviceFilter).toHaveValue('');
  await expect(trigger).toContainText('За всё время');

  // Клавиатура и телефон: фокус, Escape и отсутствие переполнения.
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.focus();
  await page.keyboard.press('Enter');
  picker = page.locator('.picker-popover');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Применить', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
});

test('administrator journal for a selected user shares the same immediate controls', async ({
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
    const trigger = journal.locator('.admin-filters .period-trigger');
    const category = journal.locator('select[name="category"]');
    const portfolioFilter = journal.locator('select[name="portfolio"]');
    const deviceFilter = journal.locator('select[name="device"]');
    const path = '/api/admin/users/' + user.id + '/audit';

    await expect(journal.getByText('Журнал действий', { exact: true })).toBeVisible();
    await expect(trigger).toContainText('За всё время');
    await expect(journal.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0);
    await expect(journal.locator('.admin-event').filter({ hasText: 'Создание операции' }).first()).toBeVisible();
    await expect(portfolioFilter.locator('option', { hasText: portfolio.name }).first()).toBeAttached();

    const categoryUrl = await waitForAudit(page, path, () => category.selectOption('operations'));
    expect(categoryUrl.searchParams.get('category')).toBe('operations');
    expect(categoryUrl.searchParams.get('page')).toBe('1');
    expect(categoryUrl.searchParams.has('from')).toBe(false);
    await expect(journal.locator('.admin-event').first()).toContainText('Создание операции');

    const portfolioUrl = await waitForAudit(page, path, () => portfolioFilter.selectOption(portfolio.id));
    expect(portfolioUrl.searchParams.get('category')).toBe('operations');
    expect(portfolioUrl.searchParams.get('portfolio')).toBe(portfolio.id);

    const deviceUrl = await waitForAudit(page, path, () => deviceFilter.selectOption(deviceId));
    expect(deviceUrl.searchParams.get('device')).toBe(deviceId);
    expect(deviceUrl.searchParams.get('category')).toBe('operations');
    expect(deviceUrl.searchParams.get('portfolio')).toBe(portfolio.id);
    expect(deviceUrl.searchParams.get('page')).toBe('1');
    await expect(journal.locator('.admin-event').first()).toContainText('Устройство:');

    let picker = await openPicker(page, trigger);
    await picker.getByRole('button', { name: 'Последние 30 дней', exact: true }).click();
    const datesUrl = await waitForAudit(page, path, () =>
      picker.getByRole('button', { name: 'Применить', exact: true }).click(),
    );
    expect(datesUrl.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(datesUrl.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(datesUrl.searchParams.get('category')).toBe('operations');
    expect(datesUrl.searchParams.get('portfolio')).toBe(portfolio.id);
    expect(datesUrl.searchParams.get('device')).toBe(deviceId);
    await expect(trigger).not.toContainText('За всё время');

    picker = await openPicker(page, trigger);
    await picker.getByRole('button', { name: 'За всё время', exact: true }).click();
    const allTimeUrl = await waitForAudit(page, path, () =>
      picker.getByRole('button', { name: 'Применить', exact: true }).click(),
    );
    expect(allTimeUrl.searchParams.has('from')).toBe(false);
    expect(allTimeUrl.searchParams.has('to')).toBe(false);
    await expect(trigger).toContainText('За всё время');

    // Ошибка обновления сохраняет выбранные фильтры и позволяет повторить запрос.
    const abortRoute = (route) => route.abort();
    await page.route('**/api/admin/users/*/audit?*', abortRoute);
    await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
    await expect(journal.getByRole('alert')).toContainText('Не удалось связаться с сервером');
    await expect(category).toHaveValue('operations');
    await expect(portfolioFilter).toHaveValue(portfolio.id);
    await expect(deviceFilter).toHaveValue(deviceId);
    await page.unroute('**/api/admin/users/*/audit?*', abortRoute);
    await waitForAudit(page, path, () => journal.getByRole('button', { name: 'Обновить', exact: true }).click());
    await expect(journal.getByRole('alert')).toHaveCount(0);

    const resetUrl = await waitForAudit(page, path, () =>
      journal.getByRole('button', { name: 'Сбросить', exact: true }).click(),
    );
    expect(resetUrl.searchParams.has('category')).toBe(false);
    expect(resetUrl.searchParams.has('portfolio')).toBe(false);
    expect(resetUrl.searchParams.has('device')).toBe(false);
    expect(resetUrl.searchParams.has('from')).toBe(false);
    expect(resetUrl.searchParams.has('to')).toBe(false);
    expect(resetUrl.searchParams.get('page')).toBe('1');
    await expect(category).toHaveValue('');
    await expect(portfolioFilter).toHaveValue('');
    await expect(deviceFilter).toHaveValue('');
    await expect(trigger).toContainText('За всё время');
  } finally {
    await adminContext.close();
  }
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
  await openSettingsSection(page, 'Устройства и действия');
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
      new URL(response.url()).searchParams.get('page') === '1',
  );
  await journal.getByRole('button', { name: 'Обновить', exact: true }).click();
  await clampedPageResponse;
  await expect(pager).toContainText('Страница 1 из');
  expect(requestedPages).toEqual(['2', '1']);
  await page.unroute('**/api/audit?*', clampRoute);
});
