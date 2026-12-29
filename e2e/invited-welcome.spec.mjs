import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  addOperation,
  apiPost,
  button,
  expect,
  fill,
  getPortfolios,
  goToSection,
  telegramInitData,
  test,
} from './fixtures.mjs';

test('Telegram WebApp consumes a signed invitation once', async ({ browser, user, portfolio, monitorCsp }) => {
  const { token } = await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/invitations', { role: 'VIEWER' });
  const data = telegramInitData(
    { id: 700000000 + Math.floor(Math.random() * 99999999), first_name: 'Тест' },
    undefined,
    'invite_' + token,
  );
  const guest = await browser.newPage();
  try {
    await monitorCsp(guest.context());
    await guest.route('https://telegram.org/js/telegram-web-app.js', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: 'window.Telegram = { WebApp: { ready() { window.sdkReady = true; } } };',
      }),
    );
    await guest.goto('/#tgWebAppData=' + encodeURIComponent(data));
    await expect.poll(() => guest.evaluate(() => globalThis.sdkReady)).toBe(true);
    await button(guest, 'Создать аккаунт через Telegram').click();
    const card = guest.getByRole('region', { name: 'Вас пригласили в портфель' });
    await expect(card).toContainText('Наблюдатель');
    await expect(button(card, 'Открыть портфель')).toBeEnabled();
    await expect(button(guest, 'Принять приглашение')).toHaveCount(0);
    await guest.reload();
    await expect(guest.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
    await expect(guest).toHaveURL(new RegExp('/accounts/' + portfolio.id + '$'));
    await expect(card).toHaveCount(0);
    expect(await getPortfolios(guest.request)).toMatchObject([{ id: portfolio.id, role: 'VIEWER' }]);
  } finally {
    await guest.close();
  }
});

test('viewer skips the family overview and disables hints across sessions', async ({
  browser,
  user,
  portfolio,
}) => {
  const { token } = await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/invitations', { role: 'VIEWER' });
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await addOperation(user.api, portfolio.id, {
    kind: 'EXPENSE',
    name: 'Домашний интернет',
    amount: '890',
    date,
    accountId: portfolio.account('Зарплатный').id,
  });
  const email = uniqueEmail('viewer');
  const password = uniquePassword();
  const guest = await browser.newPage();
  try {
    await guest.goto(BASE_URL + '/#invite=' + token);
    await button(guest, 'Регистрация по приглашению').click();
    await fill(guest, 'email', email);
    await fill(guest, 'password', password);
    await button(guest, 'Создать аккаунт и принять приглашение').click();
    const card = guest.getByRole('region', { name: 'Вас пригласили в портфель' });
    for (const text of [
      'Семья',
      'Наблюдатель',
      'без права изменений',
      'Зарплатный',
      'Домашний интернет',
      '890 ₽',
      'Уведомления в Telegram выключены',
    ]) {
      await expect(card).toContainText(text);
    }
    await expect(button(card, 'Настроить уведомления')).toBeVisible();
    await expect(guest.getByRole('link', { name: 'Настройки портфеля', exact: true })).toHaveCount(0);
    await expect(button(guest, 'Добавить счёт')).toHaveCount(0);
    await expect(button(guest, 'Операция')).toHaveCount(0);
    await button(card, 'Пропустить').click();
    await expect(card).toHaveCount(0);
    expect(await getPortfolios(guest.request)).toMatchObject([{ id: portfolio.id, role: 'VIEWER' }]);
    const disable = button(guest, 'Отключить все подсказки');
    await expect(disable).toBeVisible();
    await goToSection(guest, 'Сводный обзор');
    await goToSection(guest, 'Портфели');
    await expect(disable).toHaveCount(0);
    await goToSection(guest, 'Прогноз');
    await disable.click();
    await expect(disable).toHaveCount(0);
  } finally {
    await guest.close();
  }
  const returning = await browser.newPage();
  try {
    await returning.goto('/');
    await fill(returning, 'email', email);
    await fill(returning, 'password', password);
    await button(returning, 'Войти').click();
    await goToSection(returning, 'Операции');
    await expect(returning.getByText('Настроить свои финансы')).toHaveCount(0);
    await expect(returning.getByText(/Вас пригласили в портфель/)).toHaveCount(0);
    await expect(button(returning, 'Отключить все подсказки')).toHaveCount(0);
    expect(await getPortfolios(returning.request)).toHaveLength(1);
  } finally {
    await returning.close();
  }
});

test('existing manager sees the granted rights and loses the overview after revocation', async ({
  user,
  browser,
  portfolio,
}) => {
  const { token } = await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/invitations', {
    role: 'MANAGER',
  });
  const guest = await browser.newPage({ extraHTTPHeaders: { origin: BASE_URL } });
  try {
    const { token: first } = await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/invitations', {
      role: 'VIEWER',
    });
    const { user: member } = await apiPost(guest.request, '/api/auth/register', {
      email: uniqueEmail('manager'),
      password: uniquePassword(),
      invite: first,
    });
    const path = '/api/portfolios/' + portfolio.id + '/members/' + member.id;
    await apiPost(user.api, path, { action: 'REVOKE' });
    await guest.goto(BASE_URL + '/#invite=' + token);
    await button(guest, 'Принять приглашение').click();
    const card = guest.getByRole('region', { name: 'Вас пригласили в портфель' });
    await expect(card).toContainText('Управляющий');
    await expect(card).toContainText('Можно изменять настройки');
    await expect(guest.getByRole('link', { name: 'Настройки портфеля', exact: true })).toBeVisible();
    await apiPost(user.api, path, { action: 'REVOKE' });
    await guest.reload();
    await expect(guest.getByText('Пока нет портфелей')).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test('journal switches tips with the active section and remembers dismissal', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  await expect(page.getByText(/В журнале можно отфильтровать/)).toBeVisible();
  await button(page, 'Скрыть подсказку').click();
  await goToSection(page, 'Прогноз');
  await expect(page.getByText(/В календаре выберите день/)).toBeVisible();
  await goToSection(page, 'Операции');
  await expect(button(page, 'Скрыть подсказку')).toHaveCount(0);
});
