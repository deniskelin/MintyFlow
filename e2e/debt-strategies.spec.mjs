import {
  addAccount,
  addOperation,
  apiGet,
  apiPost,
  button,
  expect,
  openPortfolioAccounts,
  test,
} from './fixtures.mjs';

async function setup(api, portfolio) {
  const sourceId = portfolio.account('Зарплатный').id;
  const root = '/api/portfolios/' + portfolio.id;
  async function loan(name, amount, annual, interest) {
    const { id } = await addAccount(api, portfolio.id, { name, base: 'LOAN', balance: '-' + amount });
    const path = root + '/loans/' + id;
    const terms = {
      mode: 'quick',
      method: 'DIFFERENTIAL',
      annual,
      basis: '360',
      weekend: 'KEEP',
      rounding: 'HALF_UP',
      start: '2026-12-12',
      amount,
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
      rows: interest.map((value, i) => ({
        due: '2027-0' + (i + 1) + '-12',
        principal: String(Number(amount) * 25),
        interest: value,
        fee: '0',
      })),
    };
    const { token } = await apiPost(api, path + '/preview', proposal);
    await apiPost(api, path + '/apply', { ...proposal, token });
    return { id, read: () => apiGet(api, path) };
  }
  const large = await loan('Большой', '1200', '12', ['1240', '930', '560', '310']);
  const small = await loan('Маленький', '600', '0', ['0', '0', '0', '0']);
  const input = { sourceId, date: '2026-12-12', amount: '70000', order: [small.id, large.id] };
  const path = root + '/debt-strategies';
  return { large, small, input, path, preview: () => apiPost(api, path + '/preview', input) };
}

test('five strategies compare the same cash budget and revalidate before replacing both schedules', async ({
  user,
  portfolio,
  page,
}) => {
  const { large, small, preview, input, path } = await setup(user.api, portfolio);
  const review = await preview();
  expect(review.searched).toBe(2);
  expect(review.excluded).toContainEqual({ name: 'Кредитка 1', reason: 'card' });
  expect(review.before.overpayment).toBe('3040');
  expect(review.through).toBe('2029-12-31');
  const later = await apiPost(user.api, path + '/preview', { ...input, date: '2026-12-15' });
  expect(later.options[0].debts[0].interest).toBe('120');
  expect(later.options[0].spent).toBe(input.amount);
  expect(
    (
      await user.api.post(path + '/apply', {
        data: { ...input, amount: '1', strategy: 'small', token: review.token },
      })
    ).status(),
  ).toBe(409);
  expect(review.options.map((o) => o.strategy)).toEqual(['rate', 'small', 'relief', 'minimum', 'manual']);
  const [rate, snow, relief, minimum, manual] = review.options;
  expect(rate.debts[0].id).toBe(large.id);
  expect(snow.debts[0].id).toBe(small.id);
  expect(manual.debts).toEqual(snow.debts);
  expect(relief.debts[0].id).toBe(large.id);
  expect(Number(minimum.overpayment)).toBeLessThan(Number(snow.overpayment));
  expect(minimum.overpayment).toBe(rate.overpayment);
  expect(review.options.every((o) => o.spent === '70000' && o.reachable)).toBeTruthy();
  expect(BigInt(review.before.free) - BigInt(rate.free)).toBe(70000n);
  expect(rate.savings).toBe(review.before.savings);
  expect(rate.end).toBe('2027-04-12');
  expect(rate.payments).toBeLessThan(review.before.payments);
  expect((await user.api.post(path + '/apply', { data: { ...input, strategy: 'rate' } })).status()).toBe(400);
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-credits').click();
  await button(page, 'Сравнить стратегии погашения').click();
  await page.getByLabel('Разовый бюджет с процентами, ₽').fill('700');
  await page.getByLabel('Списать со счёта').selectOption(input.sourceId);
  await page.getByRole('button', { name: 'Выше', exact: true }).last().click();
  await button(page, 'Рассчитать стратегии').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio')).toHaveCount(5);
  await dialog.getByRole('radio', { name: 'Ручная очередь' }).check();
  await expect(dialog).toContainText('1. Маленький');
  await dialog.getByRole('radio', { name: 'Малый долг' }).check();
  await expect(dialog).toContainText('Проверено очередей');
  expect((await small.read()).revision).toBe(1);
  await addAccount(user.api, portfolio.id, { name: 'Резерв', base: 'CASH', balance: '100' });
  const confirm = button(page, 'Подтвердить изменение графиков');
  await confirm.click();
  await expect(dialog.getByRole('alert')).toContainText('Сравнение обновлено');
  await expect(dialog.getByRole('radio')).toHaveCount(5);
  expect((await large.read()).revision).toBe(1);
  expect((await small.read()).revision).toBe(1);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect((await small.read()).rows.map((r) => r.principal)).toEqual(['60000']);
  expect((await large.read()).revision).toBe(2);
  expect(
    (await user.api.post(path + '/apply', { data: { ...input, strategy: 'small', token: review.token } })).status(),
  ).toBe(409);
});

test('mandatory expenses below the portfolio threshold block confirmation', async ({ user, portfolio }) => {
  const { preview, large, input, path } = await setup(user.api, portfolio);
  const first = await preview();
  const amount = String((Number(first.before.low) - Number(first.minimum) + 10000) / 100);
  await addOperation(user.api, portfolio.id, {
    name: 'Аренда',
    amount,
    kind: 'EXPENSE',
    date: '2027-05-01',
    categoryId: portfolio.category('Продукты').id,
    done: false,
  });
  const review = await preview();
  expect(
    review.options.every(
      (o) => !o.reachable && o.gaps.includes('2027-05-01') && BigInt(o.low) < BigInt(review.minimum),
    ),
  ).toBeTruthy();
  expect(
    (await user.api.post(path + '/apply', { data: { ...input, strategy: 'rate', token: review.token } })).status(),
  ).toBe(400);
  expect((await large.read()).revision).toBe(1);
});

test('source shortfall blocks a plan even above the threshold and a manual debt is preserved', async ({
  user,
  portfolio,
}) => {
  const { path, input, large } = await setup(user.api, portfolio);
  await addAccount(user.api, portfolio.id, { name: 'Без срока', base: 'LOAN', balance: '-100' });
  const source = await addAccount(user.api, portfolio.id, { name: 'Наличные', base: 'CASH', balance: '10' });
  const review = await apiPost(user.api, path + '/preview', { ...input, sourceId: source.id });
  expect(review.excluded).toContainEqual({ name: 'Без срока', reason: 'missing' });
  expect(
    review.options.every(
      (o) => !o.reachable && o.gaps.includes(input.date) && BigInt(o.low) > BigInt(review.minimum),
    ),
  ).toBeTruthy();
  expect((await large.read()).revision).toBe(1);
});
