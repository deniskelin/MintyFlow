import { december } from './december.mjs';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('first admin, passkey, PIN, revocation and offline shell', async ({ browser, page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const email = 'first@example.test';
  const password = randomUUID();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const fill = (name, value) => page.locator('input[name="' + name + '"]').fill(value);
  const visibleTrigger = (name) =>
    page
      .locator('[data-date-field="' + name + '"] .period-trigger')
      .filter({ visible: true })
      .last();
  const openPicker = async (trigger) => {
    await trigger.click();
    const pop = page.locator('.picker-popover').last();
    await pop.waitFor();
    return pop;
  };
  const goToDateMonth = async (pop, targetMonth) => {
    const days = pop.locator('.picker-days');
    await days.waitFor();
    for (let i = 0; i < 72; i++) {
      const current = await days.getAttribute('data-month');
      if (current === targetMonth) return;
      const cur = Number(current.slice(0, 4)) * 12 + Number(current.slice(5, 7));
      const tar = Number(targetMonth.slice(0, 4)) * 12 + Number(targetMonth.slice(5, 7));
      const name =
        cur > tar
          ? cur - tar >= 12
            ? 'Предыдущий год'
            : 'Предыдущий месяц'
          : tar - cur >= 12
            ? 'Следующий год'
            : 'Следующий месяц';
      await pop.getByRole('button', { name, exact: true }).click();
    }
    throw new Error('Не удалось перейти к месяцу ' + targetMonth);
  };
  const goToYear = async (pop, year) => {
    const months = pop.locator('.picker-months');
    for (let i = 0; i < 40; i++) {
      if (Number(await months.getAttribute('data-year')) === year) return;
      const cur = Number(await months.getAttribute('data-year'));
      await pop.getByRole('button', { name: cur > year ? 'Предыдущий год' : 'Следующий год', exact: true }).click();
    }
    throw new Error('Не удалось перейти к году ' + year);
  };
  const pickDate = async (trigger, iso) => {
    const pop = await openPicker(trigger);
    await goToDateMonth(pop, iso.slice(0, 7));
    await pop.locator('[data-date="' + iso + '"]').click();
    await expect(pop).toHaveCount(0);
  };
  const fillDate = async (name, iso) => pickDate(visibleTrigger(name), iso);
  const pickAsOf = async (iso) =>
    pickDate(page.locator('.as-of .period-trigger').filter({ visible: true }).last(), iso);
  const applyPeriod = async (trigger, fromIso, toIso, mode = 'dates') => {
    const pop = await openPicker(trigger);
    if (mode === 'months') {
      await pop.getByRole('tab', { name: 'Месяцы', exact: true }).click();
      const fromMonth = fromIso.slice(0, 7);
      const toMonth = toIso.slice(0, 7);
      await goToYear(pop, Number(fromMonth.slice(0, 4)));
      await pop.locator('[data-month="' + fromMonth + '-01"]').click();
      await goToYear(pop, Number(toMonth.slice(0, 4)));
      if (toMonth !== fromMonth) await pop.locator('[data-month="' + toMonth + '-01"]').click();
    } else {
      await pop.getByRole('tab', { name: 'Даты', exact: true }).click();
      await goToDateMonth(pop, fromIso.slice(0, 7));
      await pop.locator('[data-date="' + fromIso + '"]').click();
      await goToDateMonth(pop, toIso.slice(0, 7));
      await pop.locator('[data-date="' + toIso + '"]').click();
    }
    await pop.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(pop).toHaveCount(0);
  };
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await fill('email', email);
  await fill('password', password);
  await button('Создать аккаунт').click();
  await expect(page.getByText('Администратор', { exact: true })).toBeVisible();
  await button('Пропустить').click();
  await expect(page.getByText('Пока нет портфелей')).toBeVisible();
  await page.reload();
  await button('Создать портфель').click();
  await fill('name', 'Семья');
  await fill('minimum', '5000,50');
  await button('Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Семья' })).toBeVisible();
  await test.step('create accounts and keep available credit separate', async () => {
    await pickAsOf('2026-12-12');
    await expect(page.locator('.as-of .period-trigger-text').filter({ visible: true }).last()).toHaveText(
      '12.12.2026',
    );
    await button('Добавить счёт').click();
    await fill('name', 'Зарплатный');
    await fillDate('opening', '2026-01-01');
    await fill('balance', '300000');
    await button('Сохранить').click();
    await expect(page.locator('.metrics strong').first()).toHaveText('300 000 ₽');
    await button('Добавить счёт').click();
    await fill('name', 'Кредитка 1');
    await page.locator('select[name=typeId]').selectOption({ label: 'Кредитный' });
    await fill('balance', '-260000');
    await fill('limit', '500000');
    await page.locator('select[name=free]').selectOption('true');
    await page.locator('select[name=creditMode]').selectOption('LIMIT');
    await button('Сохранить').click();
    await expect(page.locator('.metrics strong').last()).toHaveText('40 000 ₽');
    await expect(page.locator('.summary')).toContainText('540 000 ₽');
    await expect(page.locator('.summary')).toContainText('240 000 ₽');
    await button('Типы счетов').click();
    await button('Создать тип').click();
    await fill('name', 'Резерв');
    await page.locator('select[name=typeId]').selectOption({ label: 'Накопительный' });
    await button('Сохранить').click();
    await expect(page.getByRole('button', { name: /Резерв/ })).toBeVisible();
    await button('Дебетовый').click();
    await fillDate('since', '2026-07-01');
    await page.locator('select[name=savings]').selectOption('true');
    await button('Сохранить').click();
    const savings = page.locator('.metrics strong').nth(1);
    await expect(savings).toHaveText('300 000 ₽');
    await pickAsOf('2026-06-30');
    await expect(savings).toHaveText('0 ₽');
    await pickAsOf('2026-07-01');
    await expect(savings).toHaveText('300 000 ₽');
    await pickAsOf('2026-12-12');
    await expect(page.locator('.summary')).toContainText('540 000 ₽');
    await button('Типы счетов').click();
  });
  await button('Добавить категорию').click();
  await fill('name', 'Дача');
  await button('Сохранить').click();
  await button('Дача').click();
  await button('В архив').click();
  await expect(button('Архив категорий (1)')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Финансовый обзор' })).toBeVisible();
  await button('Счета').click();
  await button('Архив категорий (1)').click();
  await button('Дача').click();
  await button('Восстановить').click();
  await expect(button('Архив категорий (1)')).toHaveCount(0);
  await expect(button('Дача')).toBeVisible();
  expect(await page.locator('html').evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/phone.png', fullPage: true });
  await test.step('compact portfolio navigation and contrast on hover', async () => {
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme });
      expect((await page.locator('.layout aside').boundingBox()).height).toBeLessThan(130);
      const settings = button('Настройки портфеля');
      await settings.hover();
      await expect(settings).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(settings).toHaveCSS('color', 'rgb(0, 67, 59)');
      if (process.env.MINTYFLOW_PREVIEW)
        await page.screenshot({ path: 'test-results/menu-' + colorScheme + '.png' });
    }
  });
  await test.step('mobile navigation stays available across overview, forecast and accounts', async () => {
    const bar = page.locator('nav.workspace-nav');
    const tab = (name) => bar.getByRole('button', { name, exact: true });
    await expect(tab('Счета')).toHaveAttribute('aria-current', 'page');
    await tab('Сводный обзор').click();
    await expect(tab('Сводный обзор')).toHaveAttribute('aria-current', 'page');
    const dateField = page.locator('.home-title .as-of .period-trigger');
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await expect(dateField).toHaveCSS('color-scheme', colorScheme);
    }
    await expect(page.locator('.tile-room strong')).toHaveText('294 999,50 ₽');
    await expect(page.locator('.tile-gap')).toContainText('Без разрывов');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await tab('Прогноз').click();
    await expect(tab('Прогноз')).toHaveAttribute('aria-current', 'page');
    await tab('Сводный обзор').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await button('⚙ Настроить главную').click();
    await page.getByRole('combobox', { name: 'Тема', exact: true }).selectOption('dark');
    await page.getByRole('combobox', { name: 'Плотность', exact: true }).selectOption('compact');
    await page.getByLabel('Накопления', { exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('.tile-free')).toBeVisible();
    await expect(page.locator('.tile-savings')).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('Зарплатный');
    await expect(page.locator('dialog')).toContainText('Семья');
    await page.locator('dialog .dismiss').click();
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/mobile-overview.png' });
    await page.locator('.notice button').first().click();
    await expect(page.locator('.calendar-notice')).toBeVisible();
    await tab('Сводный обзор').click();
    await tab('Прогноз').click();
    await expect(page.getByRole('heading', { name: 'Прогноз', exact: true })).toBeVisible();
    await expect(tab('Прогноз')).toHaveAttribute('aria-current', 'page');
    await tab('Счета').click();
    await tab('Операция').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tab('Счета')).toHaveAttribute('aria-current', 'page');
    await tab('Прогноз').click();
    await tab('Сводный обзор').click();
    await tab('Счета').click();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await test.step('portfolio picker stays clear of the date across breakpoints', async () => {
    await button('Сводный обзор').click();
    for (const width of [390, 721, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(button('Выбрать портфели')).toBeVisible();
      const choose = await button('Выбрать портфели').boundingBox();
      const date = await page.locator('.home-title .as-of .period-trigger').boundingBox();
      expect(date.y - choose.y - choose.height).toBeGreaterThanOrEqual(10);
      if (width === 721) {
        await expect(page.getByRole('navigation')).toHaveCSS('width', '64px');
        await button('Прогноз').click();
        await expect(page.getByRole('combobox', { name: 'Портфель', exact: true })).toBeVisible();
        await button('Сводный обзор').click();
      }
    }
    await button('Счета').click();
  });
  await test.step('desktop navigation keeps the overview and forecast one action apart', async () => {
    const menu = page.getByRole('navigation');
    const tab = (name) => menu.getByRole('button', { name, exact: true });
    await expect(tab('Счета')).toHaveAttribute('aria-current', 'page');
    await tab('Сводный обзор').click();
    await expect(tab('Сводный обзор')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.tile-room strong')).toHaveText('294 999,50 ₽');
    await page.mouse.move(0, 0);
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/desktop-overview.png' });
    await tab('Прогноз').press('Enter');
    await expect(page.getByRole('heading', { name: 'Прогноз', exact: true })).toBeVisible();
    await tab('Сводный обзор').click();
    await expect(page.locator('.tile-room strong')).toHaveText('294 999,50 ₽');
    for (const name of ['Аналитика', 'Операции', 'Счета']) {
      await button(name).click();
      await expect(tab(name)).toHaveAttribute('aria-current', 'page');
    }
  });
  expect(await page.locator('.layout').evaluate((node) => node.clientWidth)).toBeGreaterThan(1100);
  if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await test.step('share with a viewer, promote and revoke', async () => {
    await button('Участники').click();
    await button('Создать приглашение').click();
    const link = await page.getByLabel('Ссылка-приглашение').inputValue();
    await button('Закрыть').click();
    const guest = await browser.newPage();
    try {
      await guest.goto(link);
      await guest.getByRole('button', { name: 'Регистрация по приглашению' }).click();
      await guest.locator('input[name=email]').fill('guest@example.test');
      await guest.locator('input[name=password]').fill(randomUUID());
      await guest.getByRole('button', { name: 'Создать аккаунт и принять приглашение' }).click();
      await guest.locator('.choices').getByText('Семья').click();
      await expect(guest.getByRole('heading', { name: 'Семья' })).toBeVisible();
      await expect(guest.getByText('Настройки портфеля')).toHaveCount(0);
      const menu = guest.getByRole('navigation');
      await menu.getByRole('button', { name: 'Прогноз' }).click();
      await expect(menu.getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
      await menu.getByRole('button', { name: 'Сводный обзор' }).click();
      await expect(menu.getByRole('button', { name: 'Операция', exact: true })).toHaveCount(0);
      await page.reload();
      await page.locator('.choices').getByText('Семья').click();
      await button('Участники').click();
      await page.getByLabel('Роль участника guest@example.test').selectOption('MANAGER');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await guest.reload();
      await guest.locator('.choices').getByText('Семья').click();
      await expect(guest.getByText('Настройки портфеля')).toBeVisible();
      await button('Участники').click();
      await button('Отозвать доступ').click();
      await button('Подтвердить').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await guest.reload();
      await expect(guest.getByText('Пока нет портфелей')).toBeVisible();
    } finally {
      await guest.close();
    }
  });
  await test.step('combine portfolios, archive, restore and delete an empty test portfolio', async () => {
    await button('Создать портфель').click();
    await fill('name', 'Личное');
    await button('Сохранить').click();
    await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
    await button('Сводный обзор').click();
    await button('Выбрать портфели').click();
    await page.getByLabel('Семья', { exact: true }).uncheck();
    await button('Сохранить').click();
    await expect(page.locator('.tile-free strong')).toHaveText('0 ₽');
    await page.reload();
    await expect(page.locator('.tile-free strong')).toHaveText('0 ₽');
    const accounts = page.getByLabel('Показатель', { exact: true });
    await button('Прогноз').click();
    await expect(accounts).toBeVisible();
    await expect(accounts).not.toContainText('Семья · Зарплатный');
    await button('Сводный обзор').click();
    await button('Выбрать портфели').click();
    await page.getByLabel('Все активные портфели').check();
    await button('Сохранить').click();
    await expect(page.locator('.tile-free strong')).toHaveText('300 000 ₽');
    await page.setViewportSize({ width: 1440, height: 900 });
    await button('Прогноз').click();
    await expect(accounts).toContainText('Семья · Зарплатный');
    await button('Сводный обзор').click();
    await expect(page.locator('.tile-free strong')).toHaveText('300 000 ₽');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.choices').getByText('Личное').click();
    await button('Архивировать').click();
    await button('Подтвердить').click();
    await expect(button('Восстановить')).toBeVisible();
    await expect(button('Добавить счёт')).toHaveCount(0);
    await button('Удалить портфель').click();
    await fill('name', 'Личное');
    await button('Подтвердить').click();
    await button('Корзина (1)').click();
    await button('Восстановить').click();
    await button('Подтвердить').click();
    await expect(page.getByRole('heading', { name: 'Личное' })).toBeVisible();
    await button('Удалить портфель').click();
    await fill('name', 'Личное');
    await button('Подтвердить').click();
    await button('Корзина (1)').click();
    await button('Удалить навсегда').click();
    await fill('name', 'Личное');
    await fill('password', password);
    await button('Подтвердить').click();
    await expect(button('Корзина (1)')).toHaveCount(0);
  });
  await test.step('plan without an account and confirm a different amount once', async () => {
    await button('Операции').click();
    const add = page.locator('.ledger .add-op');
    await add.click();
    await button('Доход').click();
    await fill('name', 'Зарплата');
    await fill('amount', '160000');
    await fillDate('date', '2026-12-10');
    await button('Сохранить').click();
    const salary = page.locator('button.ledger-row').filter({ hasText: 'Зарплата' });
    await salary.click();
    await fill('amount', '145000');
    await fillDate('date', '2026-12-11');
    await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
    await button('Подтвердить выполнение').click();
    await expect(salary).toContainText('145 000 ₽');
    await salary.click();
    await expect(page.getByRole('dialog')).toContainText('160 000 ₽');
    await button('Закрыть').click();
    await add.click();
    await fill('name', 'Еда на декабрь');
    await fill('amount', '50000');
    await fillDate('date', '2026-12-12');
    await page.locator('select[name=categoryId]').selectOption({ label: 'Продукты' });
    await button('Сохранить').click();
    await expect(page.locator('button.ledger-row')).toHaveCount(2);
    await button('В плане').click();
    await expect(salary).toHaveCount(0);
    await button('Все').click();
    const center = await page.locator('nav .add-op').boundingBox();
    expect(Math.abs(center.x + center.width / 2 - 195)).toBeLessThan(1);
    expect((await page.locator('.journal nav').boundingBox()).height).toBeLessThan(58);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/journal.png', fullPage: true });
    await button('Сводный обзор').click();
    await button('Аналитика').click();
    const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
    await applyPeriod(page.locator('.analytics-period .period-trigger'), '2026-12-01', '2026-12-31');
    await expect(page.locator('.figure').first()).toContainText('145 000 ₽');
    await mode.selectOption('plan');
    const comparison = page.locator('.comparison').filter({ hasText: 'Зарплата' });
    await comparison.locator('summary').click();
    await expect(comparison).toContainText('160 000 ₽');
    await expect(comparison).toContainText('−15 000 ₽');
    await expect(comparison).toContainText('90,63%');
    await expect(comparison).toContainText('Зарплатный');
    expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(390);
    if (process.env.MINTYFLOW_PREVIEW)
      await page.screenshot({ path: 'test-results/analytics.png', fullPage: true });
    await mode.selectOption('capital');
    await expect(page.locator('.trend polyline')).toHaveCount(3);
    await mode.selectOption('forecast');
    await page.getByLabel('Целевой капитал, ₽').fill('1000');
    await expect(page.locator('.reports')).toContainText('Дата достижения цели');
    await page.locator('.analytics-period .period-clear').click();
    await button('Счета').click();
    await button('Операции').click();
    await page.setViewportSize({ width: 1440, height: 940 });
    if (process.env.MINTYFLOW_PREVIEW)
      await page.screenshot({ path: 'test-results/journal-desktop.png', fullPage: true });
    await button('Счета').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await pickAsOf('2026-12-12');
    await expect(page.locator('.metrics strong').first()).toHaveText('445 000 ₽');
    await button('Операции').click();
    await add.click();
    await button('Перевод').click();
    await page.locator('select[name=from]').selectOption({ label: 'Семья · Зарплатный' });
    await page.locator('select[name=to]').selectOption({ label: 'Семья · Кредитка 1' });
    await fillDate('date', '2026-12-13');
    await fill('amount', '260000');
    await button('Сохранить').click();
    const repayment = page.locator('button.ledger-row').filter({ hasText: 'Погашение кредитки' });
    await repayment.click();
    await fillDate('date', '2026-12-13');
    await button('Подтвердить выполнение').click();
    await expect(repayment).toContainText('Выполнена');
    await add.click();
    await button('Перевод').click();
    await page.locator('select[name=from]').selectOption({ label: 'Семья · Кредитка 1' });
    await page.locator('select[name=to]').selectOption({ label: 'Семья · Зарплатный' });
    await fillDate('date', '2026-12-18');
    await fill('amount', '200000');
    await fill('rate', '1,5');
    await page.locator('select[name=feeAccount]').selectOption({ label: 'Семья · Зарплатный' });
    await button('Сохранить').click();
    await page.locator('button.ledger-row').filter({ hasText: 'Снятие с кредитки' }).click();
    await expect(page.getByRole('dialog')).toContainText('3 000 ₽');
    await button('Закрыть').click();
    await button('Счета').click();
  });
  await test.step('reschedule a balance, cancel it and confirm a linked refund', async () => {
    await button('Операции').click();
    const food = page.locator('button.ledger-row').filter({ hasText: 'Еда на декабрь' });
    await food.click();
    await fill('amount', '30000');
    await fillDate('date', '2026-12-12');
    await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
    await page.locator('select[name=remainder]').selectOption('MOVE');
    await fillDate('nextDate', '2026-12-19');
    await button('Подтвердить выполнение').click();
    const pending = food.filter({ hasText: 'Частично' });
    await expect(pending).toContainText('20 000 ₽');
    await expect(pending).toContainText('19 дек');
    await pending.click();
    await expect(page.locator('input[name=amount]')).toHaveValue('20000');
    await button('Отменить остаток').click();
    await button('Подтвердить отмену').click();
    await expect(food).toHaveCount(1);
    await food.click();
    await button('Запланировать возврат').click();
    await fill('amount', '20000');
    await fillDate('date', '2026-12-12');
    await button('Запланировать возврат').click();
    const refund = food.filter({ hasText: 'Возврат' });
    await expect(refund).toContainText('20 000 ₽');
    await refund.click();
    await fillDate('date', '2026-12-12');
    await button('Подтвердить выполнение').click();
    await expect(refund).toContainText('Выполнена');
    await button('Счета').click();
    await pickAsOf('2026-12-12');
    await expect(page.locator('.metrics strong').first()).toHaveText('435 000 ₽');
  });
  await test.step('intraday gap changes when plans change order', async () => {
    await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    await button('Операции').click();
    for (const [name, amount] of [
      ['Аренда', '500000'],
      ['Аванс', '200000'],
    ]) {
      await page.locator('.ledger .add-op').click();
      if (name === 'Аванс') await button('Доход').click();
      await fill('name', name);
      await fill('amount', amount);
      await fillDate('date', '2027-01-15');
      await button('Сохранить').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await button('Прогноз').click();
    const grid = page.locator('.cal-grid');
    await expect(grid.locator('[data-date]')).toHaveCount(31);
    await grid.locator('[data-date="2026-12-13"] .cal-pick').click();
    await expect(page.locator('.cal-panel')).toContainText('13 декабря');
    await button('Добавить операцию').click();
    await expect(page.locator('dialog input[name=date]')).toHaveValue('2026-12-13');
    await page.keyboard.press('Escape');
    await page.locator('.cal-panel .dismiss').click();
    for (const [view, count] of [
      ['week', 7],
      ['day', 1],
      ['year', 12],
      ['month', 31],
    ]) {
      await page.getByLabel('Представление', { exact: true }).selectOption(view);
      await expect(page.locator('.cal-grid [data-date],.cal-year button')).toHaveCount(count);
    }
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/calendar-mobile.png' });
    await button('Вперёд на период').click();
    const gaps = page.locator('.cal-gaps');
    await expect(gaps.locator('summary').first()).toContainText('−128 000 ₽');
    await gaps.locator('summary').first().click();
    await gaps.getByRole('button', { name: '15 января ›' }).click();
    await page.locator('.cal-panel').getByRole('button', { name: 'Перенести' }).first().click();
    await fillDate('calMove', '2027-01-16');
    await expect(page.locator('dialog .cal-chart')).toBeVisible();
    await button('Подтвердить перенос').click();
    await expect(gaps).toHaveCount(0);
    await button('Отменить перенос').click();
    await expect(gaps.locator('summary').first()).toContainText('−128 000 ₽');
    await button('Назад на период').click();
    await page.getByLabel('Представление', { exact: true }).selectOption('list');
    await expect(page.locator('.month-row')).toHaveCount(12);
    const room = page.locator('.room-values strong');
    await expect(room.first()).toHaveText('169 999,50 ₽');
    await expect(room.last()).toHaveText('666 999,50 ₽');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/spending.png' });
    const horizon = page.locator('.spending-picker .period-trigger');
    const applySpending = async (name) => {
      const pop = await openPicker(horizon);
      await pop.getByRole('button', { name, exact: true }).click();
      await pop.getByRole('button', { name: 'Применить', exact: true }).click();
      await expect(pop).toHaveCount(0);
    };
    await applySpending('Ближайшие 30 дней');
    await expect(room.first()).toHaveText('169 999,50 ₽');
    {
      const pop = await openPicker(horizon);
      await pop.getByRole('button', { name: 'До зарплаты', exact: true }).click();
      await pop.getByLabel('Выберите ожидаемое поступление').selectOption({ index: 1 });
      await pop.getByRole('button', { name: 'Применить', exact: true }).click();
      await expect(pop).toHaveCount(0);
    }
    await expect(room.first()).toHaveText('0 ₽');
    {
      const pop = await openPicker(horizon);
      await pop.getByRole('button', { name: 'До выбранной даты', exact: true }).click();
      await goToDateMonth(pop, '2027-01');
      await pop.locator('[data-date="2027-01-15"]').click();
      await pop.getByRole('button', { name: 'Применить', exact: true }).click();
      await expect(pop).toHaveCount(0);
    }
    await expect(room.first()).toHaveText('0 ₽');
    await applyPeriod(page.locator('.cal-period .period-trigger'), '2026-12-01', '2029-11-30', 'months');
    await expect(page.locator('.month-row')).toHaveCount(36);
    await page.locator('.month-row').nth(1).click();
    const day = page.locator('[data-day="2027-01-15"]');
    await expect(day.locator('.day-row')).toContainText('−128 000 ₽');
    await expect(day.locator('.day-row')).toContainText('72 000 ₽');
    await day.scrollIntoViewIfNeeded();
    await expect(page.locator('.period-labels')).toBeInViewport();
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/forecast.png' });
    await day.locator('.earlier').click();
    await expect(day.locator('.day-row strong').first()).toHaveText('72 000 ₽');
    await expect(day.locator('.day-row strong').last()).toHaveText('72 000 ₽');
    await expect(room.first()).toHaveText('66 999,50 ₽');
    await page.locator('.cal-period .period-clear').click();
    await button('Счета').click();
  });
  await test.step('reuse a split purchase, filter by tag, and confirm two plans', async () => {
    await button('Операции').click();
    await page.locator('.ledger .add-op').click();
    await fill('name', 'Корзина покупок');
    await fill('amount', '8500');
    await fillDate('date', '2026-12-15');
    await fill('tags', 'Семья, Отпуск');
    await page.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
    await button('Разбить по категориям').click();
    await button('Ещё одна часть').click();
    for (const [i, label] of ['Продукты', 'Жильё', 'Дача'].entries()) {
      await page.locator('select[name=splitCategory]').nth(i).selectOption({ label });
      await page.locator('input[name=splitAmount]').nth(i).fill(['5000', '1500', '2000'][i]);
    }
    await button('Сохранить').click();
    const purchase = page.locator('button.ledger-row').filter({ hasText: 'Корзина покупок' });
    await purchase.click();
    await button('Сохранить как шаблон').click();
    await fill('templateName', 'Пример покупки');
    await button('Сохранить шаблон').click();
    await button('Шаблоны').click();
    await page.getByRole('button', { name: /Пример покупки/ }).click();
    await expect(page.locator('input[name=splitAmount]')).toHaveCount(3);
    await fillDate('date', '2026-12-16');
    await button('Сохранить').click();
    await expect(purchase).toHaveCount(2);
    await page.getByLabel('Тег', { exact: true }).selectOption('Отпуск');
    await expect(page.locator('button.ledger-row')).toHaveCount(2);
    await purchase.first().click();
    await button('Дублировать').click();
    await expect(page.locator('input[name=amount]')).toHaveValue('8500');
    await button('Закрыть').click();
    await button('Выбрать планы').click();
    await page.locator('select[name=action]').selectOption('CONFIRM');
    for (const input of await page.locator('.batch-list input').all()) await input.check();
    await button('Применить (2)').click();
    await expect(purchase.filter({ hasText: 'Выполнена' })).toHaveCount(2);
    await button('Счета').click();
  });
  await test.step('reconcile, inspect authorship, restore and archive a zero balance account', async () => {
    await pickAsOf('2026-12-12');
    await button('Добавить счёт').click();
    await fill('name', 'Сверка');
    await fill('balance', '103450');
    await fillDate('opening', '2026-01-01');
    await button('Сохранить').click();
    const account = page.locator('button.account-row').filter({ hasText: 'Сверка' });
    await account.click();
    await button('Сверить остаток').click();
    await fill('actualBalance', '100000');
    await fill('comment', 'Выписка');
    await expect(page.getByRole('dialog')).toContainText('−3 450 ₽');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/reconcile.png' });
    await button('Внести корректировку').click();
    await expect(account).toContainText('100 000 ₽');
    await button('Операции').click();
    const adjustment = page.locator('button.ledger-row').filter({ hasText: 'Корректировка баланса' });
    await expect(adjustment).toContainText('−3 450 ₽');
    await button('История операций').click();
    const history = page.locator('.history-item').filter({ hasText: 'Корректировка баланса' });
    await history.locator('summary').click();
    await expect(history.locator('summary')).toContainText('−3 450 ₽');
    await expect(history).toContainText(email);
    await expect(history).toContainText('Выписка');
    await history.locator('input').check();
    await button('В корзину (1)').click();
    await button('Подтвердить').click();
    await expect(adjustment).toHaveCount(0);
    await button('История операций').click();
    await button('Корзина').click();
    await history.locator('summary').click();
    await history.locator('input').check();
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/history.png' });
    await button('Восстановить (1)').click();
    await button('Подтвердить').click();
    await expect(adjustment).toHaveCount(1);
    await button('Счета').click();
    await account.click();
    await button('Сверить остаток').click();
    await fill('actualBalance', '0');
    await button('Внести корректировку').click();
    await expect(account.locator('strong')).toHaveText('0 ₽');
    await account.click();
    await button('Архивировать счёт').click();
    await button('Подтвердить').click();
    await expect(account).toContainText('В архиве');
    await account.click();
    await button('Подтвердить').click();
    await expect(account).not.toContainText('В архиве');
  });
  await test.step('Регулярные операции, описание расписания и переносы', async () => {
    await button('Операции').click();
    await page.locator('.ledger .add-op').click();
    await fill('name', 'Подписка');
    await fill('amount', '5000');
    await fillDate('date', '2027-01-31');
    const repeat = page.locator('input[name=repeat]');
    await repeat.check();
    const pane = page.locator('.series');
    await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
    await expect(pane).toContainText('28.02.2027');
    await expect(pane.locator('ol li')).toHaveCount(5);
    await expect(pane).toContainText('25 000 ₽');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/series.png' });
    await button('Сохранить').click();
    await expect(pane).toHaveCount(0);
    const subscription = page.locator('button.ledger-row').filter({ hasText: 'Подписка' });
    await expect(subscription).toBeVisible();
    await subscription.click();
    await button('Управлять серией').click();
    await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
    await expect(pane.locator('[name=slot]')).toHaveValue('2027-01-31');
    await page.keyboard.press('Escape');
    await button('Регулярные').click();
    await expect(pane).toContainText('Подписка');
    await expect(pane).toContainText('Повторяется 31-го числа каждого месяца');
    await button('Управлять серией').click();
    await fill('amount', '7500');
    await button('Применить изменения').click();
    await expect(pane).toHaveCount(0);
    await button('Регулярные').click();
    await expect(pane).toContainText('7 500 ₽');
    await button('Управлять серией').click();
    await pane.locator('[name=action]').selectOption('PAUSE');
    await fillDate('from', '2027-02-01');
    await fillDate('until', '2027-03-31');
    await button('Применить изменения').click();
    await expect(pane).toHaveCount(0);
    await button('Регулярные').click();
    await expect(pane).toContainText('Пауза');
    await page.keyboard.press('Escape');
    await button('Отклонить').click();
    await expect(page.locator('.calendar-notice')).toHaveCount(0);
    await page.locator('.ledger .add-op').click();
    await fill('name', 'Аванс');
    await fill('amount', '25000');
    await fillDate('date', '2027-01-01');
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
    await button('Сохранить').click();
    await expect(pane).toHaveCount(0);
    await button('Регулярные').click();
    await pane.getByRole('button', { name: 'Загрузить', exact: true }).click();
    await expect(pane).toContainText('Календарь России на 2027 год загружен');
    await page.keyboard.press('Escape');
    await expect(page.locator('.calendar-notice')).toContainText('01.01.2027 → 11.01.2027');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/calendar-notice.png' });
    await button('Понятно').click();
    await expect(page.locator('.calendar-notice')).toHaveCount(0);
  });
  await test.step('Кредитный план и снятие', async () => {
    await button('Счета').click();
    await button('Условия счёта').click();
    await fillDate('start', '2027-01-01');
    await fillDate('due0', '2027-01-11');
    await fill('bill0', '260000');
    await page.locator('select[name=source]').selectOption({ label: 'Зарплатный' });
    await page.locator('.credit-form summary').filter({ hasText: 'Лимит снятий' }).click();
    await fill('cap', '40000');
    await fill('feeRate', '3');
    await button('Сохранить').click();
    await button('Связать со снятием').click();
    await page.getByLabel('Связанное погашение').selectOption({ label: '11.01.2027 · 260 000 ₽' });
    await fill('value', '100000');
    await button('Сохранить').click();
    await expect(page.locator('.cards')).toContainText('18.01.2027');
    await expect(page.locator('.cards')).toContainText('1 800 ₽');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/cards.png' });
    await button('Сверить с банком').click();
    await fill('free', '35000');
    await fill('interest', '125');
    await button('Сравнить с прогнозом').click();
    await expect(page.getByRole('dialog')).toContainText('40 000 ₽ → 35 000 ₽');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/statement.png' });
    await button('Подтвердить сверку').click();
    await expect(page.locator('.cards')).toContainText('История сверок (1)');
    await expect(page.locator('.cards')).toContainText('Оценка процентов · 125 ₽');
  });
  await test.step('preview CSV, cancel, import once and round trip all three exports', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Операции').click();
    await applyPeriod(page.locator('.ledger-filters .period-trigger'), '2027-07-01', '2027-07-31', 'months');
    const dialog = page.locator('dialog');
    const upload = async (file) => {
      await button('Импорт').click();
      await dialog.locator('input[type=file]').setInputFiles(file);
      if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/mapping.png' });
      await button('Предпросмотр').click();
      await expect(dialog).toContainText('Проверка операций');
    };
    const source = {
      name: 'plans.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Дата;Сумма;Название;Комментарий\r\n15.07.2027;"-1 230,09";"Кафе; июль";"=1+2"\r\n16.07.2027;9900000000000000,01;Взнос;Тест\r\n31.02.2027;50;Ошибка;',
      ),
    };
    await upload(source);
    await expect(dialog).toContainText('Ошибки · 1');
    await expect(dialog).toContainText('−1 230,09 ₽');
    await dialog.locator('.dismiss').click();
    await expect(page.locator('.ledger-row').filter({ hasText: 'Кафе; июль' })).toHaveCount(0);
    await upload(source);
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/import.png' });
    await button('Подтвердить импорт').click();
    await expect(dialog).toContainText('Добавлено операций · 2');
    await dialog.locator('.dismiss').click();
    await expect(page.locator('.ledger-row').filter({ hasText: 'Кафе; июль' })).toHaveCount(1);
    await button('Экспорт').click();
    await applyPeriod(dialog.locator('.file-period .period-trigger'), '2027-07-15', '2027-07-16');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/export.png' });
    const files = {};
    for (const format of ['json', 'csv', 'xlsx']) {
      await page.getByLabel('Формат файла').selectOption(format);
      const event = page.waitForEvent('download');
      await button('Скачать файл').click();
      const download = await event;
      files[format] = await readFile(await download.path());
      if (process.env.MINTYFLOW_PREVIEW) await download.saveAs('test-results/exchange.' + format);
    }
    const result = JSON.parse(files.json.toString()).operations;
    expect(result).toHaveLength(3);
    expect(result.some((r) => r.amount === '990000000000000001')).toBe(true);
    expect(result.some((r) => r.amount === '-123009' && r.name === 'Кафе; июль')).toBe(true);
    expect(result.some((r) => r.amount === '-2500000' && r.name === 'Аванс')).toBe(true);
    expect(files.csv.toString()).toContain("'=1+2");
    await dialog.locator('.dismiss').click();
    await upload({
      name: 'repeat.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: files.xlsx,
    });
    await expect(dialog).toContainText('Возможные дубликаты · 3');
    await expect(button('Подтвердить импорт')).toBeDisabled();
    await dialog.locator('.dismiss').click();
    await button('Счета').click();
  });
  await test.step('December cash gap on desktop and mobile', () => december(page));
  await button('Мой аккаунт').click();
  await button('Безопасность').click();
  await button('Добавить ключ').click();
  await fill('password', password);
  await button('Подтвердить').click();
  await expect(button('Удалить ключ')).toBeVisible();
  await button('Назад').click();
  await button('Мой аккаунт').click();
  await button('Выйти').click();
  await button('Войти с ключом доступа').click();
  await button('Мой аккаунт').click();
  await button('Устройства и PIN').click();
  await button('Настроить PIN').click();
  await fill('name', 'Тестовый телефон');
  await fill('pin', '012345');
  await fill('repeat', '012345');
  await fill('password', password);
  await button('Запомнить устройство').click();
  await button('Мой аккаунт').click();
  await button('Заблокировать').click();
  await fill('pin', '012345');
  await button('Разблокировать').click();
  await expect(page.getByText(email)).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText(email)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Нет подключения к серверу')).toBeVisible();
  const paths = await page.evaluate(async () => {
    const keys = await caches.keys();
    const files = await Promise.all(keys.map(async (key) => (await caches.open(key)).keys()));
    return files.flat().map((request) => new URL(request.url).pathname);
  });
  expect(paths).toContain('/');
  expect(paths.every((path) => path === '/' || path.startsWith('/assets/'))).toBe(true);
  await context.setOffline(false);
  await expect(page.getByText(email)).toBeVisible({ timeout: 15000 });

  const other = await browser.newPage();
  try {
    await other.goto('http://localhost:14173/');
    await other.locator('input[name=email]').fill(email);
    await other.locator('input[name=password]').fill(password);
    await other.getByRole('button', { name: 'Войти', exact: true }).click();
    await other.getByRole('button', { name: 'Мой аккаунт', exact: true }).click();
    await other.getByRole('button', { name: 'Устройства и PIN' }).click();
    await other.getByRole('button', { name: 'Завершить сеанс' }).click();
    await expect(other.getByText('Тестовый телефон')).toHaveCount(0);
    await page.reload();
    await expect(button('Войти')).toBeVisible();
  } finally {
    await other.close();
  }
});
