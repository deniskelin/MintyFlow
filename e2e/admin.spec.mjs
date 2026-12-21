import { ADMIN, ADMIN_STATE } from './config.mjs';
import { button, expect, openSettingsSection, test } from './fixtures.mjs';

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
  await expect(page.getByRole('heading', { name: 'Журнал действий', exact: true })).toBeVisible();
  await expect(page.locator('.admin-event').filter({ hasText: 'Регистрация аккаунта' }).first()).toBeVisible();

  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const adminPage = await adminContext.newPage();
  const blockedContext = await browser.newContext();
  const blockedPage = await blockedContext.newPage();
  try {
    await adminPage.goto('/');
    await adminPage.getByRole('button', { name: 'Администратор', exact: true }).click();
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
    await expect(adminPage.getByRole('heading', { name: user.email, exact: true })).toBeVisible();
    await expect(adminPage.getByText('Активен', { exact: true }).first()).toBeVisible();
    await expect(adminPage.locator('.admin-grid')).toContainText('Пароль задан');

    await button(adminPage, 'Заблокировать').click();
    const blockDialog = adminPage.getByRole('dialog');
    await expect(blockDialog.getByRole('heading', { name: 'Заблокировать пользователя?' })).toBeVisible();
    await blockDialog.locator('textarea').fill('Проверка e2e');
    await blockDialog.locator('input[name=password]').fill(ADMIN.password);
    await blockDialog.getByRole('button', { name: 'Заблокировать', exact: true }).click();
    await expect(blockDialog).toBeHidden();
    await expect(adminPage.locator('.admin-header')).toContainText('Заблокирован');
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
    await expect(adminPage.locator('.admin-header')).toContainText('Активен');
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
    await expect(page.getByRole('heading', { name: 'Опасная зона' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('Нельзя удалить аккаунт единственного администратора');
    await expect(button(page, 'Удалить аккаунт')).toBeDisabled();
  } finally {
    await context.close();
  }
});
