import { measure } from '../docs/ux-audit/measure.mjs';
import { request as apiRequest } from '@playwright/test';
import { ADMIN, ADMIN_STATE, BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import { apiGet, apiPost, button, expect, openSettingsSection, test } from './fixtures.mjs';

async function confirmAdmin(page, buttonName = 'Подтвердить') {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('input[name=password]').fill(ADMIN.password);
  await dialog.getByRole('button', { name: buttonName, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('admin manages users, journal, role, reset code and registration in the browser', async ({
  browser,
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  await expect(page.getByRole('button', { name: 'Мои действия', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Журнал действий', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
  await expect(page.locator('.admin-event').filter({ hasText: 'Регистрация аккаунта' }).first()).toBeVisible();

  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const adminPage = await adminContext.newPage();
  const blockedContext = await browser.newContext();
  const blockedPage = await blockedContext.newPage();
  try {
    await adminPage.goto('/');
    const adminButton = adminPage.getByRole('button', { name: 'Администратор', exact: true });
    const profileButton = adminPage.locator('button.profile');
    for (const width of [390, 320]) {
      await adminPage.setViewportSize({ width, height: 844 });
      await expect(adminButton.locator('.admin-label')).toBeHidden();
      const adminBox = await adminButton.boundingBox();
      const profileBox = await profileButton.boundingBox();
      expect(adminBox.width).toBeLessThanOrEqual(44);
      expect(adminBox.height).toBeGreaterThanOrEqual(44);
      expect(profileBox.height).toBeGreaterThanOrEqual(44);
      expect(profileBox.x + profileBox.width).toBeLessThanOrEqual(width);
      expect(await adminPage.locator('html').evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await adminButton.click();
    await expect(adminPage.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();

    await adminPage.locator('input[name=query]').fill(user.email);
    await button(adminPage, 'Найти').click();
    const card = adminPage.locator('.admin-cards .admin-user-card').filter({ hasText: user.email });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Активен');

    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await expect(adminPage.locator('.admin-table-wrap')).toBeVisible();
    await expect(adminPage.locator('.admin-table tbody tr').filter({ hasText: user.email })).toBeVisible();
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await expect(adminPage.locator('.admin-cards')).toBeVisible();

    await card.getByRole('button', { name: 'Открыть', exact: true }).click();
    await expect(adminPage).toHaveURL(/\/admin\?user=/);
    await expect(adminPage.getByRole('heading', { name: user.email, exact: true })).toBeVisible();
    await adminPage.reload();
    await expect(adminPage.getByRole('heading', { name: user.email, exact: true })).toBeVisible();
    await expect(adminPage.locator('.admin-header:visible')).toContainText('Активен');
    await expect(adminPage.locator('.admin-grid')).toContainText('Пароль задан');

    await button(adminPage, 'Заблокировать').click();
    const blockDialog = adminPage.getByRole('dialog');
    await expect(blockDialog.getByRole('heading', { name: 'Заблокировать пользователя?' })).toBeVisible();
    await blockDialog.locator('textarea').fill('Проверка e2e');
    await blockDialog.locator('input[name=password]').fill(ADMIN.password);
    await blockDialog.getByRole('button', { name: 'Заблокировать', exact: true }).click();
    await expect(blockDialog).toBeHidden();
    await expect(adminPage.locator('.admin-header:visible')).toContainText('Заблокирован');
    await expect(adminPage.locator('.admin-block-reason')).toContainText('Проверка e2e');
    await expect(
      adminPage.locator('.admin-event').filter({ hasText: 'Блокировка пользователя' }).first(),
    ).toBeVisible();

    await blockedPage.goto('/');
    await blockedPage.locator('input[name=email]').fill(user.email);
    await blockedPage.locator('input[name=password]').fill(user.password);
    await button(blockedPage, 'Войти').click();
    await expect(blockedPage.getByRole('alert')).toContainText(
      'Аккаунт заблокирован администратором. Причина: Проверка e2e',
    );

    await button(adminPage, 'Разблокировать').click();
    const unblockDialog = adminPage.getByRole('dialog');
    await expect(unblockDialog.getByRole('heading', { name: 'Разблокировать пользователя?' })).toBeVisible();
    await unblockDialog.locator('input[name=password]').fill(ADMIN.password);
    await unblockDialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    await expect(unblockDialog).toBeHidden();
    await expect(adminPage.locator('.admin-header:visible')).toContainText('Активен');
    await expect(adminPage.locator('.admin-block-reason')).toHaveCount(0);

    await button(adminPage, 'Назначить администратором').click();
    await confirmAdmin(adminPage);
    await expect(button(adminPage, 'Снять роль администратора')).toBeVisible();
    await button(adminPage, 'Снять роль администратора').click();
    await confirmAdmin(adminPage);
    await expect(button(adminPage, 'Назначить администратором')).toBeVisible();

    await button(adminPage, 'Выдать код сброса пароля').click();
    const resetDialog = adminPage.getByRole('dialog');
    await expect(resetDialog.getByRole('heading', { name: 'Выдать одноразовый код сброса пароля?' })).toBeVisible();
    await resetDialog.locator('input[name=password]').fill(ADMIN.password);
    await resetDialog.getByRole('button', { name: 'Выдать код сброса пароля', exact: true }).click();
    const codeDialog = adminPage.getByRole('dialog');
    await expect(codeDialog.getByRole('heading', { name: 'Код сброса пароля' })).toBeVisible();
    expect((await codeDialog.locator('.secret').innerText()).trim()).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    await codeDialog.getByRole('button', { name: 'Закрыть', exact: true }).last().click();

    await adminPage.locator('.admin-back').click();
    await adminPage.getByRole('link', { name: 'Общий журнал действий' }).click();
    await expect(adminPage).toHaveURL('/admin/journal');
    await expect(adminPage.locator('.admin-event').first()).toBeVisible();
    for (const width of [320, 390, 1440]) {
      await adminPage.setViewportSize({ width, height: 844 });
      expect((await adminPage.evaluate(measure)).overflowX).toBe(0);
    }
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await adminPage.reload();
    await expect(adminPage.locator('.admin-event').first()).toBeVisible();
    await adminPage.getByRole('link', { name: 'Глобальные настройки' }).click();
    await expect(adminPage).toHaveURL('/admin/settings');
    const registration = adminPage.locator('.admin-registration');
    await expect(registration).toContainText('Свободная регистрация закрыта');
    await registration.getByRole('button', { name: 'Открыть регистрацию', exact: true }).click();
    await confirmAdmin(adminPage);
    await expect(registration).toContainText('Свободная регистрация открыта');
    await registration.getByRole('button', { name: 'Закрыть регистрацию', exact: true }).click();
    await confirmAdmin(adminPage);
    await expect(registration).toContainText('Свободная регистрация закрыта');
  } finally {
    await blockedContext.close();
    await adminContext.close();
  }
});

test('last administrator sees disabled self-demotion and account deletion with reasons', async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await context.newPage();
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Администратор', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
    await page.locator('input[name=query]').fill(ADMIN.email);
    await button(page, 'Найти').click();
    const selfCard = page.locator('.admin-cards .admin-user-card').filter({ hasText: ADMIN.email });
    await expect(selfCard).toContainText('Администратор');
    await selfCard.getByRole('button', { name: 'Открыть', exact: true }).click();
    await expect(page.getByRole('heading', { name: ADMIN.email, exact: true })).toBeVisible();
    await expect(button(page, 'Снять роль администратора')).toBeDisabled();
    await expect(page.getByRole('note')).toContainText(
      'Нельзя заблокировать себя или снять роль администратора с себя',
    );

    await page.goto('/');
    await openSettingsSection(page, 'Опасная зона');
    await page.getByRole('button', { name: 'Опасная зона', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Опасная зона' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('Нельзя удалить аккаунт единственного администратора');
    await expect(page.locator('#danger-last-admin-reason')).toBeVisible();
    await expect(button(page, 'Удалить аккаунт')).toBeDisabled();
    await expect(button(page, 'Удалить аккаунт')).toHaveAttribute('aria-describedby', 'danger-last-admin-reason');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('.settings-content h1')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('admin list keeps filters, pagination and focus after returning from a user card', async ({
  browser,
  user,
}) => {
  const context = await browser.newContext({
    storageState: ADMIN_STATE,
    viewport: { width: 1440, height: 900 },
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  const page = await context.newPage();
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Администратор', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
    await expect(page.locator('.settings-content h1')).toHaveCount(0);

    const resetButton = page.locator('.admin-filter-buttons .plain');
    const resetStyle = await resetButton.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { width: box.width, height: box.height, whiteSpace: style.whiteSpace, text: element.textContent };
    });
    expect(resetStyle.text).toBe('Сбросить');
    expect(resetStyle.whiteSpace).toBe('nowrap');
    expect(resetStyle.width).toBeGreaterThan(70);
    expect(resetStyle.height).toBeLessThanOrEqual(48);

    await page.locator('input[name=query]').fill(user.email);
    await page.locator('select[name=role]').selectOption('USER');
    await page.route('**/api/admin/users?*', async (route) => {
      const requested = new URL(route.request().url());
      const shownPage = Number(requested.searchParams.get('page') ?? '1');
      const firstPage = new URL(requested.toString());
      firstPage.searchParams.set('page', '1');
      const response = await route.fetch({ url: firstPage.toString() });
      const body = await response.json();
      body.page = shownPage;
      body.total = 60;
      body.totalPages = 2;
      await route.fulfill({
        status: response.status(),
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });
    await button(page, 'Найти').click();
    const row = page.locator('.admin-table tbody tr').filter({ hasText: user.email });
    await expect(row).toBeVisible();
    await expect(page.locator('.admin-pager')).toContainText('Страница 1 из 2');
    await page.locator('.admin-pager').getByRole('button', { name: 'Вперёд', exact: true }).click();
    await expect(page.locator('.admin-pager')).toContainText('Страница 2 из 2');
    await expect(page.locator('.admin-pager').getByRole('button', { name: 'Вперёд', exact: true })).toBeDisabled();

    const opener = row.getByRole('button', { name: 'Открыть', exact: true });
    await opener.click();
    await expect(page.getByRole('heading', { name: user.email, exact: true })).toBeVisible();
    await expect(page.locator('.admin-back')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Назад к списку', exact: true })).toHaveCount(1);
    await expect(page.locator('.settings-content h1')).toHaveCount(0);
    const actions = await page.locator('.admin-actions-row button').evaluateAll((buttons) => {
      const panel = buttons[0].closest('.admin-panel').getBoundingClientRect();
      return buttons.map((element) => {
        const box = element.getBoundingClientRect();
        return {
          text: (element.textContent || '').trim(),
          width: box.width,
          height: box.height,
          panelWidth: panel.width,
        };
      });
    });
    expect(actions.length).toBeGreaterThanOrEqual(4);
    for (const action of actions) {
      expect(action.width, action.text).toBeLessThan(action.panelWidth - 16);
      expect(action.height, action.text).toBeGreaterThanOrEqual(32);
    }

    await page.locator('.admin-back').click();
    await expect(page.locator('.admin-pager')).toContainText('Страница 2 из 2');
    await expect(page.locator('input[name=query]')).toHaveValue(user.email);
    await expect(page.locator('select[name=role]')).toHaveValue('USER');
    await expect(row).toBeVisible();
    await expect(opener).toBeFocused();
  } finally {
    await page.unroute('**/api/admin/users?*');
    await context.close();
  }
});

test('regular and viewer roles do not get admin navigation or API access', async ({
  page,
  user,
  portfolio,
  browser,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/settings');
  await expect(page.locator('.settings-root')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Администрирование', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Администратор', exact: true })).toHaveCount(0);
  const denied = await user.api.get('/api/admin/users?page=1&limit=50');
  expect(denied.status()).toBe(403);
  await page.goto('/admin/journal');
  await expect(page).toHaveURL('/');
  await expect(page.locator('.admin-page')).toHaveCount(0);

  const invitation = await apiPost(user.api, `/api/portfolios/${portfolio.id}/invitations`, { role: 'VIEWER' });
  const viewer = await apiRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { origin: BASE_URL } });
  const viewerContext = await browser.newContext({ locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  try {
    await apiPost(viewer, '/api/auth/register', {
      email: uniqueEmail('viewer'),
      password: uniquePassword(),
      invite: invitation.token,
    });
    const state = await viewer.storageState();
    await viewerContext.addCookies(state.cookies);
    const viewerPage = await viewerContext.newPage();
    await viewerPage.goto('/');
    await expect(viewerPage.getByRole('region', { name: 'Вас пригласили в портфель' })).toBeVisible();
    await expect(viewerPage.getByRole('button', { name: 'Администратор', exact: true })).toHaveCount(0);
    await viewerPage.getByRole('button', { name: 'Пропустить', exact: true }).click();
    await expect(viewerPage.getByRole('region', { name: 'Вас пригласили в портфель' })).toHaveCount(0);
    await viewerPage.getByRole('button', { name: /— Настройки$/ }).click();
    await expect(viewerPage).toHaveURL('/settings/account');
    await viewerPage
      .getByRole('navigation', { name: 'Путь экрана' })
      .getByRole('link', { name: 'Настройки', exact: true })
      .click();
    await expect(viewerPage).toHaveURL('/settings');
    await expect(viewerPage.locator('.settings-root')).toBeVisible();
    await expect(viewerPage.getByRole('link', { name: 'Администрирование', exact: true })).toHaveCount(0);
    const viewerDenied = await viewer.get('/api/admin/users?page=1&limit=50');
    expect(viewerDenied.status()).toBe(403);
    await apiGet(viewer, '/api/portfolios');
  } finally {
    await viewer.dispose();
    await viewerContext.close();
  }
});

test('admin sees and terminates demo sessions from the demo submenu', async ({ browser }) => {
  const demoApi = await apiRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { origin: BASE_URL } });
  const context = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    storageState: ADMIN_STATE,
  });
  const page = await context.newPage();
  try {
    const started = await apiPost(demoApi, '/api/demo/start', {});
    expect(started.sessionId).toBeTruthy();
    await page.goto('/admin/demo');
    await expect(page.getByRole('heading', { name: 'Демо-сессии', exact: true })).toBeVisible();
    if (
      await page
        .locator('.admin-cards')
        .isVisible()
        .catch(() => false)
    ) {
      await expect(page.locator('.admin-cards')).toContainText('family');
    } else {
      await expect(page.locator('.admin-table')).toContainText('family');
    }
    await page.locator('button:visible', { hasText: 'Завершить' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Завершить демо-сессию?' })).toBeVisible();
    await dialog.locator('input[name=password]').fill(ADMIN.password);
    await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    await expect(dialog).toBeHidden();
    const pageData = await apiGet(page.request, '/api/admin/demo-sessions?status=ALL');
    expect(pageData.items.some((item) => item.id === started.sessionId)).toBe(false);
  } finally {
    await demoApi.dispose();
    await context.close();
  }
});
