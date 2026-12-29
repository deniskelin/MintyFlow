import { request as apiRequest } from '@playwright/test';
import { ADMIN, ADMIN_STATE, BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import { apiGet, apiPost, button, expect, goToSection, openSettingsSection, test } from './fixtures.mjs';

async function freshUser(browser) {
  const admin = await apiRequest.newContext({
    baseURL: BASE_URL,
    storageState: ADMIN_STATE,
    extraHTTPHeaders: { origin: BASE_URL },
  });
  const userApi = await apiRequest.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { origin: BASE_URL } });
  let opened = false;
  try {
    const state = await apiGet(admin, '/api/admin/users?page=1&limit=1');
    if (!state.registrationOpen) {
      await apiPost(admin, '/api/admin/registration', { open: true, password: ADMIN.password });
      opened = true;
    }
    const email = uniqueEmail('onboarding');
    const password = uniquePassword();
    await apiPost(userApi, '/api/auth/register', { email, password });
    const storage = await userApi.storageState();
    const context = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ru-RU',
      timezoneId: 'Europe/Moscow',
    });
    await context.addCookies(storage.cookies);
    const page = await context.newPage();
    return { context, page, email, password };
  } finally {
    if (opened) {
      await apiPost(admin, '/api/admin/registration', { open: false, password: ADMIN.password });
    }
    await userApi.dispose();
    await admin.dispose();
  }
}

test('new user sees welcome, can open the isolated demo and skip onboarding without repeat', async ({
  browser,
}) => {
  const { context, page } = await freshUser(browser);
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Добро пожаловать в MintyFlow', exact: true })).toBeVisible();
    await expect(button(page, 'Настроить свои финансы')).toBeVisible();
    await expect(button(page, 'Посмотреть на примере')).toBeVisible();
    await expect(button(page, 'Пропустить знакомство')).toBeVisible();

    await button(page, 'Посмотреть на примере').click();
    const demo = page.getByRole('dialog');
    await expect(demo.getByRole('heading', { name: 'Семья Орловых', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Добро пожаловать в MintyFlow', exact: true })).toBeVisible();
    expect((await apiGet(page.request, '/api/portfolios')).portfolios).toEqual([]);

    await button(page, 'Пропустить знакомство').click();
    await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Добро пожаловать в MintyFlow', exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Добро пожаловать в MintyFlow', exact: true })).toHaveCount(0);
    const data = await apiGet(page.request, '/api/portfolios');
    expect(data).toMatchObject({
      onboarded: true,
      intro: { status: 'skipped' },
      portfolios: [{ name: 'Личный' }],
    });
  } finally {
    await context.close();
  }
});

test('quick setup creates the personal portfolio, opens the forecast and starts the five-step tour', async ({
  browser,
}) => {
  const { context, page } = await freshUser(browser);
  try {
    await page.goto('/');
    await button(page, 'Настроить свои финансы').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Что для вас важно?', exact: true })).toBeVisible();
    await dialog.getByLabel('Планирование', { exact: true }).check();
    await button(dialog, 'Далее').click();
    await expect(dialog.getByRole('heading', { name: 'Счета и остатки', exact: true })).toBeVisible();
    await expect(dialog.getByText(/2 \/ 5/)).toBeVisible();
    await dialog.getByLabel('Начальный остаток, ₽').fill('1000');
    await button(dialog, 'Сохранить').click();
    await expect(dialog.getByRole('heading', { name: 'Регулярный доход', exact: true })).toBeVisible();
    await dialog.locator('[name=amount]').fill('500');
    await button(dialog, 'Сохранить').click();
    await expect(dialog.getByRole('heading', { name: 'Обязательный расход', exact: true })).toBeVisible();
    await dialog.locator('[name=amount]').fill('100');
    await button(dialog, 'Сохранить').click();
    await expect(dialog.getByRole('heading', { name: 'Первый прогноз', exact: true })).toBeVisible();
    await expect(dialog.locator('.intro-forecast')).toContainText('1 800');
    await button(dialog, 'Открыть календарь').click();
    await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();

    const workspace = await apiGet(page.request, '/api/portfolios');
    expect(workspace.portfolios).toHaveLength(1);
    expect(workspace.portfolios[0].name).toBe('Личный');
    expect(workspace.intro).toMatchObject({ status: 'finished', goals: ['planning'] });

    await goToSection(page, 'Сводный обзор');
    await expect(page.getByText(/Дальнейшие шаги/)).toBeVisible();
    await button(page, 'Пройти экскурсию').click();
    const card = page.locator('.tour-card');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await expect(card).toContainText('1 из 5');
    for (const title of ['Финансовый календарь', 'Счета', 'Добавление операции', 'Аналитика']) {
      await button(card, 'Далее').press('Enter');
      await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    await button(card, 'Готово').click();
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await apiGet(page.request, '/api/portfolios')).intro?.tour).toBe('completed');
    await page.reload();
    await expect(page.locator('.tour-card')).toHaveCount(0);

    await openSettingsSection(page, 'Приложение и состояние системы');
    await button(page, 'Экскурсия по приложению').click();
    await expect(page.locator('.tour-card')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.tour-card')).toHaveCount(0);
    await expect.poll(async () => (await apiGet(page.request, '/api/portfolios')).intro?.tour).toBe('skipped');
  } finally {
    await context.close();
  }
});

test('settings toggles and resets contextual hints, new section hints appear once', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Операции');
  await expect(page.locator('.context-hint')).toContainText('В журнале можно отфильтровать');
  await button(page, 'Скрыть подсказку').click();
  await expect
    .poll(async () => (await apiGet(user.api, '/api/portfolios')).seenHints ?? [])
    .toContain('operations');

  await openSettingsSection(page, 'Приложение и состояние системы');
  const toggle = page.locator('.settings-onboarding-hints input[type=checkbox]');
  await expect(toggle).toBeEnabled();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect.poll(async () => (await apiGet(user.api, '/api/portfolios')).seenHints ?? []).toContain('disabled');
  await expect(page.locator('.settings-onboarding')).toContainText('Выключены');
  await page.getByRole('link', { name: 'MintyFlow — на главную', exact: true }).click();
  await expect(page).toHaveURL('/');
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.context-hint')).toHaveCount(0);

  await openSettingsSection(page, 'Приложение и состояние системы');
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect
    .poll(async () => (await apiGet(user.api, '/api/portfolios')).seenHints ?? [])
    .not.toContain('disabled');
  await button(page, 'Сбросить просмотренные подсказки').click();
  await expect(page.getByText('Просмотренные подсказки сброшены.')).toBeVisible();
  await expect.poll(async () => (await apiGet(user.api, '/api/portfolios')).seenHints ?? []).toEqual([]);
  await page.getByRole('link', { name: 'MintyFlow — на главную', exact: true }).click();
  await expect(page).toHaveURL('/');
  await goToSection(page, 'Операции');
  await expect(page.locator('.context-hint')).toContainText('В журнале можно отфильтровать');
  await button(page, 'Скрыть подсказку').click();

  await goToSection(page, 'Портфели');
  await expect(page.getByRole('heading', { name: 'Портфели', exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', { name: /Семья/ }).click();
  await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
  await page.locator('#tab-credits').click();
  await expect(page.locator('.context-hint')).toContainText('построить график платежей');
  await button(page, 'Скрыть подсказку').click();
  await page.locator('#tab-budget').click();
  await page.locator('.portfolio-toc a[href="#portfolio-envelopes"]').click();
  await expect(page.locator('.context-hint')).toContainText('Бюджеты-конверты ограничивают');
  await button(page, 'Скрыть подсказку').click();
  await page.locator('.portfolio-toc a[href="#portfolio-goals"]').click();
  await expect(page.locator('.context-hint')).toContainText('Цель накоплений помогает');
  await button(page, 'Скрыть подсказку').click();
  await button(page, 'Участники').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.context-hint')).toContainText('В семейном портфеле можно пригласить');
});
