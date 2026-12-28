import { BASE_URL } from './config.mjs';
import { accountContent, selectPanel } from './account-page.mjs';
import { button, expect, fill, test } from './fixtures.mjs';
import { brandLink, expectPath, pathNav, readPathLabels } from './screen-path-helpers.mjs';

test.use({ locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

async function openDirtyRules(page, portfolio) {
  const account = portfolio.account('Зарплатный');
  await page.goto(`/accounts/${portfolio.id}/${account.id}`);
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Настройки', exact: true }).click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
  await selectPanel(page, 'rules');
  const url = `/accounts/${portfolio.id}/${account.id}/settings/rules`;
  await expect(page).toHaveURL(url);
  const content = accountContent(page);
  await expect(content.getByRole('heading', { level: 2, name: 'Правила учёта' })).toBeVisible();
  const savings = content.locator('[name=savings]');
  await savings.selectOption('true');
  await expect(savings).toHaveValue('true');
  return { account, url, savings };
}

async function openDirtyRulesWithHistoryStack(page, portfolio) {
  const account = portfolio.account('Зарплатный');
  await page.goto(`/accounts/${portfolio.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: /^Зарплатный/ })
    .first()
    .click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}`);
  await page.getByRole('tab', { name: 'Настройки', exact: true }).click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
  await selectPanel(page, 'rules');
  const url = `/accounts/${portfolio.id}/${account.id}/settings/rules`;
  await expect(page).toHaveURL(url);
  const content = accountContent(page);
  await expect(content.getByRole('heading', { level: 2, name: 'Правила учёта' })).toBeVisible();
  const savings = content.locator('[name=savings]');
  await savings.selectOption('true');
  await expect(savings).toHaveValue('true');
  return { account, url, savings };
}

test('unsaved account settings guard path, brand and menu links; stay keeps state and continue pushes once', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { account, url, savings } = await openDirtyRules(page, portfolio);
  const nav = pathNav(page);
  const menuButton = button(page.locator('nav.workspace-nav'), 'Операции');
  const targets = [
    {
      name: 'ancestor account',
      opener: nav.getByRole('link', { name: account.name, exact: true }),
    },
    { name: 'brand', opener: brandLink(page) },
    { name: 'menu operations', opener: menuButton },
  ];

  for (const target of targets) {
    const lengthBefore = await page.evaluate(() => globalThis.history.length);
    const labelsBefore = await readPathLabels(page);
    await target.opener.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog, target.name).toHaveCount(1);
    await expect(dialog, target.name).toContainText('Есть несохранённые изменения');
    await button(page, 'Остаться').click();
    await expect(dialog, target.name).toHaveCount(0);
    await expect(page, target.name).toHaveURL(url);
    expect(await readPathLabels(page), target.name).toEqual(labelsBefore);
    await expect(savings, target.name).toHaveValue('true');
    await expect(target.opener, target.name).toBeFocused();
    expect(await page.evaluate(() => globalThis.history.length), target.name).toBe(lengthBefore);
  }

  const lengthBeforeContinue = await page.evaluate(() => globalThis.history.length);
  await brandLink(page).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await button(page, 'Продолжить').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBeforeContinue + 1);
});

test('browser back guard keeps draft, focus and history on stay and leaves without extra history on continue', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { account, url, savings } = await openDirtyRules(page, portfolio);
  const lengthBefore = await page.evaluate(() => globalThis.history.length);
  await page.goBack();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Есть несохранённые изменения');
  await button(page, 'Остаться').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(url);
  await expect(savings).toHaveValue('true');
  await expect(savings).toBeFocused();
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);

  await page.goBack();
  await expect(dialog).toHaveCount(1);
  await button(page, 'Продолжить').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeVisible();
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);
});

test('browser forward guard restores history on stay and opens target on continue', async ({ page, portfolio }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = portfolio.account('Зарплатный');
  await page.goto(`/accounts/${portfolio.id}`);
  await page
    .getByRole('button', { name: /^Зарплатный/ })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Настройки', exact: true }).click();
  await selectPanel(page, 'rules');
  const rulesUrl = `/accounts/${portfolio.id}/${account.id}/settings/rules`;
  const baseUrl = `/accounts/${portfolio.id}/${account.id}/settings`;
  await expect(page).toHaveURL(rulesUrl);
  const savings = accountContent(page).locator('[name=savings]');
  await savings.selectOption('true');
  await expect(savings).toHaveValue('true');

  await page.goBack();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await button(page, 'Продолжить').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(baseUrl);
  const lengthBefore = await page.evaluate(() => globalThis.history.length);
  const nameInput = accountContent(page).locator('input[name=name]');
  await nameInput.fill('Черновик имени');

  await page.goForward();
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Есть несохранённые изменения');
  await button(page, 'Остаться').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(baseUrl);
  await expect(nameInput).toHaveValue('Черновик имени');
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);

  await page.goForward();
  await expect(dialog).toHaveCount(1);
  await button(page, 'Продолжить').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(rulesUrl);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки', 'Правила учёта']);
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);
});

test('dismissing beforeunload keeps the draft while accepting reload leaves the page', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = portfolio.account('Зарплатный');
  const settingsUrl = `/accounts/${portfolio.id}/${account.id}/settings`;
  await page.goto(settingsUrl);
  const input = accountContent(page).locator('input[name=name]');
  await input.fill('Новое имя');

  const dialogs = [];
  let accept = false;
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'beforeunload') {
      dialogs.push(dialog.type());
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    } else {
      await dialog.dismiss();
    }
  });

  const dismissed = page.reload({ timeout: 2000 }).catch(() => undefined);
  await expect.poll(() => dialogs.length).toBe(1);
  await dismissed;
  await expect(input).toHaveValue('Новое имя');

  accept = true;
  await page.reload();
  await expect.poll(() => dialogs.length).toBe(2);
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeVisible();
  await expect(accountContent(page).locator('input[name=name]')).toHaveValue(account.name);
});

async function triggerRapidBack(page) {
  await page.evaluate(() => {
    globalThis.history.back();
    globalThis.history.back();
    globalThis.history.back();
  });
}

test('rapid browser back presses show one dialog, keep the screen on stay and do not cycle', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { url, savings } = await openDirtyRulesWithHistoryStack(page, portfolio);
  const lengthBefore = await page.evaluate(() => globalThis.history.length);
  await triggerRapidBack(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Есть несохранённые изменения');
  await page.waitForTimeout(350);
  await expect(dialog).toHaveCount(1);
  await button(page, 'Остаться').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(url);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки', 'Правила учёта']);
  await expect(savings).toHaveValue('true');
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);
  await page.waitForTimeout(350);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(url);
});

test('extra browser traversal while confirmation is open keeps one dialog and restores outcome', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { url } = await openDirtyRulesWithHistoryStack(page, portfolio);
  const lengthBefore = await page.evaluate(() => globalThis.history.length);
  await triggerRapidBack(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Есть несохранённые изменения');
  await page.waitForTimeout(350);
  await expect(dialog).toHaveCount(1);
  await page.evaluate(() => globalThis.history.forward());
  await page.waitForTimeout(100);
  await expect(dialog).toHaveCount(1);
  await page.evaluate(() => globalThis.history.back());
  await page.waitForTimeout(350);
  await expect(dialog).toHaveCount(1);
  await expect(page).toHaveURL(url);
  await button(page, 'Остаться').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(url);
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);
  await page.waitForTimeout(350);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(url);
});

test('rapid browser back presses open the first target after accept without extra entries', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { account } = await openDirtyRulesWithHistoryStack(page, portfolio);
  const lengthBefore = await page.evaluate(() => globalThis.history.length);
  await triggerRapidBack(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Есть несохранённые изменения');
  await button(page, 'Продолжить').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки']);
  await expect(accountContent(page).getByRole('heading', { level: 2, name: 'Название и значок' })).toBeVisible();
  expect(await page.evaluate(() => globalThis.history.length)).toBe(lengthBefore);
  await page.waitForTimeout(350);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
});

test('dirty account form triggers beforeunload on reload and external navigation, clean form does not', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = portfolio.account('Зарплатный');
  const settingsUrl = `/accounts/${portfolio.id}/${account.id}/settings`;
  await page.goto(settingsUrl);
  const content = accountContent(page);
  const input = content.locator('input[name=name]');
  await expect(input).toHaveValue(account.name);
  await input.fill('Черновик имени');

  const beforeUnloadDialogs = [];
  let mode = 'dismiss';
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'beforeunload') {
      beforeUnloadDialogs.push(dialog.type());
      if (mode === 'dismiss') await dialog.dismiss();
      else await dialog.accept();
    } else {
      await dialog.dismiss();
    }
  });

  const reloadAttempt = page.reload({ timeout: 2000 }).catch(() => undefined);
  await expect.poll(() => beforeUnloadDialogs.length).toBe(1);
  await reloadAttempt;
  await expect(input).toHaveValue('Черновик имени');
  await expect(page).toHaveURL(settingsUrl);
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeVisible();

  const externalAttempt = page.goto('https://example.invalid/leave', { timeout: 2000 }).catch(() => undefined);
  await expect.poll(() => beforeUnloadDialogs.length).toBe(2);
  await externalAttempt;
  await expect(input).toHaveValue('Черновик имени');
  await expect(page).toHaveURL(settingsUrl);

  await button(content, 'Сохранить').click();
  await expect(
    page.getByText('Изменения сохранены', { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page).toHaveURL(settingsUrl);
  const dialogsBeforeCleanReload = beforeUnloadDialogs.length;
  await page.reload();
  expect(beforeUnloadDialogs.length).toBe(dialogsBeforeCleanReload);
  await expect(page.getByRole('heading', { level: 1, name: 'Черновик имени', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Черновик имени', 'Настройки']);
});

test('protected address without session returns after login, while explicit logout clears the return target', async ({
  browser,
  user,
  portfolio,
}) => {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1440, height: 900 },
  });
  const guest = await context.newPage();
  try {
    const target = `/calendar?portfolio=${portfolio.id}#fragment`;
    await guest.goto(target);
    await expect(guest.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await expect(guest).toHaveURL((url) => {
      return (
        url.pathname === '/calendar' &&
        url.searchParams.get('portfolio') === portfolio.id &&
        url.hash === '#fragment'
      );
    });
    await expect(guest.getByRole('navigation', { name: 'Путь экрана' })).toHaveCount(0);

    await guest.locator('input[name=email]').fill(user.email);
    await guest.locator('input[name=password]').fill(user.password);
    await button(guest, 'Войти').click();
    await expect(guest).toHaveURL((url) => {
      return (
        url.pathname === '/calendar' &&
        url.searchParams.get('portfolio') === portfolio.id &&
        url.hash === '#fragment'
      );
    });
    await expect(guest.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
    await expectPath(guest, ['MintyFlow', 'Календарь']);

    await button(guest, 'Выйти').click();
    await expect(guest.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await expect(guest).toHaveURL((url) => url.pathname === '/' && url.search === '' && url.hash === '');

    await guest.locator('input[name=email]').fill(user.email);
    await guest.locator('input[name=password]').fill(user.password);
    await button(guest, 'Войти').click();
    await expect(guest.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await expect(guest).toHaveURL((url) => url.pathname === '/' && url.search === '' && url.hash === '');
    await expectPath(guest, ['MintyFlow']);
  } finally {
    await context.close();
  }
});

test('session guard still clears old target when logout is started from a protected screen', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = portfolio.account('Зарплатный');
  await page.goto(`/accounts/${portfolio.id}/${account.id}/settings/rules`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки', 'Правила учёта']);
  await button(page, 'Выйти').click();
  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
  await expect(page).toHaveURL('/');
});

test('401 during a portfolio request hides protected data and restores the path, query and hash after login', async ({
  page,
  context,
  user,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const target = `/operations?portfolio=${portfolio.id}#fragment`;
  await page.goto(target);
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expect(page).toHaveURL(target);

  await page.locator('nav.workspace-nav').getByRole('button', { name: 'Операция', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByText('Дополнительные параметры', { exact: true }).click();
  await fill(page, 'name', 'Операция после отзыва');
  await fill(page, 'amount', '100');

  await context.clearCookies();
  await button(page, 'Сохранить').click();

  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
  await expect(page).toHaveURL(target);
  await expect(page.getByRole('navigation', { name: 'Путь экрана' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toHaveCount(0);
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.locator('input[name=email]').fill(user.email);
  await page.locator('input[name=password]').fill(user.password);
  await button(page, 'Войти').click();
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expect(page).toHaveURL((url) => {
    return (
      url.pathname === '/operations' &&
      url.searchParams.get('portfolio') === portfolio.id &&
      url.hash === '#fragment'
    );
  });
});
