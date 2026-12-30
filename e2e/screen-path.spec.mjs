import { randomUUID } from 'node:crypto';
import { request as playwrightRequest } from '@playwright/test';
import { ADMIN_STATE, BASE_URL } from './config.mjs';
import { seedDecember } from './december.mjs';
import { accountContent, savePanel, selectPanel } from './account-page.mjs';
import {
  addAccount,
  addOperation,
  apiGet,
  apiPost,
  button,
  confirmOperation,
  createPortfolio,
  expect,
  fill,
  getPortfolios,
  goToSection,
  pwaManifest,
  telegramInitData,
  test,
} from './fixtures.mjs';
import {
  brandLink,
  expectCurrentPath,
  expectMessage,
  expectPath,
  expectPathLink,
  pathNav,
} from './screen-path-helpers.mjs';

test.use({ locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

const today = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

test('brand shows MintyFlow, returns home and clears the home scope', async ({ page, portfolio }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expectPath(page, ['MintyFlow']);
  const brand = brandLink(page);
  await expect(brand).toHaveAttribute('href', '/');
  await expect(brand).toHaveAttribute('aria-current', 'page');
  await expectCurrentPath(page, 'MintyFlow');

  await page.evaluate(() => {
    globalThis.__screenPathMarker = 'alive';
  });
  const historyLength = await page.evaluate(() => globalThis.history.length);
  await brand.click();
  await expect(page).toHaveURL('/');
  expect(await page.evaluate(() => globalThis.history.length)).toBe(historyLength);
  expect(await page.evaluate(() => globalThis.__screenPathMarker)).toBe('alive');

  await page.goto('/operations');
  await expectPath(page, ['MintyFlow', 'Операции']);
  await page.evaluate(() => {
    globalThis.__screenPathMarker = 'alive';
  });
  await brandLink(page).click();
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);
  expect(await page.evaluate(() => globalThis.__screenPathMarker)).toBe('alive');

  await page.goto(`/?scope=${portfolio.id}`);
  await expect(page).toHaveURL((url) => url.searchParams.get('scope') === portfolio.id);
  await expectPath(page, ['MintyFlow']);
  await expectCurrentPath(page, 'MintyFlow');
  await brandLink(page).click();
  await expect(page).toHaveURL('/');
  expect(new URL(page.url()).search).toBe('');
});

test('portfolio heading receives focus on entry and ancestor click, Back restores the account row', async ({
  page,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const heading = page.locator('.detail h1');
  const row = page.locator(`[data-account-id="${account.id}"]`);
  await page.goto(`/accounts/${portfolio.id}`);
  await expect(heading).toBeFocused();
  await page.reload();
  await expect(heading).toBeFocused();
  await row.click();
  await expectCurrentPath(page, account.name);
  await page.evaluate(() => {
    document.addEventListener('focusin', (event) => {
      if (event.target.matches('.detail h1')) document.body.dataset.portfolioHeadingFocused = 'true';
    });
  });
  await page.goBack();
  await expect(row).toBeFocused();
  await expect(page.locator('body')).not.toHaveAttribute('data-portfolio-heading-focused', 'true');
  await row.click();
  await pathNav(page).getByRole('link', { name: 'Семья', exact: true }).click();
  await expect(heading).toBeFocused();
});

test('account named MintyFlow has a distinct document title', async ({ page, user, portfolio }) => {
  const account = await addAccount(user.api, portfolio.id, { name: 'MintyFlow', base: 'DEBIT', balance: '1000' });
  await page.goto(`/accounts/${portfolio.id}/${account.id}`);
  await expect(page).toHaveTitle('MintyFlow — MintyFlow');
  await brandLink(page).click();
  await expect(page).toHaveTitle('MintyFlow');
});

test('account screen and its settings show the header path instead of the old account navigation', async ({
  page,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/accounts/${portfolio.id}/${account.id}`);
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name]);
  await expectPathLink(page, 'Портфели', '/accounts');
  await expectPathLink(page, 'Семья', `/accounts/${portfolio.id}`);
  await expectCurrentPath(page, account.name);
  await expect(page.getByRole('button', { name: 'К списку счетов', exact: true })).toHaveCount(0);
  await expect(page.getByText('К списку счетов', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Путь к счёту' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Настройки', exact: true }).click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки']);
  await expectPathLink(page, account.name, `/accounts/${portfolio.id}/${account.id}`);
  await expectCurrentPath(page, 'Настройки');
  const settingsHeading = accountContent(page).getByRole('heading', { level: 2, name: 'Название и значок' });
  await expect(settingsHeading).toBeVisible();
  await expect(settingsHeading).toBeFocused();

  await pathNav(page).getByRole('link', { name: account.name, exact: true }).click();
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name]);
  await expect(page.getByRole('tab', { name: 'Обзор', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeFocused();
});

test('accounts root lists active portfolios before archived ones with roles and return focus', async ({
  page,
  user,
}) => {
  const first = await createPortfolio(user.api, { name: 'Активный первый' });
  const second = await createPortfolio(user.api, { name: 'Активный второй' });
  const archived = await createPortfolio(user.api, { name: 'Архивный портфель' });
  await apiPost(user.api, `/api/portfolios/${archived.id}/lifecycle`, { action: 'ARCHIVE' });
  await addAccount(user.api, first.id, { name: 'Скрытый счёт', base: 'DEBIT', balance: '123456' });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/accounts');
  const heading = page.getByRole('heading', { level: 1, name: 'Портфели', exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expectPath(page, ['MintyFlow', 'Портфели']);
  await expectCurrentPath(page, 'Портфели');
  await expect(pathNav(page).getByRole('link', { name: 'Портфели', exact: true })).toHaveCount(0);

  const list = page.getByRole('list', { name: 'Доступные портфели' });
  await expect(list).toBeVisible();
  const hrefs = await list.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  expect(hrefs).toContain(`/accounts/${first.id}`);
  expect(hrefs).toContain(`/accounts/${second.id}`);
  expect(hrefs).toContain(`/accounts/${archived.id}`);
  expect(hrefs.indexOf(`/accounts/${archived.id}`)).toBeGreaterThan(hrefs.indexOf(`/accounts/${first.id}`));
  expect(hrefs.indexOf(`/accounts/${archived.id}`)).toBeGreaterThan(hrefs.indexOf(`/accounts/${second.id}`));

  const activeLink = list.getByRole('link', { name: /Активный первый/ });
  await expect(activeLink).toContainText('Владелец');
  await expect(activeLink).not.toContainText('В архиве');
  const archivedLink = list.getByRole('link', { name: /Архивный портфель/ });
  await expect(archivedLink).toContainText('Владелец');
  await expect(archivedLink).toContainText('В архиве');
  await expect(page.getByText('Скрытый счёт', { exact: true })).toHaveCount(0);
  await expect(page.getByText('123 456 ₽')).toHaveCount(0);

  await activeLink.click();
  await expect(page).toHaveURL(`/accounts/${first.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Активный первый']);
  await page.goBack();
  await expect(page).toHaveURL('/accounts');
  await expect(activeLink).toBeFocused();
});

test('accounts root keeps a single portfolio on /accounts without auto-redirect', async ({ page, portfolio }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/accounts');
  await expect(page.getByRole('heading', { level: 1, name: 'Портфели', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели']);
  await expect(page).toHaveURL('/accounts');
  const list = page.getByRole('list', { name: 'Доступные портфели' });
  await expect(list.getByRole('link')).toHaveCount(1);
  const link = list.getByRole('link', { name: /Семья/ });
  await expect(link).toHaveAttribute('href', `/accounts/${portfolio.id}`);
  await expect(link).toContainText('Владелец');
  await expect(link).not.toContainText('В архиве');
});

test('accounts root with only archived portfolios shows the archived list', async ({ page, user }) => {
  const archived = await createPortfolio(user.api, { name: 'Только архивный' });
  await apiPost(user.api, `/api/portfolios/${archived.id}/lifecycle`, { action: 'ARCHIVE' });
  await page.goto('/accounts');
  await expect(page.getByRole('heading', { level: 1, name: 'Портфели', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Пока нет портфелей', exact: true })).toHaveCount(0);
  const link = page.getByRole('list', { name: 'Доступные портфели' }).getByRole('link', {
    name: /Только архивный/,
  });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', `/accounts/${archived.id}`);
  await expect(link).toContainText('В архиве');
});

test('accounts root empty state creates a portfolio and keeps the root on cancel', async ({ page, user }) => {
  expect(await getPortfolios(user.api)).toEqual([]);
  await page.goto('/accounts');
  await expect(page.getByRole('heading', { level: 1, name: 'Портфели', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели']);
  await expect(page.getByRole('heading', { name: 'Пока нет портфелей', exact: true })).toBeVisible();
  const create = button(page, 'Создать портфель');
  await expect(create).toBeVisible();

  await create.click();
  await expect(page).toHaveURL('/accounts/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  await expect(page.locator('input[name=name]')).toBeFocused();
  await expectPath(page, ['MintyFlow', 'Портфели', 'Новый портфель']);
  await button(page, 'Отмена').click();
  await expect(page).toHaveURL('/accounts');

  await create.click();
  await page.locator('input[name=name]').fill('Новый портфель');
  await button(page, 'Сохранить').click();
  await expect(page).toHaveURL((url) => /^\/accounts\/[0-9a-f-]{36}$/.test(url.pathname));
  await expect(page.getByRole('heading', { level: 1, name: 'Новый портфель', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели', 'Новый портфель']);
});

test('account settings path shows sections, survives reload, saves and returns to base section', async ({
  page,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const base = `/accounts/${portfolio.id}/${account.id}/settings`;
  const path = ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки'];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base);
  await expectPath(page, path);
  await expectCurrentPath(page, 'Настройки');
  await expect(accountContent(page).getByRole('heading', { level: 2, name: 'Название и значок' })).toBeVisible();

  await selectPanel(page, 'rules');
  await expect(page).toHaveURL(`${base}/rules`);
  await expectPath(page, [...path, 'Правила учёта']);
  await expectPathLink(page, 'Настройки', base);
  await expectCurrentPath(page, 'Правила учёта');
  await expect(accountContent(page).getByRole('heading', { level: 2, name: 'Правила учёта' })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(`${base}/rules`);
  await expectPath(page, [...path, 'Правила учёта']);
  await expect(accountContent(page).getByRole('heading', { level: 2, name: 'Правила учёта' })).toBeVisible();

  await pathNav(page).getByRole('link', { name: 'Настройки', exact: true }).click();
  await expect(page).toHaveURL(base);
  await expectPath(page, path);
  await expect(accountContent(page).getByRole('heading', { level: 2, name: 'Название и значок' })).toBeVisible();

  await fill(page, 'name', 'Зарплатная карта');
  await savePanel(page);
  await expect(page).toHaveURL(base);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатная карта', 'Настройки']);
  await page.reload();
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатная карта', 'Настройки']);
  await expect(page.getByRole('heading', { level: 1, name: 'Зарплатная карта', exact: true })).toBeVisible();
});

test('settings root lists sections on desktop and phone and opens account without redirect', async ({
  page,
  user,
}) => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Настройки', exact: true })).toBeVisible();
    await expectPath(page, ['MintyFlow', 'Настройки']);
    const root = page.locator('.settings-root');
    await expect(root).toBeVisible();
    for (const [label, href] of [
      ['Мой аккаунт', '/settings/account'],
      ['Безопасность', '/settings/security'],
      ['Устройства и действия', '/settings/devices'],
      ['Уведомления', '/settings/notifications'],
      ['Telegram-уведомления', '/settings/telegram'],
      ['Архив данных', '/settings/data'],
    ]) {
      const link = root.getByRole('link', { name: label, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', href);
    }
    for (const [label, href] of [
      ['Визуализация', '/settings/appearance'],
      ['Помощь и знакомство', '/settings/help'],
      ['О программе', '/settings/about'],
    ]) {
      const card = root.locator(`a.settings-standalone-card[href="${href}"]`);
      await expect(card).toBeVisible();
      await expect(card).toContainText(label);
    }
    await expect(root.getByRole('link', { name: 'Администрирование', exact: true })).toHaveCount(0);
    await expect(root.getByRole('link', { name: 'Опасная зона', exact: true })).toHaveCount(0);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings/account');
  await expect(page).toHaveURL('/settings/account');
  await expectPath(page, ['MintyFlow', 'Настройки', 'Мой аккаунт']);
  await expect(page.getByRole('heading', { level: 2, name: /^(Мой аккаунт|Аккаунт)$/ })).toBeVisible();

  await page.goto('/');
  await page
    .getByRole('button', { name: new RegExp(user.email) })
    .first()
    .click();
  await expect(page).toHaveURL('/settings/account');
  await expectPath(page, ['MintyFlow', 'Настройки', 'Мой аккаунт']);

  await page.goto('/settings');
  await page.locator('.settings-root').getByRole('link', { name: 'Безопасность', exact: true }).click();
  await expect(page).toHaveURL('/settings/security');
  await expectPath(page, ['MintyFlow', 'Настройки', 'Безопасность']);
});

test('mobile settings open sections as history entries and return to the list with push history', async ({
  page,
  context,
  user,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: new RegExp(user.email) })).toBeVisible();
  await page.locator('.settings-root').getByRole('link', { name: 'Безопасность', exact: true }).click();
  await expect(page).toHaveURL('/settings/security');
  await expectPath(page, ['MintyFlow', 'Настройки', 'Безопасность']);
  const back = page
    .getByRole('navigation', { name: 'Путь экрана' })
    .getByRole('link', { name: 'Настройки', exact: true });
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute('href', '/settings');
  await back.click();
  await expect(page).toHaveURL('/settings');
  const forwardHistory = await page.context().newCDPSession(page);
  try {
    await forwardHistory.send('Page.enable');
    const navigation = await forwardHistory.send('Page.getNavigationHistory');
    expect(navigation.currentIndex).toBe(navigation.entries.length - 1);
  } finally {
    await forwardHistory.detach().catch(() => undefined);
  }
  await page.goBack();
  await expect(page).toHaveURL('/settings/security');
  await page.goForward();
  await expect(page).toHaveURL('/settings');

  const direct = await context.newPage();
  try {
    await direct.setViewportSize({ width: 390, height: 844 });
    await direct.goto('/settings/security');
    await expectPath(direct, ['MintyFlow', 'Настройки', 'Безопасность']);
    await direct
      .getByRole('navigation', { name: 'Путь экрана' })
      .getByRole('link', { name: 'Настройки', exact: true })
      .click();
    await expect(direct).toHaveURL('/settings');
    await direct.goBack();
    await expect(direct).toHaveURL('/settings/security');
    await direct.goForward();
    await expect(direct).toHaveURL('/settings');
  } finally {
    await direct.close();
  }
});

test('legacy account links redirect by replace, including settings sections, unknown values and hash', async ({
  page,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const p = portfolio.id;
  const a = account.id;
  const cases = [
    {
      legacy: `/?portfolio=${p}&account=${a}&tab=overview`,
      target: `/accounts/${p}/${a}`,
      path: ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный'],
    },
    {
      legacy: `/?portfolio=${p}&account=${a}&tab=settings`,
      target: `/accounts/${p}/${a}/settings`,
      path: ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки'],
    },
    {
      legacy: `/?portfolio=${p}&account=${a}&tab=settings&section=main`,
      target: `/accounts/${p}/${a}/settings`,
      path: ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки'],
    },
    {
      legacy: `/?portfolio=${p}&account=${a}&tab=settings&section=rules`,
      target: `/accounts/${p}/${a}/settings/rules`,
      path: ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки', 'Правила учёта'],
    },
    {
      legacy: `/?portfolio=${p}`,
      target: `/accounts/${p}`,
      path: ['MintyFlow', 'Портфели', 'Семья'],
    },
  ];

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const item of cases) {
    await page.goto('/');
    await page.goto(item.legacy);
    await expect(page).toHaveURL(item.target);
    await expectPath(page, item.path);
    await page.goBack();
    await expect(page).toHaveURL('/');
  }

  await page.goto('/');
  await page.goto(`/?portfolio=${p}&account=${a}&tab=settings&section=rules#fragment`);
  await expect(page).toHaveURL((url) => {
    return url.pathname === `/accounts/${p}/${a}/settings/rules` && url.hash === '#fragment';
  });
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки', 'Правила учёта']);

  await page.goto('/');
  await page.goto(`/?portfolio=${p}&account=${a}&tab=unknown`);
  await expect(page).toHaveURL(`/accounts/${p}/${a}`);
  await expectMessage(page, 'Ссылка устарела');

  await page.goto('/');
  await page.goto(`/?portfolio=${p}&account=${a}&tab=settings&section=unknown`);
  await expect(page).toHaveURL(`/accounts/${p}/${a}/settings`);
  await expectMessage(page, /^Раздел (не найден|настроек счёта недоступен|недоступен)$/);

  await page.goto('/');
  await page.goto(`/?portfolio=${p}&account=${a}&section=rules`);
  await expect(page).toHaveURL(`/accounts/${p}/${a}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный']);

  await page.goto('/');
  await page.goto(`/?portfolio=${p}&account=${a}&tab=settings&section=RULES`);
  await expect(page).toHaveURL(`/accounts/${p}/${a}/settings/rules`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки', 'Правила учёта']);

  await page.goto('/');
  await page.goto(`/?portfolio=${p}&account=not-a-uuid`);
  await expect(page).toHaveURL(`/accounts/${p}`);
  await expectMessage(page, 'Счёт не найден в этом портфеле');

  await page.goto('/');
  await page.goto(`/?account=${a}`);
  await expect(page).toHaveURL('/accounts');
  await expectMessage(page, 'Счёт не найден');

  await page.goto('/');
  await page.goto(`/?operation=not-a-uuid&portfolio=${p}`);
  await expect(page).toHaveURL(`/accounts/${p}`);
  await expectMessage(page, /Операция не найдена/);
});

test('legacy operation links prioritize operation, keep portfolio and show operation errors', async ({
  page,
  user,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const operation = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '500',
    date: today(),
    accountId: account.id,
  });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/');
  await page.goto(
    `/?portfolio=${portfolio.id}&account=${account.id}&tab=settings&section=rules&operation=${operation.id}`,
  );
  await expect(page).toHaveURL((url) => {
    return (
      url.pathname === '/operations' &&
      url.searchParams.get('operation') === operation.id &&
      url.searchParams.get('portfolio') === portfolio.id &&
      !url.searchParams.has('account') &&
      !url.searchParams.has('tab') &&
      !url.searchParams.has('section')
    );
  });
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(`/operations?portfolio=${portfolio.id}`);

  await page.goto('/');
  await page.goto(`/?operation=${operation.id}`);
  await expect(page).toHaveURL(`/operations?operation=${operation.id}`);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/');
  await page.goto(`/?operation=not-a-uuid&portfolio=${portfolio.id}&account=${account.id}`);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}`);
  await expectMessage(page, /Операция не найдена/);
});

test('portfolio selection is read from route query and transfers between sections while brand clears it', async ({
  page,
  user,
  portfolio,
}) => {
  const second = await createPortfolio(user.api, { name: 'Дача' });
  const secondAccount = await addAccount(user.api, second.id, {
    name: 'Карта Дачи',
    base: 'DEBIT',
    balance: '1000',
  });
  const date = today();
  await addOperation(user.api, portfolio.id, {
    name: 'Операция Семьи',
    kind: 'EXPENSE',
    amount: '10',
    date,
    accountId: portfolio.account('Зарплатный').id,
  });
  await addOperation(user.api, second.id, {
    name: 'Операция Дачи',
    kind: 'EXPENSE',
    amount: '20',
    date,
    accountId: secondAccount.id,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/operations');
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expect(page.getByText('Операция Семьи', { exact: true })).toBeVisible();
  await expect(page.getByText('Операция Дачи', { exact: true })).toBeVisible();

  await page.goto(`/operations?portfolio=${second.id}`);
  await expect(page.getByText('Операция Дачи', { exact: true })).toBeVisible();
  await expect(page.getByText('Операция Семьи', { exact: true })).toHaveCount(0);

  await page.goto(`/?scope=${second.id}`);
  await expectPath(page, ['MintyFlow']);
  await goToSection(page, 'Операции');
  await expect(page).toHaveURL(`/operations?portfolio=${second.id}`);
  await expectPath(page, ['MintyFlow', 'Операции']);

  await goToSection(page, 'Прогноз');
  await expect(page).toHaveURL(`/calendar?portfolio=${second.id}`);
  await expectPath(page, ['MintyFlow', 'Календарь']);

  await goToSection(page, 'Аналитика');
  await expect(page).toHaveURL(`/reports?portfolio=${second.id}`);
  await expectPath(page, ['MintyFlow', 'Отчёты']);

  await page.goto(`/reports/plan?portfolio=${second.id}`);
  await expectPath(page, ['MintyFlow', 'Отчёты', 'План и факт']);
  await pathNav(page).getByRole('link', { name: 'Отчёты', exact: true }).click();
  await expect(page).toHaveURL(`/reports?portfolio=${second.id}`);

  await page.goto(`/operations?portfolio=${second.id}`);
  await brandLink(page).click();
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);
});

test('single-portfolio home gap action opens calendar scoped to that portfolio', async ({
  page,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await seedDecember(page);
  const december = (await getPortfolios(user.api)).find((item) => item.name === 'Декабрь');
  expect(december).toBeTruthy();
  await page.goto(`/?scope=${december.id}`);
  await expectPath(page, ['MintyFlow']);
  const action = page.getByRole('button', { name: /Разобрать 13 декабря/ });
  await expect(action).toBeVisible();
  await action.click();
  await expect(page).toHaveURL((url) => {
    return url.pathname === '/calendar' && url.searchParams.get('portfolio') === december.id;
  });
  await expectPath(page, ['MintyFlow', 'Календарь']);
});

test('operation deep link opens form, keeps parameter on reload and removes it by replace on close', async ({
  page,
  user,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const operation = await addOperation(user.api, portfolio.id, {
    name: 'Интернет',
    kind: 'EXPENSE',
    amount: '500',
    date: today(),
    accountId: account.id,
  });
  const base = `/operations?portfolio=${portfolio.id}`;
  const deep = `/operations?operation=${operation.id}&portfolio=${portfolio.id}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base);
  await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();

  await page.goto(deep);
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => {
    return (
      url.pathname === '/operations' &&
      url.searchParams.get('operation') === operation.id &&
      url.searchParams.get('portfolio') === portfolio.id
    );
  });
  await page.reload();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.get('operation') === operation.id);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(base);
  await page.goBack();
  await expect(page).toHaveURL(base);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto(deep);
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(base);

  await page.goto(deep);
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Интернет', exact: true })).toBeVisible();
  const accountSelect = dialog.locator('select[name=accountId]');
  if (await accountSelect.isVisible().catch(() => false)) await accountSelect.selectOption(account.id);
  await dialog.getByRole('button', { name: /^(Подтвердить выполнение|Сохранить)$/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(base);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('unknown and forbidden routes redirect with messages and without leaking unavailable names', async ({
  page,
  user,
  portfolio,
}) => {
  const account = portfolio.account('Зарплатный');
  const unknownPortfolio = randomUUID();
  const unknownAccount = randomUUID();
  const second = await createPortfolio(user.api, { name: 'Второй портфель' });
  const foreignAccount = await addAccount(user.api, second.id, {
    name: 'Чужой счёт',
    base: 'DEBIT',
    balance: '0',
  });

  const admin = await playwrightRequest.newContext({
    baseURL: BASE_URL,
    storageState: ADMIN_STATE,
    extraHTTPHeaders: { origin: BASE_URL },
  });
  let foreignPortfolioId;
  try {
    const portfolios = await getPortfolios(admin);
    foreignPortfolioId = portfolios[0]?.id;
  } finally {
    await admin.dispose();
  }
  expect(foreignPortfolioId).toBeTruthy();

  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(`/accounts/${unknownPortfolio}`);
  await expect(page).toHaveURL('/accounts');
  await expectPath(page, ['MintyFlow', 'Портфели']);
  await expectMessage(page, 'Портфель не найден или недоступен');
  await expect(page.getByText(unknownPortfolio)).toHaveCount(0);

  await page.goto(`/accounts/${foreignPortfolioId}`);
  await expect(page).toHaveURL('/accounts');
  await expectMessage(page, 'Портфель не найден или недоступен');
  await expect(page.getByText(foreignPortfolioId)).toHaveCount(0);

  await page.goto(`/accounts/${portfolio.id}/${unknownAccount}`);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья']);
  await expectMessage(page, 'Счёт не найден в этом портфеле');
  await expect(page.getByText(unknownAccount)).toHaveCount(0);

  await page.goto(`/accounts/${portfolio.id}/${foreignAccount.id}`);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}`);
  await expectMessage(page, 'Счёт не найден в этом портфеле');
  await expect(page.getByText('Чужой счёт', { exact: true })).toHaveCount(0);

  await page.goto(`/accounts/${portfolio.id}/${account.id}/settings/unknown`);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}/settings`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки']);
  await expectMessage(page, /^Раздел (не найден|настроек счёта недоступен|недоступен)$/);

  await page.goto('/settings/unknown');
  await expect(page).toHaveURL('/settings');
  await expectPath(page, ['MintyFlow', 'Настройки']);
  await expectMessage(page, 'Раздел не найден');
  await expect(page.getByText('unknown', { exact: true })).toHaveCount(0);

  await page.goto('/settings/admin');
  await expect(page).toHaveURL('/settings');
  await expectPath(page, ['MintyFlow', 'Настройки']);
  await expectMessage(page, 'Раздел недоступен');

  await page.goto('/reports/unknown');
  await expect(page).toHaveURL('/reports');
  await expectPath(page, ['MintyFlow', 'Отчёты']);
  await expectMessage(page, 'Отчёт не найден');

  await page.goto('/unknown-root');
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);
  await expectMessage(page, 'Экран не найден');

  await page.locator('nav.workspace-nav').getByRole('button', { name: 'Операции', exact: true }).click();
  await expect(page).toHaveURL('/operations');
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expect(page.locator('.route-messages')).toHaveCount(0);

  await page.goto(`/operations/foo?portfolio=${portfolio.id}#fragment`);
  await expect(page).toHaveURL((url) => {
    return (
      url.pathname === '/operations' &&
      url.searchParams.get('portfolio') === portfolio.id &&
      url.hash === '#fragment'
    );
  });
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expectMessage(page, 'Экран не найден');

  await page.goto('/settings/account/foo');
  await expect(page).toHaveURL('/settings/account');
  await expectPath(page, ['MintyFlow', 'Настройки', 'Мой аккаунт']);
  await expectMessage(page, 'Экран не найден');

  await page.goto(`/accounts/${portfolio.id}/${account.id}/foo`);
  await expect(page).toHaveURL(`/accounts/${portfolio.id}/${account.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный']);
  await expectMessage(page, 'Экран не найден');

  await page.goto('/reports/summary/foo');
  await expect(page).toHaveURL('/reports');
  await expectPath(page, ['MintyFlow', 'Отчёты']);
  await expectMessage(page, 'Экран не найден');

  const unavailableOperation = randomUUID();
  await page.goto(`/operations?operation=${unavailableOperation}&portfolio=${portfolio.id}`);
  await expect(page).toHaveURL(`/operations?portfolio=${portfolio.id}`);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectMessage(page, /Операция не найдена/);
  await expect(page.getByText(unavailableOperation)).toHaveCount(0);
});

test('uppercase UUID in path is canonicalized to lowercase by replace', async ({ page, portfolio }) => {
  const account = portfolio.account('Зарплатный');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.goto(`/accounts/${portfolio.id.toUpperCase()}/${account.id.toUpperCase()}/settings/rules`);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `/accounts/${portfolio.id}/${account.id}/settings/rules` &&
      url.search === '' &&
      url.hash === '',
  );
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', 'Зарплатный', 'Настройки', 'Правила учёта']);
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);
});

async function createIncomePortfolio(api, name, income) {
  const created = await createPortfolio(api, { name, minimum: '0' });
  const account = await addAccount(api, created.id, {
    name: 'Карта',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '0',
  });
  const operation = await addOperation(api, created.id, {
    name: 'Доход ' + name,
    kind: 'INCOME',
    amount: income,
    date: '2026-12-10',
    accountId: account.id,
    done: false,
  });
  await confirmOperation(api, created.id, operation.id, {
    date: '2026-12-10',
    amount: income,
    accountId: account.id,
  });
  return { id: created.id, name, account };
}

test('manifest start_url launch applies start section once while return target wins', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  const preferences = await apiGet(user.api, '/api/auth/preferences');
  await apiPost(user.api, '/api/auth/preferences', {
    ...preferences,
    preferences: { ...(preferences.preferences ?? {}), start: 'forecast' },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const manifestResponse = await page.request.get('/manifest.webmanifest');
  expect(manifestResponse.ok()).toBe(true);
  const manifest = await manifestResponse.json();
  expect(manifest.start_url).toBe(pwaManifest.start_url);

  await page.goto(manifest.start_url);
  await expect(page).toHaveURL('/calendar');
  await expectPath(page, ['MintyFlow', 'Календарь']);
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.has('launch')).toBe(false);
  await page.reload();
  await expect(page).toHaveURL('/calendar');
  await expectPath(page, ['MintyFlow', 'Календарь']);

  await page.goto('/');
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);

  const guestContext = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1440, height: 900 },
  });
  const guest = await guestContext.newPage();
  try {
    await guest.goto('/');
    await expect(guest.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await guest.locator('input[name=email]').fill(user.email);
    await guest.locator('input[name=password]').fill(user.password);
    await button(guest, 'Войти').click();
    await expect(guest).toHaveURL('/calendar');
    await expectPath(guest, ['MintyFlow', 'Календарь']);
  } finally {
    await guestContext.close();
  }

  const returnContext = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1440, height: 900 },
  });
  const returning = await returnContext.newPage();
  try {
    await returning.goto(`/operations?portfolio=${portfolio.id}#fragment`);
    await expect(returning.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await returning.locator('input[name=email]').fill(user.email);
    await returning.locator('input[name=password]').fill(user.password);
    await button(returning, 'Войти').click();
    await expect(returning).toHaveURL((url) => {
      return (
        url.pathname === '/operations' &&
        url.searchParams.get('portfolio') === portfolio.id &&
        url.hash === '#fragment'
      );
    });
    await expectPath(returning, ['MintyFlow', 'Операции']);
  } finally {
    await returnContext.close();
  }
});

test('launch outside root leads to clean home without applying the start section for signed-in and guest users', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  const preferences = await apiGet(user.api, '/api/auth/preferences');
  await apiPost(user.api, '/api/auth/preferences', {
    ...preferences,
    preferences: { ...(preferences.preferences ?? {}), start: 'accounts' },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/foo?launch=1');
  await expect(page).toHaveURL('/');
  expect(new URL(page.url()).searchParams.has('launch')).toBe(false);
  await expectPath(page, ['MintyFlow']);
  await expectMessage(page, 'Экран не найден');
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();

  const guestContext = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1440, height: 900 },
  });
  const guest = await guestContext.newPage();
  try {
    await guest.goto('/foo?launch=1');
    await expect(guest.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await expect(guest).toHaveURL((url) => url.pathname === '/foo' && url.searchParams.get('launch') === '1');
    await guest.locator('input[name=email]').fill(user.email);
    await guest.locator('input[name=password]').fill(user.password);
    await button(guest, 'Войти').click();
    await expect(guest).toHaveURL('/');
    expect(new URL(guest.url()).searchParams.has('launch')).toBe(false);
    await expectPath(guest, ['MintyFlow']);
    await expectMessage(guest, 'Экран не найден');
    await expect(guest.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    await guest.reload();
    await expect(guest).toHaveURL('/');
    await expect(guest.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  } finally {
    await guestContext.close();
  }
});

test('all screen routes open by canonical address, survive reload and expose ancestor links', async ({
  page,
  portfolio,
}) => {
  test.setTimeout(120000);
  const account = portfolio.account('Зарплатный');
  const p = portfolio.id;
  const a = account.id;
  const brand = { label: 'MintyFlow', href: '/' };
  const accountsLink = { label: 'Портфели', href: '/accounts' };
  const portfolioLink = { label: 'Семья', href: `/accounts/${p}` };
  const accountLink = { label: account.name, href: `/accounts/${p}/${a}` };
  const accountSettingsLink = { label: 'Настройки', href: `/accounts/${p}/${a}/settings` };
  const reportsLink = { label: 'Отчёты', href: '/reports' };
  const settingsLink = { label: 'Настройки', href: '/settings' };
  const cases = [
    { url: '/', labels: ['MintyFlow'], links: [] },
    { url: '/accounts', labels: ['MintyFlow', 'Портфели'], links: [brand] },
    { url: `/accounts/${p}`, labels: ['MintyFlow', 'Портфели', 'Семья'], links: [brand, accountsLink] },
    {
      url: `/accounts/${p}/${a}`,
      labels: ['MintyFlow', 'Портфели', 'Семья', account.name],
      links: [brand, accountsLink, portfolioLink],
    },
    {
      url: `/accounts/${p}/${a}/settings`,
      labels: ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки'],
      links: [brand, accountsLink, portfolioLink, accountLink],
    },
    {
      url: `/accounts/${p}/${a}/settings/rules`,
      labels: ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки', 'Правила учёта'],
      links: [brand, accountsLink, portfolioLink, accountLink, accountSettingsLink],
    },
    { url: '/operations', labels: ['MintyFlow', 'Операции'], links: [brand] },
    { url: '/calendar', labels: ['MintyFlow', 'Календарь'], links: [brand] },
    { url: '/reports', labels: ['MintyFlow', 'Отчёты'], links: [brand] },
    { url: '/reports/plan', labels: ['MintyFlow', 'Отчёты', 'План и факт'], links: [brand, reportsLink] },
    { url: '/settings', labels: ['MintyFlow', 'Настройки'], links: [brand] },
    {
      url: '/settings/account',
      labels: ['MintyFlow', 'Настройки', 'Мой аккаунт'],
      links: [brand, settingsLink],
    },
    {
      url: '/settings/security',
      labels: ['MintyFlow', 'Настройки', 'Безопасность'],
      links: [brand, settingsLink],
    },
  ];
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const item of cases) {
    await page.goto(item.url);
    await expect(page).toHaveURL(item.url);
    await expectPath(page, item.labels);
    const last = item.labels.at(-1);
    await expect(page).toHaveTitle(last === 'MintyFlow' ? 'MintyFlow' : `${last} — MintyFlow`);
    for (const link of item.links) await expectPathLink(page, link.label, link.href);
    await expectCurrentPath(page, last);
    if (last !== 'MintyFlow') {
      await expect(pathNav(page).getByRole('link', { name: last, exact: true })).toHaveCount(0);
    }
    await page.reload();
    await expect(page).toHaveURL(item.url);
    await expectPath(page, item.labels);
  }
});

test('base redirects and non-canonical paths use replace while duplicate names keep identity', async ({
  page,
  user,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const first = await createPortfolio(user.api, { name: 'Личный' });
  const second = await createPortfolio(user.api, { name: 'Личный' });
  const firstAccount = await addAccount(user.api, first.id, { name: 'Личный', base: 'DEBIT', balance: '1000' });

  await page.goto(`/accounts/${first.id}`);
  await expect(page).toHaveURL(`/accounts/${first.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Личный']);
  await page.goto(`/accounts/${second.id}`);
  await expect(page).toHaveURL(`/accounts/${second.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Личный']);
  await page.goto(`/accounts/${first.id}/${firstAccount.id}`);
  await expect(page).toHaveURL(`/accounts/${first.id}/${firstAccount.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Личный', 'Личный']);

  await page.goto('/');
  await page.goto(`/accounts/${first.id}/${firstAccount.id}/settings/main`);
  await expect(page).toHaveURL(`/accounts/${first.id}/${firstAccount.id}/settings`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Личный', 'Личный', 'Настройки']);
  await page.goBack();
  await expect(page).toHaveURL('/');

  await page.goto('/');
  await page.goto('/reports/summary');
  await expect(page).toHaveURL('/reports');
  await expectPath(page, ['MintyFlow', 'Отчёты']);
  await page.goBack();
  await expect(page).toHaveURL('/');

  await page.goto('/');
  await page.goto('/Operations/');
  await expect(page).toHaveURL('/operations');
  await expectPath(page, ['MintyFlow', 'Операции']);
  await page.goBack();
  await expect(page).toHaveURL('/');

  await page.goto('/');
  await page.goto('/Settings/Security');
  await expect(page).toHaveURL('/settings/security');
  await expectPath(page, ['MintyFlow', 'Настройки', 'Безопасность']);
  await page.goBack();
  await expect(page).toHaveURL('/');

  await page.goto(`/accounts/${first.id}`);
  await page.getByRole('link', { name: 'Настройки портфеля', exact: true }).click();
  await expect(page).toHaveURL(`/accounts/${first.id}/settings`);
  await expect(page.getByRole('heading', { level: 1, name: 'Настройки портфеля', exact: true })).toBeVisible();
  await page.locator('input[name=name]').fill('Семейный');
  await button(page, 'Сохранить').click();
  await expect(page).toHaveURL(`/accounts/${first.id}`);
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семейный']);
});

test('settings root and admin section use canonical paths and return focus to the section link', async ({
  browser,
}) => {
  expect(ADMIN_STATE).toBeTruthy();
  const context = await browser.newContext({
    baseURL: BASE_URL,
    storageState: ADMIN_STATE,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 390, height: 844 },
  });
  const admin = await context.newPage();
  try {
    await admin.goto('/');
    await admin.getByRole('button', { name: 'Администратор', exact: true }).click();
    await expect(admin).toHaveURL('/admin');
    await expectPath(admin, ['MintyFlow', 'Администрирование']);
    await expect(admin.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();

    await admin.goto('/settings');
    const heading = admin.getByRole('heading', { level: 1, name: 'Настройки', exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    const root = admin.locator('.settings-root');
    await expect(root).toBeVisible();
    await expect(root.getByRole('link', { name: 'Администрирование', exact: true })).toHaveCount(0);
    await root.getByRole('link', { name: 'Безопасность', exact: true }).click();
    await expect(admin).toHaveURL('/settings/security');
    await expectPath(admin, ['MintyFlow', 'Настройки', 'Безопасность']);
    await admin
      .getByRole('navigation', { name: 'Путь экрана' })
      .getByRole('link', { name: 'Настройки', exact: true })
      .click();
    await expect(admin).toHaveURL('/settings');
    await expect(root.getByRole('link', { name: 'Безопасность', exact: true })).toBeFocused();
  } finally {
    await context.close();
  }
});

test('query parameters canonicalize by replace and invalid or duplicate selection shows a message', async ({
  page,
  user,
}) => {
  const first = await createPortfolio(user.api, { name: 'Альфа' });
  const second = await createPortfolio(user.api, { name: 'Бета' });
  const archived = await createPortfolio(user.api, { name: 'Архив' });
  await apiPost(user.api, `/api/portfolios/${archived.id}/lifecycle`, { action: 'ARCHIVE' });
  const sorted = [first.id, second.id].sort();
  const canonical = `/operations?portfolio=${sorted[0]}&portfolio=${sorted[1]}#frag`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.goto(
    `/operations?portfolio=${second.id}&portfolio=${archived.id}&portfolio=${first.id.toUpperCase()}&portfolio=${second.id}&foo=1#frag`,
  );
  await expect(page).toHaveURL(canonical);
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expectMessage(page, /Портфель не найден или недоступен|Недопустимые портфели исключены из выборки/);
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expectPath(page, ['MintyFlow']);
});

test('filters, calendar view and in-app operation form keep the canonical address', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/operations');
  await expect(page).toHaveURL('/operations');
  await page.getByRole('button', { name: 'В плане', exact: true }).click();
  await expect(page).toHaveURL('/operations');
  await page.getByRole('searchbox', { name: 'Найти операцию' }).fill('зарплата');
  await expect(page).toHaveURL('/operations');
  await page.locator('nav.workspace-nav').getByRole('button', { name: 'Операция', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL('/operations');

  await page.goto('/calendar');
  const view = page.getByRole('combobox', { name: 'Представление', exact: true });
  await view.selectOption('week');
  await expect(page).toHaveURL('/calendar');
  await view.selectOption('day');
  await expect(page).toHaveURL('/calendar');
  await page.goto('/reports/plan');
  await expect(page).toHaveURL('/reports/plan');
  await page.getByRole('combobox', { name: 'Раздел аналитики' }).selectOption('monthly');
  await expect(page).toHaveURL('/reports/monthly');
});

test('explicit multi-portfolio selection scopes home, operations, calendar and reports', async ({ page, user }) => {
  const first = await createIncomePortfolio(user.api, 'Альфа', '100000');
  const second = await createIncomePortfolio(user.api, 'Бета', '200000');
  await createIncomePortfolio(user.api, 'Гамма', '300000');
  const sorted = [first.id, second.id].sort();
  const query = `portfolio=${sorted[0]}&portfolio=${sorted[1]}`;
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/operations?' + query);
  await expect(page).toHaveURL('/operations?' + query);
  await expectPath(page, ['MintyFlow', 'Операции']);
  await expect(page.getByText('Доход Альфа', { exact: true })).toBeVisible();
  await expect(page.getByText('Доход Бета', { exact: true })).toBeVisible();
  await expect(page.getByText('Доход Гамма', { exact: true })).toHaveCount(0);

  await page.goto(`/?scope=${sorted[0]}&scope=${sorted[1]}`);
  await expect(page).toHaveURL(`/?scope=${sorted[0]}&scope=${sorted[1]}`);
  await expect(page.locator('.home-title')).toContainText('Выбрано портфелей');
  await expect(page.locator('.home-title')).toContainText('2 / 3');
  await expect.soft(page.locator('.tile-room strong')).toContainText(/300[\s\u00a0]000\s?₽/);

  await page.goto('/calendar?' + query);
  await expect(page.locator('.scope-label')).toContainText('2 / 3');
  const day = page.locator('.cal-grid [data-date="2026-12-12"] .cal-pick').first();
  await expect(day).toBeVisible();
  await expect.soft(day).toHaveAccessibleName(/300[\s\u00a0]000\s?₽/);

  await page.goto('/reports?' + query);
  await expect(page.locator('.home-title')).toContainText('2 / 3');
  await expect.soft(page.locator('.figure').first()).toContainText(/300[\s\u00a0]000\s?₽/);
});

test('stale saved portfolio selection is ignored without an explicit query', async ({ page, user }) => {
  const first = await createIncomePortfolio(user.api, 'Альфа', '100000');
  await createIncomePortfolio(user.api, 'Бета', '200000');
  await createIncomePortfolio(user.api, 'Гамма', '300000');
  await apiPost(user.api, '/api/portfolios/selection', { ids: [first.id] });
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/reports');
  await expect(page).toHaveURL('/reports');
  await expect(page.locator('.home-title')).toContainText('Все активные портфели');
  await expect.soft(page.locator('.figure').first()).toContainText(/600[\s\u00a0]000\s?₽/);

  await page.goto('/');
  await expect(page.locator('.home-title')).toContainText('Все активные портфели');
  await expect.soft(page.locator('.tile-room strong')).toContainText(/600[\s\u00a0]000\s?₽/);
});

test('telegram hash stays before login and is stripped after auth preserving raw components', async ({
  browser,
  user,
}) => {
  const invite = 'a'.repeat(43);
  const initData = telegramInitData({
    id: 710000000 + Math.floor(Math.random() * 99999999),
    first_name: 'Хэш',
  });
  const initialHash = `#invite=${invite}&keep=1%262&tgWebAppData=${encodeURIComponent(initData)}&tgWebAppVersion=1`;
  const context = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  const guest = await context.newPage();
  try {
    await guest.goto('/' + initialHash);
    await expect(guest.getByRole('heading', { name: 'MintyFlow в Telegram', exact: true })).toBeVisible();
    await expect.poll(() => guest.evaluate(() => globalThis.location.hash)).toBe(initialHash);
    await guest.reload();
    await expect(guest.getByRole('heading', { name: 'MintyFlow в Telegram', exact: true })).toBeVisible();
    await expect.poll(() => guest.evaluate(() => globalThis.location.hash)).toBe(initialHash);
    const historyLength = await guest.evaluate(() => globalThis.history.length);
    await button(guest, 'У меня уже есть аккаунт').click();
    await expect(guest.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await guest.locator('input[name=email]').fill(user.email);
    await guest.locator('input[name=password]').fill(user.password);
    await button(guest, 'Войти').click();
    await expect.poll(() => guest.evaluate(() => globalThis.location.hash)).toBe(`#invite=${invite}&keep=1%262`);
    expect(await guest.evaluate(() => globalThis.history.length)).toBe(historyLength);
    await expect(guest).toHaveURL((url) => {
      return url.pathname === '/' && url.hash === `#invite=${invite}&keep=1%262`;
    });
  } finally {
    await context.close();
  }
});

test('invalid telegram hash shows final error and is cleared while raw neighbours survive', async ({ browser }) => {
  const invite = 'b'.repeat(43);
  const context = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  const guest = await context.newPage();
  try {
    await guest.goto('/' + `#invite=${invite}&keep=1%262&tgWebAppData=bad&tgWebAppVersion=1`);
    await expect(
      guest.getByText('Не удалось войти через Telegram. Откройте приложение из Telegram ещё раз', {
        exact: true,
      }),
    ).toBeVisible();
    await expect.poll(() => guest.evaluate(() => globalThis.location.hash)).toBe(`#invite=${invite}&keep=1%262`);
  } finally {
    await context.close();
  }
});
