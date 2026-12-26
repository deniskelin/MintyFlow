import { apiGet, apiPost, button, expect, openSettingsSection, test } from './fixtures.mjs';

test('anonymous mortgage comparison includes purchases and resets without requests', async ({ page }) => {
  await Promise.all([page.waitForRequest('/api/telegram/config'), page.goto('/')]);
  const open = button(page, 'Посмотреть пример');
  await expect(open).toBeVisible();
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await open.click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Досрочное погашение').click();
  const comparison = dialog.getByRole('region', { name: 'Досрочное погашение' });
  await expect(comparison).toContainText('Не хватит 35 000 ₽');
  await expect(comparison).toContainText('Сократить срок');
  await expect(comparison).toContainText('Уменьшить платёж');
  await comparison.getByRole('textbox').fill('10000');
  await expect(comparison).toContainText('Минимальный остаток 5 000 ₽');
  await button(dialog, 'Купить за 20 000 ₽').click();
  await expect(dialog.getByRole('status')).toContainText('Не хватит 5 000 ₽');
  await expect(comparison).toContainText('Не хватит 15 000 ₽');
  await button(dialog, 'Сбросить пример').click();
  await expect(comparison).toBeHidden();
  await expect(dialog.getByRole('status')).toContainText('Минимальный остаток 15 000 ₽');
  await button(dialog, 'Досрочное погашение').click();
  await expect(comparison.getByRole('textbox')).toHaveValue('50 000');
  await page.keyboard.press('Escape');
  expect(requests).toEqual([]);
});

async function loanStep(page) {
  await page.goto('/');
  await openSettingsSection(page, 'Приложение и состояние системы');
  await button(page, 'Мастер настройки').click();
  await button(page, 'Настроить свои финансы').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Кредиты', { exact: true }).check();
  await button(dialog, 'Далее').click();
  await expect(dialog.getByText('Счета и остатки')).toBeVisible();
  await dialog.getByLabel('Начальный остаток, ₽').fill('10000');
  await button(dialog, 'Сохранить').click();
  await expect(dialog.getByText('Действующий кредит')).toBeVisible();
  return dialog;
}

test('skipping the credit step discards unfinished input', async ({ page, user }) => {
  const dialog = await loanStep(page);
  await dialog.getByLabel('Остаток долга, ₽').fill('12000');
  await button(dialog, 'Пропустить').click();
  await expect(dialog.getByRole('heading', { name: 'Первый прогноз', exact: true })).toBeVisible();
  const data = await apiGet(user.api, '/api/portfolios');
  expect(data.portfolios[0].accounts).toHaveLength(1);
  expect(data.intro.links.loan).toBeUndefined();
});

test('a balance alone does not invent repayments', async ({ page, user }) => {
  const dialog = await loanStep(page);
  await dialog.getByLabel('Остаток долга, ₽').fill('5000,10');
  await dialog.getByLabel('Рассчитать аннуитетные платежи').uncheck();
  await button(dialog, 'Сохранить').click();
  await expect(dialog.getByRole('heading', { name: 'Первый прогноз', exact: true })).toBeVisible();
  const data = await apiGet(user.api, '/api/portfolios');
  const p = data.portfolios[0];
  expect(p.accounts.find((a) => a.id === data.intro.links.loan).balance).toBe('-500010');
  const plan = await apiGet(user.api, '/api/portfolios/' + p.id + '/loans/' + data.intro.links.loan);
  expect(plan.rows).toEqual([]);
  expect(plan.history).toEqual([]);
});

test('quick credit creates the schedule and links it to the first forecast', async ({ page, user }) => {
  const dialog = await loanStep(page);
  const before = await apiGet(user.api, '/api/portfolios');
  const source = before.portfolios[0].accounts[0];
  const due = new Date(source.opening);
  due.setUTCDate(due.getUTCDate() + 2);
  const date = due.toISOString().slice(0, 10);
  await dialog.getByLabel('Остаток долга, ₽').fill('12000');
  const path = '/api/portfolios/' + before.portfolios[0].id + '/accounts';
  const create = (sourceId) =>
    user.api.post(path, {
      data: {
        introRevision: before.intro.revision,
        balance: '-1200000',
        opening: source.opening,
        typeId: before.portfolios[0].types.find((t) => t.base === 'LOAN').id,
        name: 'Кредит',
        introLoan: { sourceId, firstDue: date, months: 3 },
      },
    });
  expect((await create(before.portfolios[0].id)).status()).toBe(400);
  expect((await apiGet(user.api, '/api/portfolios')).portfolios[0].accounts).toHaveLength(1);
  await dialog.getByLabel('Ближайшая дата платежа').fill(date);
  await dialog.getByLabel('Осталось платежей, мес.').fill('3');
  await button(dialog, 'Проверить график').click();
  await expect(dialog.getByText('Предварительная оценка')).toBeVisible();
  await button(dialog, 'Сохранить').click();
  await expect(dialog.getByRole('heading', { name: 'Первый прогноз', exact: true })).toBeVisible();
  await expect(dialog.locator('.intro-forecast')).toContainText(/(2|6)\s000 ₽/);
  const data = await apiGet(user.api, '/api/portfolios');
  const p = data.portfolios[0];
  expect(p.accounts.find((a) => a.id === data.intro.links.loan)).toMatchObject({
    base: 'LOAN',
    balance: '-1200000',
  });
  const plan = await apiGet(user.api, '/api/portfolios/' + p.id + '/loans/' + data.intro.links.loan);
  expect((await create(source.id)).status()).toBe(409);
  expect((await apiGet(user.api, '/api/portfolios')).portfolios[0].accounts).toHaveLength(2);
  expect(plan.sourceId).toBe(source.id);
  expect(plan.rows).toHaveLength(3);
  expect(plan.rows[0]).toMatchObject({ due: date, principal: '400000', interest: '0' });
});
test('all five strategies recognize the rate entered in the wizard without changing the saved plan', async ({
  page,
  user,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const dialog = await loanStep(page);
  await dialog.getByLabel('Остаток долга, ₽').fill('1200');
  await dialog.getByLabel('Ближайшая дата платежа').fill('2027-01-12');
  await dialog.getByLabel('Осталось платежей, мес.').fill('4');
  await dialog.locator('input[name=annual]').fill('12,5');
  await button(dialog, 'Проверить график').click();
  await button(dialog, 'Сохранить').click();
  await expect(dialog.getByRole('heading', { name: 'Первый прогноз', exact: true })).toBeVisible();
  const { intro, portfolios } = await apiGet(user.api, '/api/portfolios');
  const root = '/api/portfolios/' + portfolios[0].id;
  const loan = intro.links.loan;
  const read = () => apiGet(user.api, root + '/loans/' + loan);
  const plan = await read();
  const review = await apiPost(user.api, root + '/debt-strategies/preview', {
    sourceId: plan.sourceId,
    date: '2026-12-12',
    amount: '30000',
    order: [loan],
  });
  expect(review.excluded).toEqual([]);
  expect(review.options).toHaveLength(5);
  for (const option of review.options) {
    expect(option.spent).toBe('30000');
    expect(option.debts[0]).toMatchObject({ id: loan, annual: 1250 });
  }
  expect(await read()).toEqual(plan);
});
