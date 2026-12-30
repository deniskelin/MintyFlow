import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { measure } from '../docs/ux-audit/measure.mjs';
import { button, expect, test, setDevicePin } from './fixtures.mjs';

test('Почта и два устройства управляются независимо', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  const devices = ['Телефон', 'Ноутбук'].map((name, index) => ({
    name,
    current: index === 0,
    state: 'active',
    id: randomUUID(),
    version: 1,
  }));
  const email = { available: true, verified: false };
  const commands = [];
  let conflict = true;
  await page.route('**/api/notification-channels', (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { devices, email, publicKey: 'test' } });
    const input = request.postDataJSON();
    commands.push(input.action);
    if (input.action === 'confirmEmail') email.verified = true;
    if (input.action === 'disableEmail') email.verified = false;
    if (input.action === 'testEmail') return route.fulfill({ status: 429, json: {} });
    if (input.action === 'renamePush' && conflict) {
      conflict = false;
      return route.fulfill({ status: 409, json: {} });
    }
    if (input.action === 'renamePush') devices[1].name = input.name;
    if (input.action === 'disablePush') {
      expect(input).toEqual({ action: 'disablePush', id: devices[1].id, version: 1 });
      devices[1].state = 'disabled';
    }
    return route.fulfill({ json: { status: 'accepted' } });
  });
  await page.goto('/settings/notifications');
  const root = page.locator('.channel-connections');
  await button(root, 'Получить код').click();
  await root.getByLabel(/Код из письма/).fill('12345678');
  await button(root, 'Подтвердить адрес').click();
  await button(root, 'Отправить тест на почту').click();
  await expect(root.getByText(/Слишком много запросов/)).toBeVisible();
  const laptop = root.getByRole('group', { name: 'Ноутбук', exact: true });
  await laptop.getByLabel('Название устройства').fill('Работа');
  await button(laptop, 'Переименовать').click();
  await expect(root.getByText(/Настройки изменились/)).toBeVisible();
  await button(laptop, 'Переименовать').click();
  const work = root.getByRole('group', { name: 'Работа', exact: true });
  await button(work, 'Отправить тест').click();
  await expect(root.getByText(/Сервис принял тестовое уведомление/)).toBeVisible();
  await button(work, 'Отключить').click();
  await expect(work.getByText('Отключено')).toBeVisible();
  await expect(button(root, 'Отключить почту')).toBeEnabled();
  await button(root, 'Отключить почту').click();
  await expect(button(root, 'Получить код')).toBeEnabled();
  await expect(button(root, 'Отправить тест')).toBeEnabled();
  expect(commands).toEqual([
    'requestEmail',
    'confirmEmail',
    'testEmail',
    'renamePush',
    'renamePush',
    'testPush',
    'disablePush',
    'disableEmail',
  ]);
  email.verified = true;
  await button(root, 'Обновить подключения').click();
  await expect(button(root, 'Отключить почту')).toBeEnabled();
  email.verified = false;
  await button(root, 'Обновить подключения').click();
  await expect(button(root, 'Получить код')).toBeEnabled();
  expect((await page.evaluate(measure)).overflowX).toBe(0);
  await page.evaluate(readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'));
  expect(
    await root.evaluate(async (node) =>
      (
        await globalThis.axe.run(node, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        })
      ).violations.map((v) => v.id),
    ),
  ).toEqual([]);
});
test('Ссылка на карточку проверяется только после разблокировки', async ({ page, user, portfolio }) => {
  const id = randomUUID();
  let calls = 0;
  await page.route('**/api/notifications/' + id, (route) => {
    calls++;
    return route.fulfill({
      json: {
        id,
        version: 1,
        type: 'upcoming',
        importance: 'normal',
        title: 'Событие',
        message: 'Проверенная карточка',
        subscriptionReason: 'Правило',
        actions: ['open'],
        portfolioId: portfolio.id,
        requiresAction: false,
        readAt: new Date().toISOString(),
        saved: false,
        status: 'active',
        placement: { kind: 'inbox' },
        updatedAt: new Date().toISOString(),
      },
    });
  });
  await page.goto('/settings/devices');
  await setDevicePin(page, user, '012345');
  await page.goto('/settings/account');
  await button(page, 'Заблокировать').click();
  await expect(page.locator('input[name=pin]')).toBeVisible();
  await page.goto('/notifications#card=' + id);
  await page.locator('input[name=pin]').fill('012345');
  expect(calls).toBe(0);
  await button(page, 'Разблокировать').click();
  await expect(page).toHaveURL(new RegExp('/accounts/' + portfolio.id + '$'));
  expect(calls).toBe(1);
  await page.goto('/notifications#card=' + id + '&url=https://example.org');
  await expect(page).toHaveURL(/\/notifications$/);
  expect(calls).toBe(1);
});
test('После отзыва прав запрос не раскрывает источник', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  const id = randomUUID();
  await page.route('**/api/notifications/' + id, (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto('/notifications#card=' + id);
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(page.getByText('Источник изменился или больше недоступен')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('Матрица, тихие часы и формат почты сохраняются независимо от Push и Telegram', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  const connections = page.waitForResponse('**/api/notification-channels');
  await page.goto('/settings/notifications');
  const panel = page.locator('.notify');
  expect(await (await connections).json()).toEqual({
    email: { available: false, verified: false },
    devices: [],
    publicKey: null,
  });
  await expect(panel.getByText(/Почта недоступна/)).toBeVisible();
  await expect(button(panel, 'Подключить это устройство')).toBeDisabled();
  await panel.locator('summary').filter({ hasText: 'Почта · Тихие часы' }).click();
  await panel.getByLabel('Тихие часы · Почта').check();
  await panel.getByLabel('Текст письма').selectOption('standard');
  await expect(panel.getByText(/MintyFlow · Возможен кассовый разрыв/)).toBeVisible();
  const weekly = panel
    .locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: 'Тихие часы по дням недели' }) });
  await weekly.locator('summary').click();
  await weekly.getByRole('combobox', { name: 'Канал', exact: true }).selectOption('push');
  await button(weekly, 'Добавить интервал').click();
  await weekly.getByLabel('День начала').selectOption('6');
  const mode = (name) => panel.getByLabel('Скорые платежи · ' + name, { exact: true });
  await mode('Push').selectOption('off');
  await button(panel, 'Сохранить').click();
  await expect(panel.getByText('Настройки сохранены')).toBeVisible();
  await page.reload();
  await expect(mode('Push')).toHaveValue('off');
  await weekly.locator('summary').click();
  await weekly.getByRole('combobox', { name: 'Канал', exact: true }).selectOption('push');
  await expect(weekly.getByLabel('День начала')).toHaveValue('6');
  await weekly.getByRole('combobox', { name: 'Канал', exact: true }).selectOption('email');
  await expect(weekly.getByLabel('День начала')).toHaveCount(0);
  await expect(mode('Почта')).toHaveValue('');
  await expect(mode('Telegram')).toHaveValue('');
  await panel.locator('summary').filter({ hasText: 'Почта · Тихие часы' }).click();
  await expect(panel.getByLabel('Тихие часы · Почта')).toBeChecked();
  await expect(panel.getByLabel('Текст письма')).toHaveValue('standard');
  await panel.locator('summary').filter({ hasText: 'История доставки' }).click();
  const history = panel.getByRole('group', { name: 'История доставки за 30 дней', exact: true });
  for (const channel of ['email', 'push']) {
    await history.getByRole('combobox', { name: 'Канал', exact: true }).selectOption(channel);
    const response = page.waitForResponse('**/api/notification-deliveries?*channel=' + channel);
    await button(history, 'Обновить историю').click();
    expect((await response).ok()).toBe(true);
    await expect(panel.getByText('Нет попыток за выбранный период')).toBeVisible();
  }
});
