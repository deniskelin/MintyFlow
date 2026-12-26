import { button, expect, fill, getPortfolios, test } from './fixtures.mjs';

test('demo purchase check finds the date after salary and adds the purchase to the plan', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Посмотреть пример').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Проверить покупку').click();
  const panel = dialog.locator('.demo-purchase');
  await panel.locator('input[name="purchasePrice"]').fill('30000');
  await button(panel, 'Проверить').click();
  await expect(panel).toContainText('Ближайшая дата: 15.12.2026');
  await expect(panel).toContainText('После поступления: Зарплата Анны · 15.12.2026');
  await expect(panel).toContainText('80 000 ₽');
  await expect(panel).toContainText('68 000 ₽');
  await button(panel, 'Добавить в план').click();
  const added = dialog.getByRole('article', { name: 'Покупка', exact: true });
  await expect(added).toHaveCount(1);
  await expect(added).toContainText('15.12');
  await expect(added).toContainText('30 000 ₽');
});

test('a fresh browser starts with the original family while another visitor has a gap', async ({
  browser,
  page,
}) => {
  await page.goto('/');
  await button(page, 'Посмотреть пример').click();
  await button(page, 'Купить за 20 000 ₽').click();
  const other = await browser.newPage();
  try {
    await other.goto(page.url());
    await button(other, 'Посмотреть пример').click();
    await expect(other.getByRole('dialog').getByRole('status')).toContainText('Минимальный остаток 15 000 ₽');
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('Не хватит 5 000 ₽');
  } finally {
    await other.close();
  }
});

test('anonymous family demo recalculates, resets and stays isolated on login', async ({
  context,
  page,
  user,
  portfolio,
}) => {
  await context.clearCookies();
  const before = await getPortfolios(user.api);
  expect(before.some((item) => item.id === portfolio.id)).toBe(true);
  await page.addInitScript(() => {
    globalThis.demoEffects = [];
    for (const method of ['put', 'add']) {
      const original = globalThis.IDBObjectStore.prototype[method];
      globalThis.IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'outbox') globalThis.demoEffects.push(method);
        return original.apply(this, args);
      };
    }
    globalThis.Notification = new Proxy(globalThis.Notification, {
      construct(target, args) {
        globalThis.demoEffects.push('notification');
        return Reflect.construct(target, args);
      },
    });
    globalThis.ServiceWorkerRegistration.prototype.showNotification = async () => {
      globalThis.demoEffects.push('push');
    };
  });
  // Форма входа запрашивает конфигурацию даже при отключённом Telegram.
  // Дожидаемся самого запроса, чтобы повторный вызов из демо всё ещё считался ошибкой.
  await Promise.all([page.waitForRequest('/api/telegram/config'), page.goto('/')]);
  const open = button(page, 'Посмотреть пример');
  await expect(open).toBeVisible();
  const requests = [];
  const track = (request) => requests.push(request.url());
  page.on('request', track);
  await open.click();
  const dialog = page.getByRole('dialog');
  const status = dialog.getByRole('status');
  const buy = button(dialog, 'Купить за 20 000 ₽');
  const purchase = dialog.getByRole('article', { name: 'Покупка' });
  await expect(status).toContainText('Минимальный остаток 15 000 ₽');
  await buy.click();
  await expect(status).toContainText('Не хватит 5 000 ₽ · 10.12');
  await button(purchase, 'Удалить').click();
  await expect(status).toContainText('Минимальный остаток 15 000 ₽');
  await button(dialog, 'Добавить операцию').click();
  await fill(dialog, 'name', 'Покупка');
  await fill(dialog, 'amount', '23000');
  await button(dialog, 'Сохранить').click();
  await expect(status).toContainText('Не хватит 8 000 ₽');
  await button(purchase, 'Изменить').click();
  await fill(dialog, 'amount', '10000');
  await button(dialog, 'Сохранить').click();
  await expect(status).toContainText('Минимальный остаток 5 000 ₽');
  await button(dialog.getByRole('article', { name: 'Ипотека' }), 'Изменить').click();
  await fill(dialog, 'due', '2026-12-22');
  await fill(dialog, 'amount', '30000');
  await button(dialog, 'Сохранить').click();
  await button(dialog, 'Сбросить пример').click();
  await expect(purchase).toHaveCount(0);
  await expect(status).toContainText('Минимальный остаток 15 000 ₽ · 10.12');
  await buy.click();
  await page.keyboard.press('Escape');
  await open.click();
  await expect(purchase).toHaveCount(0);
  await buy.click();
  await button(dialog, 'Закрыть').click();
  page.off('request', track);
  expect(requests).toEqual([]);
  const origin = new URL(page.url()).origin;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || (request.method() !== 'GET' && url.pathname !== '/api/auth/login'))
      requests.push(request.url());
  });
  await fill(page, 'email', user.email);
  await fill(page, 'password', user.password);
  await button(page, 'Войти').click();
  await expect(page.getByRole('button', { name: /— Настройки$/ })).toBeVisible();
  expect(await page.evaluate(() => globalThis.demoEffects)).toEqual([]);
  expect(await getPortfolios(user.api)).toEqual(before);
  expect(requests).toEqual([]);
});
