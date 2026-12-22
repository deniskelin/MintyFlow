import {
  goToSection,
  button,
  createPortfolio,
  expect,
  openJournalTools,
  fill,
  fillDate,
  pickAsOf,
  standardPortfolio,
  test,
} from './fixtures.mjs';

test('creates accounts, available credit and savings rules', async ({ page, user }) => {
  await createPortfolio(user.api, { name: 'Семья', minimum: '5000.50' });
  await page.goto('/');
  await goToSection(page, 'Счета');
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();

  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.as-of .period-trigger-text').filter({ visible: true }).last()).toHaveText(
    '12.12.2026',
  );
  await button(page, 'Добавить счёт').click();
  await fill(page, 'name', 'Зарплатный');
  await fillDate(page, 'opening', '2026-01-01');
  await fill(page, 'balance', '300000');
  await button(page, 'Сохранить').click();
  await expect(page.locator('.metrics strong').first()).toHaveText('300 000 ₽');
  await button(page, 'Добавить счёт').click();
  await fill(page, 'name', 'Кредитка 1');
  await page.locator('select[name=typeId]').selectOption({ label: 'Кредитный' });
  await fill(page, 'balance', '-260000');
  await fill(page, 'limit', '500000');
  await page.locator('dialog[open]').locator('summary').filter({ hasText: 'Правила учёта' }).click();
  await page.locator('select[name=free]').selectOption('true');
  await page.locator('select[name=creditMode]').selectOption('LIMIT');
  await button(page, 'Сохранить').click();
  await expect(page.locator('.metrics strong').last()).toHaveText('40 000 ₽');
  await expect(page.locator('.summary')).toContainText('540 000 ₽');
  await expect(page.locator('.summary')).toContainText('240 000 ₽');
  await button(page, 'Типы счетов').click();
  await button(page, 'Создать тип').click();
  await fill(page, 'name', 'Резерв');
  await page.locator('select[name=typeId]').selectOption({ label: 'Накопительный' });
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('button', { name: /Резерв/ })).toBeVisible();
  await button(page, 'Дебетовый').click();
  await fillDate(page, 'since', '2026-07-01');
  await page.locator('dialog[open]').locator('summary').filter({ hasText: 'Правила учёта' }).click();
  await page.locator('select[name=savings]').selectOption('true');
  await button(page, 'Сохранить').click();
  const savings = page.locator('.metrics strong').nth(1);
  await expect(savings).toHaveText('300 000 ₽');
  await pickAsOf(page, '2026-06-30');
  await expect(savings).toHaveText('0 ₽');
  await pickAsOf(page, '2026-07-01');
  await expect(savings).toHaveText('300 000 ₽');
  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.summary')).toContainText('540 000 ₽');
  await button(page, 'Типы счетов').click();
});

test('archives and restores a category', async ({ page, user }) => {
  await standardPortfolio(user.api, { categories: [] });
  await page.goto('/');
  await goToSection(page, 'Счета');
  await button(page, 'Добавить категорию').click();
  await fill(page, 'name', 'Дача');
  await button(page, 'Сохранить').click();
  await button(page, 'Дача').click();
  await button(page, 'В архив').click();
  await expect(button(page, 'Архив категорий (1)')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор' })).toBeVisible();
  await goToSection(page, 'Счета');
  await button(page, 'Архив категорий (1)').click();
  await button(page, 'Дача').click();
  await button(page, 'Восстановить').click();
  await expect(button(page, 'Архив категорий (1)')).toHaveCount(0);
  await expect(button(page, 'Дача')).toBeVisible();
  expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/phone.png', fullPage: true });
});

test('reconciles, inspects authorship, restores and archives a zero balance account', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await pickAsOf(page, '2026-12-12');
  await button(page, 'Добавить счёт').click();
  await fill(page, 'name', 'Сверка');
  await fill(page, 'balance', '103450');
  await fillDate(page, 'opening', '2026-01-01');
  await button(page, 'Сохранить').click();
  const account = page.locator('button.account-row').filter({ hasText: 'Сверка' });
  await account.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Сверить остаток').click();
  await fill(page, 'actualBalance', '100000');
  await fill(page, 'comment', 'Выписка');
  await expect(page.getByRole('dialog')).toContainText('−3 450 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/reconcile.png' });
  await button(page, 'Внести корректировку').click();
  await expect(account).toContainText('100 000 ₽');
  await goToSection(page, 'Операции');
  const adjustment = page.locator('.ledger-row').filter({ hasText: 'Корректировка баланса' });
  await expect(adjustment).toContainText('−3 450 ₽');
  await openJournalTools(page);
  await button(page, 'История операций').click();
  const history = page.locator('.history-item').filter({ hasText: 'Корректировка баланса' });
  await history.locator('summary').click();
  await expect(history.locator('summary')).toContainText('−3 450 ₽');
  await expect(history).toContainText(user.email);
  await expect(history).toContainText('Выписка');
  await history.locator('input').check();
  await button(page, 'В корзину (1)').click();
  await button(page, 'Подтвердить').click();
  await expect(adjustment).toHaveCount(0);
  await openJournalTools(page);
  await button(page, 'История операций').click();
  await button(page, 'Корзина').click();
  await history.locator('summary').click();
  await history.locator('input').check();
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/history.png' });
  await button(page, 'Восстановить (1)').click();
  await button(page, 'Подтвердить').click();
  await expect(adjustment).toHaveCount(1);
  await goToSection(page, 'Счета');
  await account.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Сверить остаток').click();
  await fill(page, 'actualBalance', '0');
  await button(page, 'Внести корректировку').click();
  await expect(account.locator('strong')).toHaveText('0 ₽');
  await account.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Архивировать счёт').click();
  await button(page, 'Подтвердить').click();
  await expect(account).toContainText('В архиве');
  await account.click();
  await button(page, 'Подтвердить').click();
  await expect(account).not.toContainText('В архиве');
});
