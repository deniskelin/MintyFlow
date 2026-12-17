import { uniqueEmail, uniquePassword } from './config.mjs';
import { button, expect, fill, test } from './fixtures.mjs';

test('combines portfolios, archives, restores and deletes an empty test portfolio', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await button(page, 'Создать портфель').click();
  await fill(page, 'name', 'Личное');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
  await button(page, 'Сводный обзор').click();
  await button(page, 'Выбрать портфели').click();
  await page.getByLabel('Семья', { exact: true }).uncheck();
  await button(page, 'Сохранить').click();
  await expect(page.locator('.tile-free strong')).toHaveText('0 ₽');
  await page.reload();
  await expect(page.locator('.tile-free strong')).toHaveText('0 ₽');
  const accounts = page.getByLabel('Показатель', { exact: true });
  await button(page, 'Прогноз').click();
  await expect(accounts).toBeVisible();
  await expect(accounts).not.toContainText('Семья · Зарплатный');
  await button(page, 'Сводный обзор').click();
  await button(page, 'Выбрать портфели').click();
  await page.getByLabel('Все активные портфели').check();
  await button(page, 'Сохранить').click();
  await expect(page.locator('.tile-free strong')).toHaveText('300 000 ₽');
  await page.setViewportSize({ width: 1440, height: 900 });
  await button(page, 'Прогноз').click();
  await expect(accounts).toContainText('Семья · Зарплатный');
  await button(page, 'Сводный обзор').click();
  await expect(page.locator('.tile-free strong')).toHaveText('300 000 ₽');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.choices').getByText('Личное').click();
  await button(page, 'Архивировать').click();
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Восстановить')).toBeVisible();
  await expect(button(page, 'Добавить счёт')).toHaveCount(0);
  await button(page, 'Удалить портфель').click();
  await fill(page, 'name', 'Личное');
  await button(page, 'Подтвердить').click();
  await button(page, 'Корзина (1)').click();
  await button(page, 'Восстановить').click();
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
  await button(page, 'Удалить портфель').click();
  await fill(page, 'name', 'Личное');
  await button(page, 'Подтвердить').click();
  await button(page, 'Корзина (1)').click();
  await button(page, 'Удалить навсегда').click();
  await fill(page, 'name', 'Личное');
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(button(page, 'Корзина (1)')).toHaveCount(0);
});

test('shares with a viewer, promotes and revokes', async ({ page, browser, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  await button(page, 'Счета').click();
  await button(page, 'Участники').click();
  await button(page, 'Создать приглашение').click();
  const link = await page.getByLabel('Ссылка-приглашение').inputValue();
  await button(page, 'Закрыть').click();
  const guestEmail = uniqueEmail('guest');
  const guest = await browser.newPage();
  try {
    await guest.goto(link);
    await guest.getByRole('button', { name: 'Регистрация по приглашению' }).click();
    await guest.locator('input[name=email]').fill(guestEmail);
    await guest.locator('input[name=password]').fill(uniquePassword());
    await guest.getByRole('button', { name: 'Создать аккаунт и принять приглашение' }).click();
    await guest.locator('.choices').getByText('Семья').click();
    await expect(guest.getByRole('heading', { name: 'Семья' })).toBeVisible();
    await expect(guest.getByText('Настройки портфеля')).toHaveCount(0);
    const menu = guest.getByRole('navigation');
    await menu.getByRole('button', { name: 'Прогноз' }).click();
    await expect(menu.getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
    await menu.getByRole('button', { name: 'Сводный обзор' }).click();
    await expect(menu.getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
    await page.reload();
    await page.locator('.choices').getByText('Семья').click();
    await button(page, 'Участники').click();
    await page.getByLabel('Роль участника ' + guestEmail).selectOption('MANAGER');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await guest.reload();
    await guest.locator('.choices').getByText('Семья').click();
    await expect(guest.getByText('Настройки портфеля')).toBeVisible();
    await button(page, 'Участники').click();
    await button(page, 'Отозвать доступ').click();
    await button(page, 'Подтвердить').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await guest.reload();
    await expect(guest.getByText('Пока нет портфелей')).toBeVisible();
  } finally {
    await guest.close();
  }
});
