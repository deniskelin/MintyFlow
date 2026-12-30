import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { measure } from '../docs/ux-audit/measure.mjs';
import {
  test,
  expect,
  apiGet,
  apiPost,
  addCategory,
  getPortfolio,
  createPortfolio,
  addAccount,
  addOperation,
  button,
  setDevicePin,
} from './fixtures.mjs';

const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const bell = (page) => page.locator('.inbox-bell');
async function setup(user, n = 1) {
  const api = user.api;
  // Регистрация тестового пользователя заканчивается отзывом временного доступа.
  const initial = await apiGet(api, '/api/notifications?type=accessRevoked');
  if (initial.total)
    await apiPost(api, '/api/notifications/actions', {
      requestId: randomUUID(),
      command: 'archive',
      targets: { filter: { type: 'accessRevoked' }, snapshot: initial.snapshot },
    });
  const p = await createPortfolio(api);
  const a = await addAccount(api, p.id, { name: 'Счёт', balance: '300000' });
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
  const date = new Date(Date.parse(day) + 2 * 86400000).toISOString().slice(0, 10);
  async function plan(name) {
    await addOperation(api, p.id, { name, accountId: a.id, amount: '6000', kind: 'EXPENSE', date, done: false });
  }
  for (let i = 0; i < n; i++) await plan('Платёж ' + i);
  const cards = () => apiGet(api, '/api/notifications?section=inbox&limit=100');
  const wait = async (size) => expect.poll(async () => (await cards()).total, { timeout: 30000 }).toBe(size);
  await wait(n);
  return { p, plan, cards, wait, first: (await cards()).items[0] };
}
async function scan(page, root, label) {
  const result = await page.evaluate(measure);
  console.log(label, JSON.stringify(result));
  expect(result.overflowX).toBe(0);
  await page.evaluate(readFileSync(axe, 'utf8'));
  expect(
    await root.evaluate(async (node) =>
      (
        await globalThis.axe.run(node, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ),
  ).toEqual([]);
  await root.evaluate((node) => {
    const sizes = [node, ...node.querySelectorAll('*')].map((el) => [
      el,
      parseFloat(getComputedStyle(el).fontSize),
    ]);
    for (const [el, size] of sizes) el.style.setProperty('font-size', size * 2 + 'px', 'important');
  });
  const zoom = await page.evaluate(measure);
  console.log(label, '200%', JSON.stringify(zoom));
  expect(zoom.overflowX).toBe(0);
  expect(await root.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
}
for (const theme of ['light', 'dark']) {
  test('Центр и панель, 320 px и 200%, ' + theme, async ({ page, user, browser }) => {
    console.log('Chromium', browser.version());
    const { first } = await setup(user);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.route(/\/api\/notifications\?/, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      for (const card of json.items) {
        card.message = 'Семья · ' + 'Я'.repeat(78);
        card.remaining = '99999999999999';
      }
      await route.fulfill({ response, json });
    });
    await page.goto('/notifications');
    const root = page.locator('.workspace-main .inbox');
    await expect(root.locator('article')).toHaveCount(1);
    await expect(bell(page)).toHaveAccessibleName(/Непрочитанных 1/);
    await root.locator('.inbox-filters summary').click();
    await root.locator('article summary').click();
    await scan(page, root, theme + ' center');
    await bell(page).focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Уведомления' });
    await expect(panel.locator('article')).toHaveCount(1);
    await scan(page, panel, theme + ' panel');
    await page.keyboard.press('Escape');
    await expect(bell(page)).toBeFocused();
    expect((await apiGet(user.api, '/api/notifications/' + first.id)).readAt).toBeNull();
  });
}
test('Переход из черновика к операции и возврат с фильтром', async ({ page, user }) => {
  const { first, p, cards } = await setup(user);
  await page.goto('/settings/notifications');
  const days = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'Скорые платежи', exact: true }) })
    .getByRole('spinbutton', { name: /Дней до платежа/ });
  await days.fill('6');
  await bell(page).click();
  const panel = page.getByRole('dialog', { name: 'Уведомления' });
  await button(panel, 'Открыть источник').click();
  await button(page, 'Остаться').click();
  await expect(panel).toBeVisible();
  expect((await cards()).items[0].readAt).toBeNull();
  await page.keyboard.press('Escape');
  await expect(days).toHaveValue('6');
  await bell(page).click();
  await button(panel, 'Открыть источник').click();
  await button(page, 'Продолжить').click();
  await expect(page).toHaveURL('/operations?operation=' + first.operationId + '&portfolio=' + p.id);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(async () => (await cards()).items[0].readAt).toBeTruthy();
  await page.keyboard.press('Escape');
  await page.goto('/notifications');
  await page.locator('.inbox-filters summary').click();
  await page.locator('.inbox-filters select').first().selectOption(p.id);
  const source = button(page, 'Открыть источник');
  await source.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(source).toBeFocused();
  await expect(page.locator('.inbox-filters select').first()).toHaveValue(p.id);
});
test('Синхронизация, сохранение, архив, отсрочка, блокировка', async ({ page, user, context }) => {
  const { cards, first } = await setup(user);
  await page.goto('/notifications');
  await expect(bell(page)).toHaveAccessibleName(/Непрочитанных 1/);
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto('/notifications');
  const article = phone.locator('.inbox article');
  await article.locator('summary').click();
  await button(article, 'Прочитать').click();
  await expect(bell(page)).toHaveAccessibleName(/Непрочитанных 0/);
  await button(article, 'Сохранить').click();
  await expect(button(article, 'Убрать из сохранённых')).toBeVisible();
  await button(article, 'Архивировать').click();
  await expect(article).toHaveCount(0);
  await button(page, 'Сохранённые').click();
  const saved = page.locator('.inbox article');
  await saved.locator('summary').click();
  await button(saved, 'Вернуть во входящие').click();
  await expect.poll(async () => (await cards()).total).toBe(1);
  await button(saved, 'Отложить').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('select').selectOption({ label: '30 минут' });
  await button(dialog, 'Отложить').click();
  await expect(saved).toContainText('Отложено до');
  expect((await apiGet(user.api, '/api/notifications/' + first.id)).date).toBe(first.date);
  await page.goto('/settings/devices');
  await setDevicePin(page, user, '012345');
  await page.goto('/settings/account');
  await button(page, 'Заблокировать').click();
  await expect(page.locator('input[name=pin]')).toBeVisible();
  await expect(bell(page)).toHaveCount(0);
  await expect(page.locator('.inbox')).toHaveCount(0);
});
test('Снимок нескольких страниц и повтор команды', async ({ page, user }) => {
  test.setTimeout(120000);
  const { cards, wait, plan } = await setup(user, 31);
  await page.goto('/notifications');
  await expect(page.locator('.inbox article')).toHaveCount(30);
  await bell(page).click();
  await expect(page.getByRole('dialog').locator('article')).toHaveCount(10);
  await page.keyboard.press('Escape');
  await button(page, 'Прочитать все (31)').click();
  await plan('Новый платёж');
  await wait(32);
  const request = page.waitForRequest('**/api/notifications/actions');
  await button(page.getByRole('dialog'), 'Прочитать все (31)').click();
  const body = (await request).postDataJSON();
  await expect.poll(async () => (await cards()).items.filter((c) => !c.readAt).length).toBe(1);
  expect((await apiPost(user.api, '/api/notifications/actions', body)).changed).toBe(31);
  expect((await cards()).items.filter((c) => !c.readAt).map((c) => c.message)).toEqual(['Семья · Новый платёж']);
});
test('Частичная оплата, подтверждение и защита от устаревшей карточки', async ({ page, user }) => {
  const { cards, first } = await setup(user);
  await page.goto('/notifications');
  const card = page.locator('.inbox article');
  await button(card, 'Оплатить часть').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name=amount]').fill('2000');
  await button(dialog, 'Оплатить часть').click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await cards()).items[0]?.remaining, { timeout: 20000 }).toBe('400000');
  await page.reload();
  await page.route('**/api/notifications/' + first.id, (route) => route.fulfill({ status: 409, json: {} }), {
    times: 1,
  });
  await button(card, 'Открыть источник').click();
  await expect(page.locator('.workspace-main .inbox')).toContainText('Источник изменился');
  await expect(page).toHaveURL('/notifications');
  await button(card, 'Подтвердить платёж').click();
  await button(dialog, 'Подтвердить платёж').click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(
      async () => (await apiGet(user.api, '/api/notifications?section=archive&type=upcoming')).items[0]?.status,
      { timeout: 20000 },
    )
    .toBe('completed');
});
test('Ошибка списка, повтор, недоступная карточка и отключение сети', async ({ page, user, context }) => {
  const { first, cards } = await setup(user);
  await page.route('**/api/notifications?limit=30', (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await page.goto('/notifications');
  const root = page.locator('.workspace-main .inbox');
  await button(root, 'Повторить').click();
  await page.route('**/api/notifications/' + first.id, (route) => route.fulfill({ status: 404, json: {} }));
  await button(root, 'Открыть источник').click();
  await expect(root.getByRole('alert')).toContainText('Источник изменился');
  await expect(root.locator('article')).toHaveCount(0);
  expect((await cards()).items[0].readAt).toBeNull();
  await context.setOffline(true);
  await expect(page.getByText('Нет подключения к серверу', { exact: true })).toBeVisible();
  await expect(root).toHaveCount(0);
  await context.setOffline(false);
  await expect(root.locator('article')).toHaveCount(1);
});
test('Всплытия объединяются, не забирают фокус и не изменяют входящие', async ({ page, user }) => {
  const { plan, wait, cards } = await setup(user);
  const prefs = await apiGet(user.api, '/api/notification-settings');
  const result = await user.api.patch('/api/notification-settings', {
    data: {
      version: prefs.version,
      changes: [{ scope: { type: 'upcoming', channel: 'toast' }, values: { mode: 'immediate' } }],
    },
  });
  expect(result.ok()).toBeTruthy();
  const ready = page.waitForResponse('**/api/notifications?limit=100&section=unread');
  await page.goto('/notifications');
  await (await ready).finished();
  await bell(page).focus();
  // Во время пересчёта на сервере старый платёж кратковременно пропадает из списка.
  await page.route(
    '**/api/notifications/summary',
    (route) => route.fulfill({ json: { unread: 0, important: 0, critical: 0, attention: 0, version: 0 } }),
    { times: 1 },
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(bell(page)).toHaveAccessibleName(/Непрочитанных 0/);
  for (let i = 1; i <= 4; i++) await plan('Ещё ' + i);
  await wait(5);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const toasts = page.locator('.inbox-toasts>div');
  await expect(toasts).toHaveCount(3);
  await expect(bell(page)).toBeFocused();
  await expect(toasts.last()).toContainText('Ещё уведомлений 2');
  await button(toasts.first(), 'Закрыть').click();
  expect((await cards()).items.filter((item) => !item.readAt)).toHaveLength(5);
});

test('Фильтр счёта и поиск ограничивают набор доступных карточек', async ({ page, user }) => {
  const { first } = await setup(user, 2);
  await page.goto('/notifications');
  const root = page.locator('.workspace-main .inbox');
  await root.locator('.inbox-filters summary').click();
  await root.getByRole('combobox', { name: 'Счёт', exact: true }).selectOption(first.accountId);
  const input = root.getByRole('searchbox');
  await input.fill('ПЛАТЁЖ 1');
  await expect(root.locator('article')).toHaveCount(1);
  await expect(root.locator('article')).toContainText('Платёж 1');
  await expect(input).toBeFocused();
});

test('17. Из карточки в конверт месяца и к нужной цели', async ({ page, user, portfolio }) => {
  const api = user.api;
  const { id } = portfolio;
  const account = await addAccount(api, id, { name: 'Резерв', base: 'SAVINGS', savings: true, balance: '3000' });
  const debit = await addAccount(api, id, { name: 'Карта', balance: '4000' });
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
  await addCategory(api, id, 'Покупки 17');
  const categoryId = (await getPortfolio(api, id)).categories.find((c) => c.name === 'Покупки 17').id;
  await apiPost(api, '/api/portfolios/' + id + '/goals', {
    name: 'Отпуск 17',
    targetAmount: '200000',
    targetDate: day,
    accountIds: [account.id],
    contributions: [],
  });
  await apiPost(api, '/api/portfolios/' + id + '/envelopes', {
    categoryId,
    month: day.slice(0, 7),
    amount: '100000',
  });
  const spend = (amount) =>
    addOperation(api, id, {
      name: 'Покупка',
      amount,
      accountId: debit.id,
      kind: 'EXPENSE',
      categoryId,
      date: day,
      done: true,
    });
  await spend('700');
  await page.goto('/settings/notifications');
  const panel = page.locator('.notify');
  for (const title of ['Цель достигнута', 'Достигнут порог бюджета', 'Бюджет превышен']) {
    await panel.getByLabel(title + ' · Центр', { exact: true }).selectOption('immediate');
  }
  await button(panel, 'Сохранить').click();
  await expect(panel.getByText('Настройки сохранены')).toBeVisible();
  const count = async (type) => (await apiGet(api, '/api/notifications?type=' + type)).total;
  await expect.poll(() => count('goalReached'), { timeout: 30000 }).toBe(1);
  expect(await count('budgetThreshold')).toBe(0);
  await spend('350');
  await expect.poll(() => count('budgetExceeded'), { timeout: 30000 }).toBe(1);
  expect(await count('budgetThreshold')).toBe(0);
  await page.goto('/notifications');
  const budget = page.locator('.inbox article').filter({ hasText: 'Покупки 17' });
  await expect(budget).toContainText('100%');
  await expect(budget).toContainText('Перерасход');
  await button(budget, 'Открыть источник').click();
  await expect(page.locator('.envelopes-list li').filter({ hasText: 'Покупки 17' })).toBeFocused();
  await page.goto('/notifications');
  await button(page.locator('.inbox article').filter({ hasText: 'Отпуск 17' }), 'Открыть источник').click();
  await expect(page.locator('.goal-card').filter({ hasText: 'Отпуск 17' })).toBeFocused();
});
