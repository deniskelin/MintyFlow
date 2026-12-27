import { button, expect } from './fixtures.mjs';

export const accountContent = (page) => page.locator('.account-settings-content');

export async function expectAccountPage(page, name, tab) {
  const account = page.locator('.account-page');
  await expect(account.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
  await expect(account.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export async function openSettings(page, name) {
  await button(page, 'Настройки счёта · ' + name).click();
  await expectAccountPage(page, name, 'Настройки');
}

export async function selectPanel(page, key) {
  const settings = page.locator('.account-settings');
  const panel = settings.locator('nav button[data-panel="' + key + '"]');
  if (!(await panel.isVisible())) await button(settings, 'К разделу').click();
  await panel.click();
  await expect(page).toHaveURL((url) => url.searchParams.get('section') === key);
}

export async function savePanel(page, action = 'Сохранить') {
  await button(accountContent(page), action).click();
  await expect(page.locator('.account-settings').getByText('Изменения сохранены', { exact: true })).toBeVisible();
}

export async function backToAccounts(page) {
  await button(page, 'К списку счетов').click();
  await expect(page.locator('.account-page')).toHaveCount(0);
}

export async function openAccountsMenu(page) {
  await page.locator('.account-menu > summary').click();
}

export async function openListSettings(page) {
  await openAccountsMenu(page);
  await button(page, 'Настройки списка счетов').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export async function openTypes(page) {
  await openAccountsMenu(page);
  await button(page, 'Типы счетов').click();
}

export async function openAccountSearch(page) {
  const section = page.locator('.accounts');
  const list = section.locator('.account-browser');
  if (
    !(await list
      .getByRole('searchbox')
      .isVisible()
      .catch(() => false))
  ) {
    await button(section, 'Поиск по названию или типу').click();
  }
  return list.getByRole('searchbox');
}
