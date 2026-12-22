import { goToSection, button, expect, fill, fillDate, pickAsOf, seedSalaryHistory, test } from './fixtures.mjs';

test('plans without an account, confirms a different amount and filters operations', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await goToSection(page, 'Операции');
  const add = page.locator('.ledger .add-op');
  await add.click();
  await button(page, 'Доход').click();
  await page.locator('dialog[open]').getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Зарплата');
  await fill(page, 'amount', '160000');
  await fillDate(page, 'date', '2026-12-10');
  await button(page, 'Сохранить').click();
  const salary = page.locator('button.ledger-row').filter({ hasText: 'Зарплата' });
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
  await expect(page.locator('button.ledger-row')).toHaveCount(2);
  await button(page, 'В плане').click();
  await expect(salary).toHaveCount(0);
  await button(page, 'Все').click();
  const center = await page.locator('nav .add-op').boundingBox();
  expect(Math.abs(center.x + center.width / 2 - 195)).toBeLessThan(1);
  expect((await page.locator('nav.workspace-nav').boundingBox()).height).toBeLessThan(58);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/journal.png', fullPage: true });
  await goToSection(page, 'Сводный обзор');
  await goToSection(page, 'Счета');
  await goToSection(page, 'Операции');
  await page.setViewportSize({ width: 1440, height: 940 });
  if (process.env.MINTYFLOW_PREVIEW)
    await page.screenshot({ path: 'test-results/journal-desktop.png', fullPage: true });
  await goToSection(page, 'Счета');
  await page.setViewportSize({ width: 390, height: 844 });
  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.metrics strong').first()).toHaveText('445 000 ₽');
});

test('transfers, repays a credit card and shows the cash advance fee', async ({ page, portfolio }) => {
  expect(portfolio.account('Кредитка 1')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
  await goToSection(page, 'Операции');
  const add = page.locator('.ledger .add-op');
  await add.click();
  await button(page, 'Перевод').click();
  await page.locator('select[name=from]').selectOption({ label: 'Семья · Зарплатный' });
  await page.locator('select[name=to]').selectOption({ label: 'Семья · Кредитка 1' });
  await fillDate(page, 'date', '2026-12-13');
  await fill(page, 'amount', '260000');
  await button(page, 'Сохранить').click();
  const repayment = page.locator('button.ledger-row').filter({ hasText: 'Погашение кредитки' });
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
  await page.locator('button.ledger-row').filter({ hasText: 'Снятие с кредитки' }).click();
  await expect(page.getByRole('dialog')).toContainText('3 000 ₽');
  await button(page, 'Закрыть').click();
  await goToSection(page, 'Счета');
});

test('reschedules a balance, cancels it and confirms a linked refund', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  await page.goto('/');
  await goToSection(page, 'Счета');
  await goToSection(page, 'Операции');
  const food = page.locator('button.ledger-row').filter({ hasText: 'Еда на декабрь' });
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
  await goToSection(page, 'Счета');
  await pickAsOf(page, '2026-12-12');
  await expect(page.locator('.metrics strong').first()).toHaveText('435 000 ₽');
});

test('reuses a split purchase, filters by tag and confirms two plans', async ({ page, portfolio }) => {
  expect(portfolio.category('Дача')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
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
  const purchase = page.locator('button.ledger-row').filter({ hasText: 'Корзина покупок' });
  await purchase.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Сохранить как шаблон').click();
  await fill(page, 'templateName', 'Пример покупки');
  await button(page, 'Сохранить шаблон').click();
  await button(page, 'Шаблоны').click();
  await page.getByRole('button', { name: /Пример покупки/ }).click();
  await expect(page.locator('input[name=splitAmount]')).toHaveCount(3);
  await fillDate(page, 'date', '2026-12-16');
  await button(page, 'Сохранить').click();
  await expect(purchase).toHaveCount(2);
  await page.getByLabel('Тег', { exact: true }).selectOption('Отпуск');
  await expect(page.locator('button.ledger-row')).toHaveCount(2);
  await purchase.first().click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Дублировать').click();
  await expect(page.locator('input[name=amount]')).toHaveValue('8 500');
  await button(page, 'Закрыть').click();
  await button(page, 'Выбрать планы').click();
  await page.locator('select[name=action]').selectOption('CONFIRM');
  for (const input of await page.locator('.batch-list input').all()) await input.check();
  await button(page, 'Применить (2)').click();
  await expect(purchase.filter({ hasText: 'Выполнена' })).toHaveCount(2);
  await goToSection(page, 'Счета');
});

test('describes recurring schedules, edits and pauses a series, and loads the calendar', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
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
  const subscription = page.locator('button.ledger-row').filter({ hasText: 'Подписка' });
  await expect(subscription).toBeVisible();
  await subscription.click();
  await page.locator('dialog[open]').getByText('Действия', { exact: true }).click();
  await button(page, 'Управлять серией').click();
  await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
  await expect(pane.locator('[name=slot]')).toHaveValue('2027-01-31');
  await page.keyboard.press('Escape');
  await button(page, 'Регулярные').click();
  await expect(pane).toContainText('Подписка');
  await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
  await button(page, 'Управлять серией').click();
  await fill(page, 'amount', '7500');
  await button(page, 'Применить изменения').click();
  await expect(pane).toHaveCount(0);
  await button(page, 'Регулярные').click();
  await expect(pane).toContainText('7 500 ₽');
  await button(page, 'Управлять серией').click();
  await pane.locator('[name=action]').selectOption('PAUSE');
  await fillDate(page, 'from', '2027-02-01');
  await fillDate(page, 'until', '2027-03-31');
  await button(page, 'Применить изменения').click();
  await expect(pane).toHaveCount(0);
  await button(page, 'Регулярные').click();
  await expect(pane).toContainText('Пауза');
  await page.keyboard.press('Escape');
  await button(page, 'Отклонить').click();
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
  await button(page, 'Регулярные').click();
  await pane.getByRole('button', { name: 'Загрузить', exact: true }).click();
  await expect(pane).toContainText('Календарь России на 2027 год загружен');
  await page.keyboard.press('Escape');
  await expect(page.locator('.calendar-notice')).toContainText('01.01.2027 → 11.01.2027');
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/calendar-notice.png' });
  await button(page, 'Понятно').click();
  await expect(page.locator('.calendar-notice')).toHaveCount(0);
});

for (const width of [320, 390, 1440]) {
  test('compact expense and keyboard disclosure at ' + width, async ({ page, portfolio }) => {
    expect(portfolio.category('Продукты')).toBeTruthy();
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: width === 320 ? 'dark' : 'light' });
    await page.goto('/');
    await goToSection(page, 'Счета');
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
    await expect(page.locator('button.ledger-row').filter({ hasText: 'Продукты' })).toContainText('250');
  });
}

test('opens nested settings and focuses invalid recurrence interval', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.goto('/');
  await goToSection(page, 'Счета');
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
