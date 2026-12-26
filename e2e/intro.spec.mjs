import { apiGet, apiPost, button, expect, openSettingsSection, test } from './fixtures.mjs';

const workspace = (api) => apiGet(api, '/api/portfolios');
const click = (page, text) => button(page, text).click();
async function launch(page) {
  await page.goto('/');
  await openSettingsSection(page, 'Приложение и состояние системы');
  await click(page, 'Мастер знакомства');
  await click(page, 'Настроить свои финансы');
}
const step = (page, text) =>
  expect(page.getByRole('dialog').getByRole('heading', { name: text, exact: true })).toBeVisible();

test('continues across devices, saves real balances and series, finishes and hides suggestions', async ({
  page,
  user,
  browser,
}) => {
  await launch(page);
  await page.getByLabel('Планирование', { exact: true }).check();
  await page.getByLabel('Накопления', { exact: true }).check();
  await click(page, 'Далее');
  await step(page, 'Выберите портфель');
  await click(page, 'Далее');
  await step(page, 'Счета и остатки');
  await page.getByLabel('Начальный остаток, ₽').fill('1000');
  await click(page, 'Сохранить');
  await step(page, 'Регулярный доход');
  const before = await workspace(user.api);
  const p = before.portfolios[0];
  expect(p.accounts[0].balance).toBe('100000');
  await page.getByRole('dialog').locator('[name=amount]').fill('500');
  await click(page, 'Сохранить');
  await step(page, 'Обязательный расход');
  const repeated = await user.api.post('/api/portfolios/' + p.id + '/series', {
    data: {
      name: 'Зарплата',
      kind: 'INCOME',
      accountId: p.accounts[0].id,
      amount: '50000',
      schedule: { unit: 'MONTH', start: p.accounts[0].opening },
      introRevision: before.intro.revision,
    },
  });
  expect(repeated.status()).toBe(409);
  const device = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    await device.addCookies(user.cookies);
    const other = await device.newPage();
    await other.goto('/');
    await expect(other.getByText(/Вы остановились/)).toBeVisible();
    await click(other, 'Продолжить настройку');
    await step(other, 'Обязательный расход');
    await click(other, 'Завершить позже');
    await expect(button(other, 'Продолжить настройку')).toBeVisible();
    await other.reload();
    await expect(button(other, 'Продолжить настройку')).toBeVisible();
    await expect(other.getByRole('dialog')).toHaveCount(0);
    await click(other, 'Продолжить настройку');
    await other.getByRole('dialog').locator('[name=amount]').fill('100');
    await click(other, 'Сохранить');
    await step(other, 'Первый прогноз');
    await expect(other.getByRole('dialog').locator('strong')).toContainText('1 800');
    await click(other, 'Завершить');
    await expect(other.getByText(/Дальнейшие шаги/)).toBeVisible();
    await expect(button(other, '○ Поставить цель накоплений')).toBeVisible();
    await expect(
      other.locator('.home-links').getByRole('button', { name: 'Цели накоплений', exact: true }),
    ).toBeVisible();
    await other.getByText(/Дальнейшие шаги/).click();
    await expect(button(other, 'Скрыть навсегда')).toBeHidden();
    await other.getByText(/Дальнейшие шаги/).click();
    await click(other, 'Скрыть навсегда');
    await expect(other.getByText(/Дальнейшие шаги/)).toHaveCount(0);
  } finally {
    await device.close();
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор' })).toBeVisible();
  await expect(page.getByText(/Дальнейшие шаги/)).toHaveCount(0);
  const after = await workspace(user.api);
  expect(after.portfolios).toHaveLength(1);
  expect(after.portfolios[0].series).toHaveLength(2);
  expect(after.intro.links.income).toBeTruthy();
  expect(after.intro.hidden).toBe(true);
  await launch(page);
  await click(page, 'Далее');
  await step(page, 'Выберите портфель');
  await click(page, 'Далее');
  for (const name of ['Счета и остатки', 'Регулярный доход', 'Обязательный расход']) {
    await step(page, name);
    await click(page, 'Оставить как есть');
  }
  await click(page, 'Пропустить знакомство');
  await expect(button(page, 'Продолжить настройку')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const final = await workspace(user.api);
  expect(final.intro.status).toBe('skipped');
  expect(final.portfolios[0].series).toHaveLength(2);
  expect(final.portfolios[0].accounts).toHaveLength(1);
});

test('existing user can skip every optional step and restart with just credit', async ({
  page,
  user,
  portfolio,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Финансовый обзор' })).toBeVisible();
  await expect(button(page, 'Продолжить настройку')).toHaveCount(0);
  await launch(page);
  await click(page, 'Пропустить');
  await step(page, 'Выберите портфель');
  await click(page, 'Далее');
  for (const name of ['Счета и остатки', 'Регулярный доход', 'Обязательный расход', 'Действующий кредит']) {
    await step(page, name);
    await click(page, 'Пропустить');
  }
  await step(page, 'Первый прогноз');
  await click(page, 'Завершить позже');
  await click(page, 'Начать заново');
  await page.getByLabel('Кредиты', { exact: true }).check();
  await click(page, 'Далее');
  await step(page, 'Выберите портфель');
  await click(page, 'Далее');
  await step(page, 'Счета и остатки');
  await click(page, 'Пропустить');
  await step(page, 'Действующий кредит');
  await click(page, 'Пропустить');
  await step(page, 'Первый прогноз');
  await click(page, 'Завершить');
  await expect(page.getByText(/Дальнейшие шаги/)).toBeVisible();
  const data = await workspace(user.api);
  expect(data.intro.goals).toEqual(['loans']);
  await expect(
    page.locator('.home-links').getByRole('button', { name: 'Кредиты и долги', exact: true }),
  ).toBeVisible();
  expect(data.portfolios.map((p) => p.id)).toEqual([portfolio.id]);
  expect(data.portfolios[0].accounts).toHaveLength(2);
  await apiPost(user.api, '/api/portfolios/skip');
  expect((await workspace(user.api)).portfolios).toHaveLength(1);
});

test('family setup can be closed and resumed before a portfolio exists', async ({ page, user }) => {
  await launch(page);
  await page.getByLabel('Семейный бюджет', { exact: true }).check();
  await click(page, 'Далее');
  await step(page, 'Выберите портфель');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Продолжить настройку')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Вы остановились/)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await click(page, 'Продолжить настройку');
  await expect(page.getByRole('dialog').locator('[name=type]')).toHaveValue('family');
  await click(page, 'Далее');
  await step(page, 'Счета и остатки');
  await click(page, 'Пропустить знакомство');
  await expect(page.getByRole('heading', { name: 'Финансовый обзор' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор' })).toBeVisible();
  await expect(button(page, 'Продолжить настройку')).toHaveCount(0);
  expect((await workspace(user.api)).portfolios.map((p) => p.name)).toEqual(['Семья']);
});
