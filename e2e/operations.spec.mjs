import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  addOperation,
  apiPost,
  confirmOperation,
  createPortfolio,
  goToSection,
  button,
  expect,
  fill,
  fillDate,
  openJournalTools,
  openPortfolioAccounts,
  openPortfolioById,
  pickAsOf,
  seedSalaryHistory,
  test,
} from './fixtures.mjs';

test('plans without an account, confirms a different amount and filters operations', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  const add = page.locator('.ledger .add-op');
  await add.click();
  await button(page, 'Доход').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Зарплата');
  await fill(page, 'amount', '160000');
  await fillDate(page, 'date', '2026-12-10');
  await button(page, 'Сохранить').click();
  const salary = page.locator('.ledger-row').filter({ hasText: 'Зарплата' });
  await salary.click();
  await fill(page, 'amount', '145000');
  await fillDate(page, 'date', '2026-12-11');
  await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await button(page, 'Подтвердить выполнение').click();
  await expect(salary).toContainText('145 000 ₽');
  await salary.click();
  await expect(page.getByRole('dialog')).toContainText('160 000 ₽');
  await button(page, 'Закрыть').click();
  await add.click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Еда на декабрь');
  await fill(page, 'amount', '50000');
  await fillDate(page, 'date', '2026-12-12');
  await page.locator('select[name=categoryId]').selectOption({ label: 'Продукты' });
  await button(page, 'Сохранить').click();
  await expect(page.locator('.ledger-row')).toHaveCount(2);
  await button(page, 'В плане').click();
  await expect(salary).toHaveCount(0);
  await button(page, 'Все').click();
  const center = await page.locator('nav [data-tour="add-operation"]').boundingBox();
  expect(Math.abs(center.x + center.width / 2 - 195)).toBeLessThan(1);
  expect((await page.locator('nav.workspace-nav').boundingBox()).height).toBeLessThan(58);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/journal.png', fullPage: true });
  await goToSection(page, 'Сводный обзор');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  await page.setViewportSize({ width: 1440, height: 940 });
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/journal-desktop.png', fullPage: true });
  await openPortfolioAccounts(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.metrics strong').first()).toHaveText('445 000 ₽');
});

test('transfers, repays a credit card and shows the cash advance fee', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  const add = page.locator('.ledger .add-op');
  await add.click();
  await button(page, 'Перевод').click();
  await page.locator('select[name=from]').selectOption({ label: 'Семья · Зарплатный' });
  await page.locator('select[name=to]').selectOption({ label: 'Семья · Кредитка 1' });
  await fillDate(page, 'date', '2026-12-13');
  await fill(page, 'amount', '260000');
  await button(page, 'Сохранить').click();
  const repayment = page.locator('.ledger-row').filter({ hasText: 'Погашение кредитки' });
  await repayment.click();
  await fillDate(page, 'date', '2026-12-13');
  await button(page, 'Подтвердить выполнение').click();
  await expect(repayment).toContainText('Выполнена');
  await add.click();
  await button(page, 'Перевод').click();
  await page.locator('select[name=from]').selectOption({ label: 'Семья · Кредитка 1' });
  await page.locator('select[name=to]').selectOption({ label: 'Семья · Зарплатный' });
  await fillDate(page, 'date', '2026-12-18');
  await fill(page, 'amount', '200000');
  await fill(page, 'rate', '1,5');
  await page.locator('select[name=feeAccount]').selectOption({ label: 'Семья · Зарплатный' });
  await button(page, 'Сохранить').click();
  await page.locator('.ledger-row').filter({ hasText: 'Снятие с кредитки' }).click();
  await expect(page.getByRole('dialog')).toContainText('3 000 ₽');
  await button(page, 'Закрыть').click();
  await openPortfolioAccounts(page);
});

test('reschedules a balance, cancels it and confirms a linked refund', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  const food = page.locator('.ledger-row').filter({ hasText: 'Еда на декабрь' });
  await food.click();
  await fill(page, 'amount', '30000');
  await fillDate(page, 'date', '2026-12-12');
  await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await page.locator('select[name=remainder]').selectOption('MOVE');
  await fillDate(page, 'nextDate', '2026-12-19');
  await button(page, 'Подтвердить выполнение').click();
  const pending = food.filter({ hasText: 'Частично' });
  await expect(pending).toContainText('20 000 ₽');
  await expect(pending).toContainText('19 дек');
  await pending.click();
  await expect(page.locator('input[name=amount]')).toHaveValue('20 000');
  await button(page, 'Отменить остаток').click();
  await button(page, 'Подтвердить отмену').click();
  await expect(food).toHaveCount(1);
  await food.click();
  await button(page, 'Запланировать возврат').click();
  await fill(page, 'amount', '20000');
  await fillDate(page, 'date', '2026-12-12');
  await button(page, 'Запланировать возврат').click();
  const refund = food.filter({ hasText: 'Возврат' });
  await expect(refund).toContainText('20 000 ₽');
  await refund.click();
  await fillDate(page, 'date', '2026-12-12');
  await button(page, 'Подтвердить выполнение').click();
  await expect(refund).toContainText('Выполнена');
  await openPortfolioAccounts(page);
  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.metrics strong').first()).toHaveText('435 000 ₽');
});

test('edits a completed expense in place and keeps it in the journal', async ({ page, user, portfolio }) => {
  const salary = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Ошибочный расход',
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-12',
    accountId: salary.id,
    done: true,
  });
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  const expense = page.locator('.ledger-row').filter({ hasText: 'Ошибочный расход' });
  await expense.click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByRole('heading', { name: 'Изменение операции', exact: true })).toBeVisible();
  await fill(page, 'amount', '1200');
  await fillDate(page, 'date', '2026-12-13');
  await page
    .locator('dialog[open]')
    .getByText(/Дополнительные параметры/)
    .click();
  await fill(page, 'name', 'Исправленный расход');
  await fill(page, 'comment', 'Вернули чек');
  await button(page, 'Сохранить изменения').click();
  const edited = page.locator('.ledger-row').filter({ hasText: 'Исправленный расход' });
  await expect(edited).toContainText('1 200 ₽');
  await expect(edited).toContainText('13 дек');
  await expect(page.locator('.ledger-row').filter({ hasText: 'Ошибочный расход' })).toHaveCount(0);
  await edited.click();
  const reopened = page.locator('dialog[open]');
  await expect(reopened).toContainText('Вернули чек');
  await expect(reopened).toContainText('Исходный план');
  await button(page, 'Удалить операцию').click();
  await expect(reopened).toContainText('Восстановить её можно из корзины');
  await button(page, 'Подтвердить удаление').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('.ledger-row').filter({ hasText: 'Исправленный расход' })).toHaveCount(0);
});

test('reuses a split purchase, filters by tag and confirms two plans', async ({ page, portfolio }) => {
  expect(portfolio.category('Дача')).toBeTruthy();
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Корзина покупок');
  await fill(page, 'amount', '8500');
  await fillDate(page, 'date', '2026-12-15');
  await fill(page, 'tags', 'Семья, Отпуск');
  await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await button(page, 'Разбить по категориям').click();
  await button(page, 'Ещё одна часть').click();
  for (const [i, label] of ['Продукты', 'Жильё', 'Дача'].entries()) {
    await page.locator('select[name=splitCategory]').nth(i).selectOption({ label });
    await page.locator('input[name=splitAmount]').nth(i).fill(['5000', '1500', '2000'][i]);
  }
  await button(page, 'Сохранить').click();
  const purchase = page.locator('.ledger-row').filter({ hasText: 'Корзина покупок' });
  await purchase.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Сохранить как шаблон').click();
  await fill(page, 'templateName', 'Пример покупки');
  await button(page, 'Сохранить шаблон').click();
  await openJournalTools(page);
  await button(page, 'Шаблоны').click();
  await page.getByRole('button', { name: /Пример покупки/ }).click();
  await expect(page.locator('input[name=splitAmount]')).toHaveCount(3);
  await fillDate(page, 'date', '2026-12-16');
  await button(page, 'Сохранить').click();
  await expect(purchase).toHaveCount(2);
  await page.getByLabel('Тег', { exact: true }).selectOption('Отпуск');
  await expect(page.locator('.ledger-row')).toHaveCount(2);
  await purchase.first().click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Дублировать').click();
  await expect(page.locator('input[name=amount]')).toHaveValue('8 500');
  await button(page, 'Закрыть').click();
  await openJournalTools(page);
  await button(page, 'Выбрать планы').click();
  await page.locator('select[name=action]').selectOption('CONFIRM');
  for (const input of await page.locator('.batch-list input').all()) await input.check();
  await button(page, 'Применить (2)').click();
  await expect(purchase.filter({ hasText: 'Выполнена' })).toHaveCount(2);
  await openPortfolioAccounts(page);
});

test('describes recurring schedules, edits and pauses a series, and loads the calendar', async ({
  page,
  portfolio,
  user,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const pending = await createPortfolio(user.api, { name: 'Ожидает применения' });
  await page.goto('/');
  await openPortfolioAccounts(page);
  const notice = page.locator('.calendar-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Загрузить производственный календарь');
  await button(page, 'Отклонить').click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await openPortfolioAccounts(page);
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await goToSection(page, 'Операции');
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Подписка');
  await fill(page, 'amount', '5000');
  await fillDate(page, 'date', '2027-01-31');
  const repeat = page.locator('input[name=repeat]');
  await repeat.check();
  const pane = page.locator('.series');
  await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
  await expect(pane).toContainText('28.02.2027');
  await expect(pane.locator('ol li')).toHaveCount(5);
  await expect(pane).toContainText('25 000 ₽');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/series.png' });
  await button(page, 'Сохранить').click();
  await expect(pane).toHaveCount(0);
  const subscription = page.locator('.ledger-row').filter({ hasText: 'Подписка' });
  await expect(subscription).toBeVisible();
  await subscription.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Управлять серией').click();
  await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
  await expect(pane.locator('[name=slot]')).toHaveValue('2027-01-31');
  await page.keyboard.press('Escape');
  await openJournalTools(page);
  await button(page, 'Регулярные').click();
  await expect(pane).toContainText('Подписка');
  await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
  await button(page, 'Управлять серией').click();
  await fill(page, 'amount', '7500');
  await button(page, 'Применить изменения').click();
  await expect(pane).toHaveCount(0);
  await openJournalTools(page);
  await button(page, 'Регулярные').click();
  await expect(pane).toContainText('7 500 ₽');
  await button(page, 'Управлять серией').click();
  await pane.locator('[name=action]').selectOption('PAUSE');
  await fillDate(page, 'from', '2027-02-01');
  await fillDate(page, 'until', '2027-03-31');
  await button(page, 'Применить изменения').click();
  await expect(pane).toHaveCount(0);
  await openJournalTools(page);
  await button(page, 'Регулярные').click();
  await expect(pane).toContainText('Пауза');
  await expect(pane.locator('.calendar-notice')).toHaveCount(0);
  await expect(pane.locator('.calendar-compact')).toContainText('Загрузить производственный календарь');
  await page.keyboard.press('Escape');
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await page.locator('.ledger .add-op').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Аванс');
  await fill(page, 'amount', '25000');
  await fillDate(page, 'date', '2027-01-01');
  await repeat.check();
  await pane.locator('[name=unit]').selectOption('WEEK');
  await pane.locator('summary').click();
  await pane.locator('[name=interval]').fill('2');
  await pane.locator('[name=weekend]').selectOption('NEXT');
  await pane.locator('[name=calendar]').selectOption('RU');
  await expect(pane.locator('.series-description')).toHaveText(
    'Повторяется каждую вторую пятницу с переносом на следующий рабочий день',
  );
  await expect(pane).toContainText('Предварительно');
  await button(page, 'Сохранить').click();
  await expect(pane).toHaveCount(0);
  await openJournalTools(page);
  await button(page, 'Регулярные').click();
  const regularForm = page.locator('dialog[open] .operation-form.series');
  await expect(regularForm.locator('.calendar-notice')).toHaveCount(0);
  const compactNotice = regularForm.locator('.calendar-compact');
  await expect(compactNotice).toContainText('Загрузить производственный календарь');
  const loadCalendar = compactNotice.getByRole('button', { name: 'Загрузить', exact: true });
  await expect(loadCalendar).toBeVisible();
  await loadCalendar.click();
  await expect(compactNotice).toContainText('Календарь России на 2027 год применён');
  await expect(regularForm.locator('.calendar-notice')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await openPortfolioAccounts(page);
  const changedNotice = page.locator('.calendar-notice');
  await expect(changedNotice).toContainText('Изменились даты платежей');
  await expect(changedNotice).toContainText('01.01.2027 → 11.01.2027');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/calendar-notice.png' });
  await page.reload();
  await openPortfolioAccounts(page);
  await expect(page.locator('.calendar-notice')).toContainText('01.01.2027 → 11.01.2027');
  await button(page, 'Понятно').click();
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await page.reload();
  await openPortfolioAccounts(page);
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
  await openPortfolioById(page, pending.id, 'Ожидает применения');
  const applyNotice = page.locator('.calendar-notice');
  await expect(applyNotice).toContainText('Применить производственный календарь');
  await applyNotice.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(applyNotice).toHaveCount(0);
  const fresh = await createPortfolio(user.api, { name: 'Новый' });
  await openPortfolioById(page, fresh.id, 'Новый');
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
});

for (const width of [320, 390, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`calendar stays on portfolio page and compact in regular at ${width} ${theme}`, async ({
      page,
      portfolio,
    }) => {
      expect(portfolio.account('Зарплатный')).toBeTruthy();
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/');
      await openPortfolioAccounts(page);
      const notice = page.locator('.calendar-notice');
      await expect(notice).toBeVisible();
      await expect(notice.getByRole('button', { name: 'Отклонить', exact: true })).toBeVisible();
      await expect(notice.getByRole('button', { name: 'Загрузить', exact: true })).toBeVisible();
      expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
      await goToSection(page, 'Операции');
      await expect(notice).toHaveCount(0);
      await openJournalTools(page);
      await button(page, 'Регулярные').click();
      const form = page.locator('dialog[open] .operation-form.series');
      await expect(form).toBeVisible();
      await expect(form.locator('.calendar-notice')).toHaveCount(0);
      const compact = form.locator('.calendar-compact');
      await expect(compact).toContainText('Загрузить производственный календарь');
      if (process.env.MINTYFLOW_PREVIEW)
        await page.screenshot({ path: `test-results/calendar-compact-${width}-${theme}.png` });
      const load = compact.getByRole('button', { name: 'Загрузить', exact: true });
      await expect(load).toBeVisible();
      expect((await load.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(
        await page.locator('dialog[open]').evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
      await load.focus();
      await expect(load).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(compact).toContainText('Календарь России на 2027 год применён');
      await expect(form.locator('.calendar-notice')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(form).toHaveCount(0);
      await goToSection(page, 'Прогноз');
      await expect(notice).toHaveCount(0);
      expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}

for (const width of [320, 390, 1440]) {
  test('compact expense and keyboard disclosure at ' + width, async ({ page, portfolio }) => {
    expect(portfolio.category('Продукты')).toBeTruthy();
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: width === 320 ? 'dark' : 'light' });
    await page.goto('/');
    await openPortfolioAccounts(page);
    await goToSection(page, 'Операции');
    await page.locator('nav').getByRole('button', { name: 'Операция', exact: true }).click();
    if (width <= 720) await button(page, 'Запланировать').click();
    const form = page.locator('dialog[open] .operation-form');
    const summary = form.locator('summary').first();
    const comment = form.locator('[name=comment]');
    await expect(comment).toBeHidden();
    await fill(page, 'amount', '250');
    await form.locator('[name=accountId]').selectOption({ label: 'Зарплатный' });
    await form.locator('[name=categoryId]').selectOption({ label: 'Продукты' });
    await fillDate(page, 'date', '2026-12-10');
    if (width !== 390) {
      await summary.press('Enter');
      await comment.fill('К чаю');
      await summary.press('Space');
      await expect(comment).toBeHidden();
      await summary.press('Enter');
      await expect(comment).toHaveValue('К чаю');
      await summary.press('Enter');
    }
    expect(await page.locator('dialog[open]').evaluate((f) => f.scrollWidth - f.clientWidth)).toBeLessThanOrEqual(
      1,
    );
    await button(page, 'Сохранить').click();
    await expect(form).toHaveCount(0);
    await expect(page.locator('.ledger-row').filter({ hasText: 'Продукты' })).toContainText('250');
  });
}

test('opens nested settings and focuses invalid recurrence interval', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  const form = page.locator('dialog[open] .operation-form');
  await fill(page, 'amount', '250');
  const outer = form.locator('summary').first();
  await outer.click();
  await form.locator('[name=repeat]').check();
  const inner = form.locator('.series summary');
  await inner.click();
  const interval = form.locator('[name=interval]');
  await interval.fill('0');
  await inner.click();
  await outer.click();
  await button(page, 'Сохранить').click();
  await expect(interval).toBeFocused();
});

test('journal table links headers, shows same amounts with different statuses and mobile overdue', async ({
  page,
  user,
  portfolio,
}) => {
  const salary = portfolio.account('Зарплатный');
  const planned = await addOperation(user.api, portfolio.id, {
    name: 'Плановая проверка',
    kind: 'EXPENSE',
    amount: '1200',
    date: '2026-12-10',
    accountId: salary.id,
  });
  const done = await addOperation(user.api, portfolio.id, {
    name: 'Выполненная проверка',
    kind: 'EXPENSE',
    amount: '1200',
    date: '2026-12-10',
    accountId: salary.id,
  });
  await confirmOperation(user.api, portfolio.id, done.id, {
    date: '2026-12-11',
    amount: '1200',
    accountId: salary.id,
  });
  expect(planned.id).toBeTruthy();

  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await goToSection(page, 'Операции');
  const table = page.locator('table.ledger-table');
  await expect(table).toBeVisible();
  await expect(table.locator('thead th')).toHaveText(['Дата', 'Операция', 'Статус', 'Сумма', 'Остаток']);
  for (const header of await table.locator('thead th').all()) {
    await expect(header).toHaveAttribute('scope', 'col');
  }
  const plannedRow = page.locator('.ledger-row').filter({ hasText: 'Плановая проверка' });
  const doneRow = page.locator('.ledger-row').filter({ hasText: 'Выполненная проверка' });
  await expect(plannedRow.locator('td')).toHaveCount(5);
  await expect(doneRow.locator('td')).toHaveCount(5);
  await expect(plannedRow.locator('.ledger-amount')).toContainText('−1 200 ₽');
  await expect(doneRow.locator('.ledger-amount')).toContainText('−1 200 ₽');
  await expect(plannedRow.locator('.ledger-status')).toContainText('В плане');
  await expect(doneRow.locator('.ledger-status')).toContainText('Выполнена');
  await expect(plannedRow.locator('.ledger-overdue')).toContainText('Просрочена · 2 дн.');
  await expect(doneRow.locator('.ledger-overdue')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(plannedRow.locator('.ledger-status')).toBeVisible();
  await expect(plannedRow.locator('.ledger-amount')).toBeVisible();
  await expect(doneRow.locator('.ledger-status')).toBeVisible();
  await expect(doneRow.locator('.ledger-amount')).toBeVisible();
  await expect(plannedRow).toContainText('Просрочена · 2 дн.');
  await expect(plannedRow).toContainText('В плане');
  await expect(doneRow).toContainText('Выполнена');
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(table.locator('thead')).toBeHidden();
});

test('operation filter context survives cancel and save, and tools open by named button', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');

  const tools = page.getByRole('button', { name: 'Инструменты', exact: true });
  await expect(tools).toBeVisible();
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await expect(button(page, 'Регулярные')).toBeHidden();
  await tools.click();
  await expect(tools).toHaveAttribute('aria-expanded', 'true');
  await expect(button(page, 'Регулярные')).toBeVisible();
  await tools.click();
  await expect(button(page, 'Регулярные')).toBeHidden();

  const search = page.getByRole('searchbox', { name: 'Найти операцию', exact: true });
  await search.fill('Еда');
  const row = page.locator('.ledger-row').filter({ hasText: 'Еда на декабрь' });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await fill(page, 'amount', '40000');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(search).toHaveValue('Еда');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Еда на декабрь');
  await expect(row.locator('.ledger-open')).toBeFocused();

  await row.click();
  await fill(page, 'amount', '45000');
  await page.locator('dialog[open] select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await button(page, 'Подтвердить выполнение').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(search).toHaveValue('Еда');
  await expect(row).toContainText('45 000 ₽');
  await expect(row).toContainText('Выполнена');

  await page.reload();
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  const savedRow = page.locator('.ledger-row').filter({ hasText: 'Еда на декабрь' });
  await expect(savedRow).toContainText('45 000 ₽');
  await expect(savedRow).toContainText('Выполнена');
});

test('operation form keeps DatePicker, MoneyInput and advanced values after server error', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Операции');
  await page.locator('.ledger .add-op').click();
  const dialog = page.locator('dialog[open]');
  const form = dialog.locator('.operation-form');
  await fill(page, 'amount', '1234,56');
  await expect(form.locator('input[name=amount]')).toHaveValue('1 234,56');
  await fillDate(page, 'date', '2026-12-15');
  await form.getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Проверка ошибки');
  await fill(page, 'comment', 'Комментарий сохранится');
  await form.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
  await fill(page, 'tags', 'Проверка, Сохранение');
  await expect(dialog.locator('[data-date-field="date"] .period-trigger')).toContainText('15.12.2026');

  await page.route('**/api/portfolios/*/operations', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.continue();
  });
  try {
    await button(page, 'Сохранить').click();
    await expect(form.getByRole('alert')).toHaveText('Проверьте заполненные поля.');
    await expect(form.locator('input[name=amount]')).toHaveValue('1 234,56');
    await expect(form.locator('input[name=name]')).toHaveValue('Проверка ошибки');
    await expect(form.locator('input[name=comment]')).toHaveValue('Комментарий сохранится');
    await expect(form.locator('input[name=tags]')).toHaveValue('Проверка, Сохранение');
    await expect(dialog.locator('[data-date-field="date"] .period-trigger')).toContainText('15.12.2026');
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('.ledger-row').filter({ hasText: 'Проверка ошибки' })).toHaveCount(0);
  } finally {
    await page.unroute('**/api/portfolios/*/operations');
  }
});

test('long operation history reaches the last record and keeps selection separate from details', async ({
  page,
  user,
  portfolio,
}) => {
  const salary = portfolio.account('Зарплатный');
  for (let index = 1; index <= 55; index += 1) {
    await addOperation(user.api, portfolio.id, {
      name: `Длинная история ${String(index).padStart(2, '0')}`,
      kind: 'EXPENSE',
      amount: '10',
      date: '2026-12-10',
      accountId: salary.id,
    });
  }
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  await openJournalTools(page);
  await button(page, 'История операций').click();
  const history = page.locator('.op-history');
  await expect(history.locator('.history-list .history-item')).toHaveCount(55);
  const list = history.locator('.history-list');
  expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  const last = history.locator('.history-list .history-item').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeVisible();
  await expect(last).toContainText('Длинная история');
  const checkbox = last.locator('input[type=checkbox]');
  await expect(checkbox).not.toBeChecked();
  await last.locator('summary').click();
  await expect(last.locator('.history-detail')).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await expect(checkbox).toBeChecked();
  await expect(button(page, 'В корзину (1)')).toBeVisible();
});

test('viewer sees operation history without edit controls', async ({ browser, user, portfolio }) => {
  const salary = portfolio.account('Зарплатный');
  await addOperation(user.api, portfolio.id, {
    name: 'Операция наблюдателя',
    kind: 'EXPENSE',
    amount: '100',
    date: '2026-12-12',
    accountId: salary.id,
  });
  const { token } = await apiPost(user.api, `/api/portfolios/${portfolio.id}/invitations`, { role: 'VIEWER' });
  const email = uniqueEmail('viewer-ops');
  const password = uniquePassword();
  const guest = await browser.newPage();
  try {
    await guest.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    await guest.goto(BASE_URL + '/#invite=' + token);
    await button(guest, 'Регистрация по приглашению').click();
    await fill(guest, 'email', email);
    await fill(guest, 'password', password);
    await button(guest, 'Создать аккаунт и принять приглашение').click();
    await goToSection(guest, 'Операции');
    await expect(guest.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
    const row = guest.locator('.ledger-row').filter({ hasText: 'Операция наблюдателя' });
    await expect(row).toBeVisible();
    await expect(guest.locator('.ledger .add-op')).toHaveCount(0);
    await expect(guest.locator('nav').getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
    await row.click();
    const dialog = guest.locator('dialog[open]');
    await expect(dialog).toContainText('Операция наблюдателя');
    await expect(dialog.getByRole('button', { name: 'Сохранить', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Подтвердить выполнение', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Отменить остаток', exact: true })).toHaveCount(0);
    await guest.keyboard.press('Escape');
    await expect(guest.locator('dialog[open]')).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test('suggests subscriptions, creates a series from the card, and restores a dismissed suggestion', async ({
  page,
  user,
  portfolio,
}) => {
  const salary = portfolio.account('Зарплатный');
  for (const [name, amounts] of [
    ['Яндекс Плюс', ['499', '499', '599']],
    ['Кинопоиск', ['299', '299', '299']],
  ]) {
    for (const [index, amount] of amounts.entries()) {
      await addOperation(user.api, portfolio.id, {
        name,
        kind: 'EXPENSE',
        amount,
        date: `2026-${String(9 + index).padStart(2, '0')}-05`,
        accountId: salary.id,
        done: true,
      });
    }
  }
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await openPortfolioAccounts(page);
  await goToSection(page, 'Операции');
  await openJournalTools(page);
  await button(page, 'Регулярные').click();
  const pane = page.locator('dialog[open] .operation-form.series');
  const subscriptions = pane.locator('.subscriptions');
  await expect(subscriptions.getByRole('heading', { name: 'Возможные подписки', exact: true })).toBeVisible();
  const card = subscriptions.locator('.subscription-card').filter({ hasText: 'Яндекс Плюс' });
  await expect(card).toContainText('499 ₽ → 599 ₽');
  await expect(card).toContainText('+100 ₽');
  await expect(card).toContainText('7 188 ₽');
  await expect(card).toContainText('05.01.2027');
  await card.locator('summary').click();
  await expect(card.locator('.subscription-source li')).toHaveCount(3);
  await card.getByRole('button', { name: 'Создать регулярную операцию', exact: true }).click();
  await expect(subscriptions.getByRole('status')).toContainText('Регулярная операция создана.');
  await expect(subscriptions.locator('.subscription-card').filter({ hasText: 'Яндекс Плюс' })).toHaveCount(0);
  await expect(pane).toContainText('Яндекс Плюс · 599 ₽');

  const dismissedCard = subscriptions.locator('.subscription-card').filter({ hasText: 'Кинопоиск' });
  await dismissedCard.getByRole('button', { name: 'Отклонить', exact: true }).click();
  await expect(subscriptions.getByRole('status')).toContainText('Предложение отклонено.');
  await expect(subscriptions.locator('.subscription-card').filter({ hasText: 'Кинопоиск' })).toHaveCount(0);
  const dismissed = subscriptions.locator('.subscription-dismissed');
  await expect(dismissed).toContainText('Отклонённые предложения');
  await dismissed.locator('summary').click();
  await expect(dismissed).toContainText('Кинопоиск');
  await dismissed.getByRole('button', { name: /Вернуть/ }).click();
  await expect(subscriptions.getByRole('status')).toContainText('Предложение возвращено.');
  await expect(subscriptions.locator('.subscription-card').filter({ hasText: 'Кинопоиск' })).toHaveCount(1);
});
