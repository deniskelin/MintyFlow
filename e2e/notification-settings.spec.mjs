import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { measure } from '../docs/ux-audit/measure.mjs';
import { button, expect, test } from './fixtures.mjs';

const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
for (const width of [390, 1440]) {
  test('Настройки уведомлений, исключения и конфликт версии ' + width, async ({ page, portfolio }) => {
    await page.setViewportSize({ width, height: 844 });
    let conflict = true;
    await page.route('**/api/notification-settings*', async (route) => {
      if (route.request().method() === 'PATCH' && conflict) {
        conflict = false;
        return route.fulfill({ status: 409, json: {} });
      }
      return route.continue();
    });
    await page.goto('/settings');
    await page.getByRole('link', { name: 'Уведомления', exact: true }).click();
    const panel = page.locator('.notify');
    const save = button(panel, 'Сохранить');
    const scope = panel.getByLabel('Область изменений');
    const days = panel
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'Скорые платежи', exact: true }) })
      .getByRole('spinbutton', { name: /Дней до платежа/ });
    await expect(button(panel, 'Отправить тест в Telegram')).toBeDisabled();
    await expect(
      panel.getByRole('checkbox', { name: /Telegram · (Канал недоступен|Требуется подключение)/ }),
    ).toBeVisible();
    await expect(panel.getByText('Почта и Push пока недоступны.')).toBeVisible();
    await expect(panel.locator('article')).toHaveCount(85);
    const login = panel.getByLabel('Новый вход в аккаунт · Центр', { exact: true });
    await expect(login).toBeDisabled();
    await expect(login).toHaveValue('immediate');
    await expect(panel.getByLabel('Новый вход в аккаунт · Push', { exact: true })).toBeEnabled();
    await panel.getByLabel('Безопасность · Центр', { exact: true }).selectOption('off');
    const security = page.getByRole('dialog');
    await expect(security.getByRole('listitem')).toHaveCount(8);
    await expect(security.getByText(/Новый вход в аккаунт/)).toHaveCount(0);
    await button(security, 'Применить').click();
    await expect(login).toHaveValue('immediate');
    await expect(panel.getByLabel('Сеанс завершён · Центр', { exact: true })).toHaveValue('off');
    await button(panel, 'Отмена').click();
    await panel.locator('summary').filter({ hasText: 'Тихие часы по дням недели' }).click();
    await button(panel, 'Добавить интервал').click();
    await panel.getByLabel('День начала').selectOption('7');
    await panel.getByLabel('Хранить историю, дней').selectOption('365');
    await panel.locator('summary').filter({ hasText: 'Звук на этом устройстве' }).click();
    await expect(panel.getByLabel('Минимальная важность')).toHaveValue('');
    await panel.locator('summary').filter({ hasText: 'История доставки' }).click();
    await expect(panel.getByText('Нет попыток за выбранный период')).toBeVisible();
    expect((await page.evaluate(measure)).overflowX).toBe(0);
    await page.evaluate(readFileSync(axe, 'utf8'));
    expect(
      await panel.evaluate(async (node) =>
        (
          await globalThis.axe.run(node, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
          })
        ).violations.map((v) => v.id),
      ),
    ).toEqual([]);
    await button(panel, 'Отмена').click();
    const bulk = panel.getByLabel('Платежи · Центр', { exact: true });
    await bulk.focus();
    await bulk.press('End');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('listitem')).toHaveCount(4);
    await page.keyboard.press('Escape');
    await expect(bulk).toBeFocused();
    await expect(save).toBeDisabled();
    await bulk.press('End');
    await button(dialog, 'Применить').click();
    await expect(panel.getByLabel('Скорые платежи · Центр', { exact: true })).toHaveValue('off');
    await button(panel, 'Отмена').click();
    await scope.selectOption(portfolio.id);
    await expect(panel.getByText('Уведомления портфеля', { exact: true })).toBeVisible();
    await expect(panel.locator('article')).toHaveCount(49);
    await expect(login).toHaveCount(0);
    await expect(panel.getByLabel('Доступна новая версия · Центр', { exact: true })).toHaveCount(0);
    await days.fill('5');
    await panel.getByLabel('Скорые платежи · Telegram', { exact: true }).selectOption('immediate');
    await panel.locator('summary').filter({ hasText: 'Расписание и пауза' }).click();
    await panel.getByLabel('Общие тихие часы', { exact: true }).check();
    const end = panel.getByLabel('Общие тихие часы · Окончание');
    await end.fill('22:00');
    await expect(save).toBeDisabled();
    await end.fill('08:00');
    await panel.getByLabel('Приостановить').selectOption('indefinite');
    await button(panel, 'Возобновить').click();
    await panel.locator('summary').filter({ hasText: 'Приватность Telegram' }).click();
    await panel.getByLabel('Приватность Telegram').selectOption('detailed');
    await panel.getByLabel('Сумма', { exact: true }).check();
    await expect(panel.getByText(/500 ₽/)).toBeVisible();
    await save.click();
    await expect(panel.getByRole('alert')).toContainText('Ваш ввод сохранён');
    await button(panel, 'Обновить с сохранением ввода').click();
    await expect(save).toBeEnabled();
    await expect(days).toHaveValue('5');
    await save.click();
    await expect(panel.getByText('Настройки сохранены')).toBeVisible();
    await expect(days).toHaveValue('5');
    const reset = button(panel, 'Сбросить исключения');
    await reset.click();
    await expect(dialog.getByText(/Дней до платежа/)).toBeVisible();
    await button(dialog, 'Отмена').click();
    await expect(reset).toBeFocused();
    await expect(days).toHaveValue('5');
    await reset.click();
    await button(dialog, 'Применить').click();
    await save.click();
    await expect(panel.getByText('Настройки сохранены')).toBeVisible();
    await expect(days).toHaveValue('');
    await expect(days.locator('..')).toContainText('· 2');
    await button(panel, 'Подключение Telegram').click();
    await expect(page).toHaveURL(/settings\/telegram$/);
    await page.locator('.settings-content').getByRole('link', { name: 'Уведомления', exact: true }).click();
    await expect(panel.getByRole('heading', { name: 'Уведомления', exact: true })).toBeFocused();
    await expect(days).toBeVisible();
    await days.fill('6');
    await page.context().setOffline(true);
    await expect(page.getByText('Нет подключения к серверу', { exact: true })).toBeVisible();
    await expect(panel).toBeHidden();
    await page.context().setOffline(false);
    await expect(days).toHaveValue('6');
    await expect(save).toBeEnabled();
  });
}
test('Тестовый канал не передаёт финансовые данные', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.route('**/api/notification-settings', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(
      json.channels.find((row) => row.channel === 'telegram'),
      { connected: true, available: true },
    );
    await route.fulfill({ response, json });
  });
  let sent = 0;
  await page.route('**/api/notification-channels/telegram/test', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({});
    sent++;
    await route.fulfill(
      sent === 1
        ? { json: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'accepted' } }
        : { status: 429, json: {} },
    );
  });
  await page.goto('/settings/notifications');
  const send = button(page, 'Отправить тест в Telegram');
  await send.click();
  await expect(page.getByText('Telegram принял сообщение')).toBeVisible();
  await send.click();
  await expect(page.getByText('Повторите тест через минуту.')).toBeVisible();
});
