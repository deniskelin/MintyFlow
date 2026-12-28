import { request } from '@playwright/test';
import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  addAccount,
  apiGet,
  apiPost,
  button,
  expect,
  goToSection,
  fill,
  openJournalTools,
  openSettingsSection,
  setDeviceInfo,
  setDevicePin,
  test,
} from './fixtures.mjs';

async function openPortfolio(page, name = 'Семья') {
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Счета', exact: true })).toBeVisible();
  await page
    .getByRole('list', { name: 'Доступные портфели' })
    .getByRole('link', { name: new RegExp(name) })
    .click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function setup({ user, portfolio, page, context, invited = false }, payment = false) {
  const loan = await addAccount(user.api, portfolio.id, { name: 'Заём', base: 'LOAN', balance: '-1200' });
  const path = '/api/portfolios/' + portfolio.id + '/loans/' + loan.id;
  const sourceId = portfolio.account('Зарплатный').id;
  const terms = {
    mode: 'quick',
    method: 'DIFFERENTIAL',
    annual: '12',
    basis: '360',
    weekend: 'KEEP',
    rounding: 'HALF_UP',
    start: '2026-12-12',
    amount: '1200',
    firstDue: '2027-01-12',
    months: '4',
    payment: '',
    original: '',
    issued: '',
    history: '',
    rates: '',
  };
  const proposal = {
    sourceId,
    revision: 0,
    terms,
    reason: 'График',
    rows: [1, 2, 3, 4].map((i) => ({
      due: '2027-0' + i + '-12',
      principal: '30000',
      interest: ['1240', '930', '560', '310'][i - 1],
      fee: '0',
    })),
  };
  if (payment) proposal.rows[0].due = '2026-12-16';
  const { token } = await apiPost(user.api, path + '/preview', proposal);
  await apiPost(user.api, path + '/apply', { ...proposal, token });
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));

  const pin = '012345';
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  if (invited) {
    const welcome = page.getByRole('region', { name: 'Вас пригласили в портфель' });
    await expect(welcome).toContainText('Управляющий');
    await button(welcome, 'Открыть портфель').click();
    await expect(welcome).toHaveCount(0);
  } else {
    await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  }
  await openSettingsSection(page, 'Устройства и действия');
  await setDeviceInfo(page, user, { name: 'Офлайн-тест' });
  await setDevicePin(page, user, pin);

  await openSettingsSection(page, 'Устройства и действия');
  await button(page, 'Включить офлайн-режим').click();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status').filter({ hasText: 'Офлайн-режим включён' })).toBeVisible();
  await button(page, 'Вернуться в рабочее пространство').click();
  await expect(page).toHaveURL('/');
  await openPortfolio(page);
  await page.locator('#tab-credits').click();
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await fill(page, 'pin', pin);
  await button(page, 'Открыть офлайн-данные').click();
  await openPortfolio(page);
  await page.locator('#tab-credits').click();
  return { path, proposal };
}

test('encrypted loan schedule, calculator and prepayment work offline without committing changes', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  const card = portfolio.account('Кредитка 1');
  await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/credit/' + card.id, {
    revision: card.creditRevision,
    planning: 'ONLY',
    mode: 'EACH',
    start: card.opening,
    eligible: ['WITHDRAW'],
    cap: '10000000',
    reset: '2026-12-12',
    used: '5000000',
    interestLimit: 'LINKED',
  });
  const { path } = await setup({ page, context, user, portfolio });
  await page.locator('.cards').first().getByText('Действия', { exact: true }).click();
  await expect(button(page, 'Сверить с банком')).toBeDisabled();
  await button(page, 'График платежей').click();
  await expect(page.locator('.loan-plan')).toContainText('Последняя синхронизация');
  await expect(button(page, 'Изменить договор')).toHaveCount(0);
  await page.getByText('Все платежи · 4').click();
  await expect(page.locator('.loan-plan')).toContainText('12.01.2027');
  await button(page, 'Условия и калькулятор').click();
  await expect(page.getByLabel('Ставка, % годовых')).toHaveValue('12');
  await page.getByLabel('Остаток долга, ₽').fill('2400');
  await button(page, 'Проверить график').click();
  await expect(page.getByLabel('Проверка графика')).toContainText('Платежей 4');
  await expect(button(page, 'Посмотреть изменения')).toHaveCount(0);
  await button(page, 'Отмена').click();
  await button(page, 'Досрочное погашение').click();
  await page.getByLabel('В основной долг, ₽').fill('600');
  await button(page, 'Сравнить варианты').click();
  await expect(page.locator('.loan-prepayment')).toContainText('155,60');
  await expect(button(page, 'Подтвердить и добавить в план')).toHaveCount(0);
  await context.setOffline(false);
  expect((await apiGet(context.request, path)).revision).toBe(1);
});

async function pay(page) {
  await goToSection(page, 'Операции');
  await openJournalTools(page);
  await expect(button(page, 'Выбрать планы')).toBeDisabled();
  await page.locator('.ledger-row').filter({ hasText: 'Погашение кредита' }).first().click();
  await page.getByLabel('Внесено всего, ₽').fill('100');
  const manual = page.getByLabel('Уточнить распределение вручную');
  await manual.check();
  await fill(page, 'interestPart', '100');
  await button(page, 'Подтвердить выполнение').click();
  await expect(page.getByRole('dialog')).toContainText('Проверьте заполненные поля');
  await expect(button(page, 'Центр синхронизации')).toHaveCount(0);
  await manual.uncheck();
  await button(page, 'Подтвердить выполнение').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Центр синхронизации')).toContainText('1');
}

async function offlineRecords(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const open = indexedDB.open('mintyflow-offline');
      open.onsuccess = () => resolve(open.result);
    });
    const result = await Promise.all(
      ['snapshots', 'outbox'].map(
        (store) =>
          new Promise((resolve) => {
            const read = db.transaction(store).objectStore(store).get('current');
            read.onsuccess = () => resolve(read.result);
          }),
      ),
    );
    db.close();
    return result;
  });
}

test('forgetting a trusted device wipes its pending payment and snapshot on reconnect', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  const { path } = await setup({ page, user, portfolio, context }, true);
  await pay(page);
  const remote = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { origin: BASE_URL } });
  try {
    await apiPost(remote, '/api/auth/login', { email: user.email, password: user.password });
    const { devices } = await apiGet(remote, '/api/auth/devices');
    const device = devices.find((item) => item.deviceName === 'Офлайн-тест');
    expect(device).toBeDefined();
    await apiPost(remote, '/api/auth/devices/revoke', { id: device.id });
    await context.setOffline(false);
    await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await expect.poll(() => offlineRecords(page)).toEqual([undefined, undefined]);
    expect((await apiGet(remote, path)).rows[0].locked).toBe(false);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Нет подключения к серверу');
  } finally {
    await remote.dispose();
  }
});

test('partial loan payment survives unlock and duplicate delivery', async ({ page, user, portfolio, context }) => {
  await setup({ page, user, portfolio, context }, true);
  await pay(page);
  const records = await offlineRecords(page);
  for (const record of records) {
    expect(record).toMatchObject({
      data: expect.any(String),
      iv: expect.any(String),
      wrappedKey: expect.any(String),
    });
    expect(JSON.stringify(record)).not.toMatch(/Заём|DIFFERENTIAL|LOAN_PAYMENT|loanRevision|transfers/);
  }
  await page.reload();
  await fill(page, 'pin', '012345');
  await button(page, 'Открыть офлайн-данные').click();
  await openPortfolio(page);
  await page.locator('#tab-credits').click();
  await expect(page.locator('article').filter({ hasText: 'Заём' }).first()).toContainText(/1\s?112,40/);
  const responses = [];
  const keys = [];
  await page.route('**/api/portfolios/transfers/*/confirm', async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    const response = await route.fetch();
    responses.push(response.status());
    if (responses.length === 1) return route.abort('connectionreset');
    await route.fulfill({ response });
  });
  await context.setOffline(false);
  await expect.poll(() => responses.length).toBeGreaterThan(0);
  await expect.poll(() => responses, { timeout: 20000 }).toEqual([204, 204]);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expect(button(page, 'Центр синхронизации')).toHaveCount(0);
  const data = await apiGet(context.request, '/api/portfolios?date=2026-12-16&today=2026-12-16');
  const actual = data.portfolios
    .find((p) => p.id === portfolio.id)
    .rows.filter((r) => r.transfer === 'LOAN_PAYMENT' && r.actual);
  expect(actual.map((r) => r.paid)).toEqual(['10000']);
});

test('a change to contract priority alone requires an explicit comparison', async ({
  page,
  user,
  portfolio,
  context,
}) => {
  const { path, proposal } = await setup({ page, user, portfolio, context }, true);
  await pay(page);
  const update = { ...proposal, revision: 1, terms: { ...proposal.terms, priority: 'PRINCIPAL' } };
  const post = async (suffix, data) => {
    const response = await context.request.post(path + suffix, { data, headers: { origin: BASE_URL } });
    expect(response.ok()).toBeTruthy();
    return response;
  };
  const { token } = await (await post('/preview', update)).json();
  await post('/apply', { ...update, token });
  await context.setOffline(false);
  await expect(button(page, 'Центр синхронизации')).toContainText('Конфликт');
  await button(page, 'Центр синхронизации').click();
  const panel = page.locator('.offline-command');
  await expect(panel).toContainText('Моё действие');
  await expect(panel).toContainText('Версия 2');
  await expect(button(panel, 'Повторить')).toHaveCount(0);
  await button(panel, 'Удалить').click();
  await expect(panel).toHaveCount(0);
  expect((await apiGet(context.request, path)).rows[0].locked).toBe(false);
});

for (const action of ['VIEWER', 'REVOKE']) {
  test(`loss of write access (${action}) removes the payment and tells the user to reconcile`, async ({
    page,
    user,
    portfolio,
    context,
  }) => {
    const manager = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { origin: BASE_URL } });
    try {
      const { token } = await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/invitations', {
        role: 'MANAGER',
      });
      const password = uniquePassword();
      const registered = await apiPost(manager, '/api/auth/register', {
        email: uniqueEmail('loan-manager'),
        password,
        invite: token,
      });
      await context.clearCookies();
      await context.addCookies((await manager.storageState()).cookies);
      const { path } = await setup(
        { page, user: { api: user.api, password }, portfolio, context, invited: true },
        true,
      );
      await pay(page);
      await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/members/' + registered.user.id, {
        action,
      });
      const sent = [];
      page.on('request', (req) => {
        if (req.url().endsWith('/confirm')) sent.push(req.url());
      });
      await context.setOffline(false);
      await expect(page.getByText(/Сверьте платежи с сервером/)).toBeVisible();
      expect(sent).toEqual([]);
      expect((await apiGet(user.api, path)).rows[0].locked).toBe(false);
      await context.setOffline(true);
      await page.reload();
      await fill(page, 'pin', '012345');
      await button(page, 'Открыть офлайн-данные').click();
      await expect(page.locator('.offline-banner')).toBeVisible();
      await expect(button(page, 'Центр синхронизации')).toHaveCount(0);
      await expect(page.getByText('Семья', { exact: true })).toHaveCount(0);
    } finally {
      await manager.dispose();
    }
  });
}
