import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URLSearchParams } from 'node:url';
import { expect, request, test as base } from '@playwright/test';
import { ADMIN_STATE, BASE_URL, money, uniqueEmail, uniquePassword } from './config.mjs';

export const pwaManifest = JSON.parse(
  readFileSync(new URL('../apps/web/public/manifest.webmanifest', import.meta.url), 'utf8'),
);

export const button = (page, name) => page.getByRole('button', { name, exact: true });

export async function setDensity(page, density) {
  // Приложение перезаписывает data-density из предпочтений при повторных рендерах
  // (синхронизация настроек главной), поэтому значение держим наблюдателем:
  // тест задаёт плотность напрямую в DOM и откатывает переопределение приложения.
  await page.evaluate((next) => {
    document.documentElement.dataset.density = next;
    if (globalThis.__densityGuard) globalThis.__densityGuard.disconnect();
    globalThis.__densityGuard = new globalThis.MutationObserver(() => {
      if (document.documentElement.dataset.density !== next) {
        document.documentElement.dataset.density = next;
      }
    });
    globalThis.__densityGuard.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-density'],
    });
  }, density);
  await expect(page.locator('html')).toHaveAttribute('data-density', density);
}

export async function selectPortfolio(page, name) {
  const panel = page
    .locator('.workspace-sidebar:not(.compact-mobile) > .portfolio-panel .choices button')
    .filter({ hasText: name })
    .first();
  const switcher = page.locator('.portfolio-switcher');
  await expect
    .poll(
      async () => (await panel.isVisible().catch(() => false)) || (await switcher.isVisible().catch(() => false)),
      { timeout: 15000 },
    )
    .toBe(true);
  if (await panel.isVisible().catch(() => false)) {
    await panel.click();
    return;
  }
  if (!(await switcher.evaluate((element) => element.hasAttribute('open')))) {
    await page.locator('.portfolio-switcher > summary').click();
  }
  await switcher.locator('.portfolio-switcher-menu button').filter({ hasText: name }).first().click();
}

export async function returnToPortfolio(page, name = 'Семья') {
  await page
    .getByRole('navigation', { name: 'Путь экрана' })
    .getByRole('link', { name, exact: true })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}

export async function openPortfolioMenu(page) {
  const panel = page.locator('.workspace-sidebar:not(.compact-mobile) > .portfolio-panel');
  const switcher = page.locator('.portfolio-switcher');
  await expect
    .poll(
      async () => (await panel.isVisible().catch(() => false)) || (await switcher.isVisible().catch(() => false)),
      { timeout: 15000 },
    )
    .toBe(true);
  if (await panel.isVisible().catch(() => false)) return panel;
  if (!(await switcher.evaluate((element) => element.hasAttribute('open')))) {
    await page.locator('.portfolio-switcher > summary').click();
  }
  return switcher.locator('.portfolio-switcher-menu');
}
export const fill = (page, name, value) => page.locator('input[name="' + name + '"]').fill(value);

export const deviceButton = (page, name) =>
  page.getByRole('button', { name: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|:)') });

export async function openOfflineTab(page) {
  await openSettingsSection(page, 'Устройства и действия');
  await page.getByRole('tab', { name: 'Офлайн-режим', exact: true }).click();
  await expect(page.locator('#devices-panel-offline')).toBeVisible();
}

export async function openJournalTab(page) {
  await openSettingsSection(page, 'Устройства и действия');
  await page.getByRole('tab', { name: 'Журнал действий', exact: true }).click();
  await expect(page.locator('.admin-journal')).toBeVisible();
}

export async function setDeviceInfo(page, user, { name, days, idleMinutes } = {}) {
  await deviceButton(page, 'Изменить устройство').first().click();
  await expect(page.getByRole('heading', { name: 'Изменить устройство', exact: true })).toBeVisible();
  if (name !== undefined) await fill(page, 'name', name);
  if (days !== undefined) {
    await page.locator('input[name="changeTrust"]').check();
    await fill(page, 'days', String(days));
  }
  if (idleMinutes !== undefined) await fill(page, 'idleMinutes', String(idleMinutes));
  await fill(page, 'password', user.password);
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
}

export async function setDevicePin(page, user, pin) {
  await deviceButton(page, 'Установить PIN').first().click();
  await expect(page.getByRole('heading', { name: 'Установить PIN', exact: true })).toBeVisible();
  await fill(page, 'pin', pin);
  await fill(page, 'repeat', pin);
  await fill(page, 'password', user.password);
  await button(page, 'Запомнить устройство').click();
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
}

// Русские названия разделов настроек и их канонические ключи. Старые названия
// оставлены только для совместимости и ведут на новые канонические страницы.
const settingsSectionKeys = {
  Настройки: 'root',
  'Мой аккаунт': 'account',
  Аккаунт: 'account',
  Безопасность: 'security',
  'Устройства и действия': 'devices',
  'Telegram-уведомления': 'telegram',
  Уведомления: 'notifications',
  'Архив данных': 'data',
  Визуализация: 'appearance',
  'Помощь и знакомство': 'help',
  'О программе': 'about',
  Администрирование: 'admin',
  // Старые названия: «Приложение и состояние системы» → /settings/about,
  // «Опасная зона» → /settings/account (канонический «Мой аккаунт»).
  'Приложение и состояние системы': 'about',
  'Опасная зона': 'account',
};

const settingsSectionTargets = {
  root: { path: '/settings', heading: /^Настройки$/ },
  account: { path: '/settings/account', heading: /^(Мой аккаунт|Аккаунт)$/ },
  security: { path: '/settings/security', heading: /^Безопасность$/ },
  devices: { path: '/settings/devices', heading: /^Устройства и действия$/ },
  telegram: { path: '/settings/telegram', heading: /^Telegram-уведомления$/ },
  notifications: { path: '/settings/notifications', heading: /^Уведомления$/ },
  data: { path: '/settings/data', heading: /^Архив данных$/ },
  appearance: { path: '/settings/appearance', heading: /^Визуализация$/ },
  help: { path: '/settings/help', heading: /^Помощь и знакомство$/ },
  about: { path: '/settings/about', heading: /^О программе$/ },
  admin: { path: '/admin', heading: /^(Администрирование|Пользователи)$/ },
};

/**
 * Открывает каноническую страницу раздела настроек и ждёт видимый заголовок.
 * Корень `/settings` и `/admin` не обязаны содержать `.settings-content`,
 * поэтому для них заголовок ищется по всей странице.
 */
export async function openSettingsSection(page, name) {
  const key = settingsSectionKeys[name];
  const target = settingsSectionTargets[key];
  if (!target) throw new Error('Unknown settings section: ' + name);
  await page.goto(target.path);
  const content = page.locator('.settings-content');
  if ((await content.count()) > 0) {
    await expect(content.getByRole('heading', { name: target.heading }).first()).toBeVisible();
    return;
  }
  await expect(page.getByRole('heading', { name: target.heading }).first()).toBeVisible();
}

export const visibleTrigger = (page, name) =>
  page
    .locator('[data-date-field="' + name + '"] .period-trigger')
    .filter({ visible: true })
    .last();

export async function openPicker(page, trigger) {
  await trigger.click();
  const pop = page.locator('.picker-popover').last();
  await pop.waitFor();
  return pop;
}

export async function goToDateMonth(page, pop, targetMonth) {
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
          : 'Месяц назад'
        : tar - cur >= 12
          ? 'Следующий год'
          : 'Месяц вперёд';
    await pop.locator('.picker-nav').getByRole('button', { name, exact: true }).click();
  }
  throw new Error('Не удалось перейти к месяцу ' + targetMonth);
}

export async function goToYear(page, pop, year) {
  const months = pop.locator('.picker-months');
  for (let i = 0; i < 40; i++) {
    if (Number(await months.getAttribute('data-year')) === year) return;
    const cur = Number(await months.getAttribute('data-year'));
    await pop.getByRole('button', { name: cur > year ? 'Предыдущий год' : 'Следующий год', exact: true }).click();
  }
  throw new Error('Не удалось перейти к году ' + year);
}

export async function pickDate(page, trigger, iso) {
  const pop = await openPicker(page, trigger);
  await goToDateMonth(page, pop, iso.slice(0, 7));
  await pop.locator('[data-date="' + iso + '"]').click();
  await expect(pop).toHaveCount(0);
}

export const fillDate = (page, name, iso) => pickDate(page, visibleTrigger(page, name), iso);
export const pickAsOf = (page, iso) =>
  pickDate(page, page.locator('.as-of .period-trigger').filter({ visible: true }).last(), iso);

export async function pickMonth(page, trigger, isoMonth) {
  const pop = await openPicker(page, trigger);
  await goToYear(page, pop, Number(isoMonth.slice(0, 4)));
  await pop.locator('[data-month="' + isoMonth + '-01"]').click();
  await expect(pop).toHaveCount(0);
}

export async function applyPeriod(page, trigger, fromIso, toIso, mode = 'dates') {
  const pop = await openPicker(page, trigger);
  if (mode === 'months') {
    await pop.getByRole('tab', { name: 'Месяцы', exact: true }).click();
    const fromMonth = fromIso.slice(0, 7);
    const toMonth = toIso.slice(0, 7);
    await goToYear(page, pop, Number(fromMonth.slice(0, 4)));
    await pop.locator('[data-month="' + fromMonth + '-01"]').click();
    await goToYear(page, pop, Number(toMonth.slice(0, 4)));
    if (toMonth !== fromMonth) await pop.locator('[data-month="' + toMonth + '-01"]').click();
  } else {
    await pop.getByRole('tab', { name: 'Даты', exact: true }).click();
    await goToDateMonth(page, pop, fromIso.slice(0, 7));
    await pop.locator('[data-date="' + fromIso + '"]').click();
    await goToDateMonth(page, pop, toIso.slice(0, 7));
    await pop.locator('[data-date="' + toIso + '"]').click();
  }
  await pop.getByRole('button', { name: 'Применить', exact: true }).click();
  await expect(pop).toHaveCount(0);
}

export async function apiGet(client, path) {
  const response = await client.get(path);
  if (!response.ok()) throw new Error(`GET ${path} -> ${response.status()}: ${await response.text()}`);
  if (response.status() === 204) return undefined;
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

/**
 * Выполняет POST через Playwright APIRequestContext и возвращает разобранное тело ответа
 * (JSON или undefined для 204/пустого тела). При не-2xx выбрасывает ошибку.
 * Для проверки статуса или заголовков используйте `client.post(...)` напрямую.
 */
export async function apiPost(client, path, data = {}) {
  const response = await client.post(path, { data });
  if (!response.ok()) throw new Error(`POST ${path} -> ${response.status()}: ${await response.text()}`);
  if (response.status() === 204) return undefined;
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

async function apiContext(options = {}) {
  return request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { origin: BASE_URL },
    ...options,
  });
}

export async function createPortfolio(api, { name = 'Семья', minimum = '0' } = {}) {
  return apiPost(api, '/api/portfolios', { name, minimum: money(minimum) });
}

function appToday() {
  // Веб-клиент и API по умолчанию используют часовой пояс пользователя Europe/Moscow.
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export async function getPortfolios(api) {
  return (await apiGet(api, `/api/portfolios?today=${appToday()}`)).portfolios;
}

export async function getPortfolio(api, id) {
  const portfolio = (await getPortfolios(api)).find((item) => item.id === id);
  if (!portfolio) throw new Error('Portfolio not found: ' + id);
  return portfolio;
}

export async function addCategory(api, portfolioId, name) {
  await apiPost(api, `/api/portfolios/${portfolioId}/categories`, { name });
}

export async function addAccount(
  api,
  portfolioId,
  { name, base = 'DEBIT', opening = '2026-01-01', balance = '0', limit = '0', free, savings, net, creditMode },
) {
  const portfolio = await getPortfolio(api, portfolioId);
  const type = portfolio.types.find((item) => item.base === base);
  if (!type) throw new Error('Account type not found: ' + base);
  await apiPost(api, `/api/portfolios/${portfolioId}/accounts`, {
    name,
    typeId: type.id,
    opening,
    balance: money(balance),
    limit: money(limit),
    ...(free === undefined ? {} : { free }),
    ...(savings === undefined ? {} : { savings }),
    ...(net === undefined ? {} : { net }),
    ...(creditMode === undefined ? {} : { creditMode }),
  });
  const updated = await getPortfolio(api, portfolioId);
  return updated.accounts.find((account) => account.name === name);
}

export async function addOperation(api, portfolioId, body) {
  return apiPost(api, `/api/portfolios/${portfolioId}/operations`, {
    ...body,
    amount: money(body.amount),
  });
}

export async function confirmOperation(api, portfolioId, operationId, body) {
  await apiPost(api, `/api/portfolios/${portfolioId}/operations/${operationId}/confirm`, {
    ...body,
    expectedPaid: body.expectedPaid ?? '0',
    amount: money(body.amount),
  });
}

export async function addTransfer(api, body) {
  return apiPost(api, '/api/portfolios/transfers', {
    ...body,
    amount: money(body.amount),
    ...(body.fee === undefined ? {} : { fee: money(body.fee) }),
  });
}

export async function confirmTransfer(api, group, body) {
  await apiPost(api, `/api/portfolios/transfers/${group}/confirm`, {
    ...body,
    expectedPaid: body.expectedPaid ?? '0',
    amount: money(body.amount),
  });
}

export async function addSeries(api, portfolioId, body) {
  return apiPost(api, `/api/portfolios/${portfolioId}/series`, {
    ...body,
    amount: money(body.amount),
  });
}

export async function standardPortfolio(api, { credit = true, categories = ['Дача'] } = {}) {
  const created = await createPortfolio(api, { name: 'Семья', minimum: '5000.50' });
  for (const category of categories) await addCategory(api, created.id, category);
  await addAccount(api, created.id, {
    name: 'Зарплатный',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '300000',
  });
  if (credit) {
    await addAccount(api, created.id, {
      name: 'Кредитка 1',
      base: 'CREDIT',
      opening: '2026-12-01',
      balance: '-260000',
      limit: '500000',
      free: true,
      creditMode: 'LIMIT',
    });
  }
  const portfolio = await getPortfolio(api, created.id);
  return {
    portfolio,
    id: portfolio.id,
    account: (name) => portfolio.accounts.find((item) => item.name === name),
    category: (name) => portfolio.categories.find((item) => item.name === name),
  };
}

export async function seedSalaryHistory(api, seeded, { food = true } = {}) {
  const salary = seeded.account('Зарплатный');
  const salaryOperation = await addOperation(api, seeded.id, {
    name: 'Зарплата',
    kind: 'INCOME',
    amount: '160000',
    date: '2026-12-10',
    done: false,
  });
  await confirmOperation(api, seeded.id, salaryOperation.id, {
    date: '2026-12-11',
    amount: '145000',
    accountId: salary.id,
  });
  if (!food) return;
  await addOperation(api, seeded.id, {
    name: 'Еда на декабрь',
    kind: 'EXPENSE',
    amount: '50000',
    date: '2026-12-12',
    categoryId: seeded.category('Продукты').id,
    done: false,
  });
}

export async function seedCalendarHistory(api, seeded) {
  await seedSalaryHistory(api, seeded);
  const salary = seeded.account('Зарплатный');
  const credit = seeded.account('Кредитка 1');
  const foodOperation = await findOperation(api, seeded.id, 'Еда на декабрь');
  await confirmOperation(api, seeded.id, foodOperation.id, {
    date: '2026-12-12',
    amount: '30000',
    accountId: salary.id,
    remainder: 'MOVE',
    nextDate: '2026-12-19',
  });
  await apiPost(api, `/api/portfolios/${seeded.id}/operations/${foodOperation.id}/cancel`, {
    expectedPaid: money('30000'),
  });
  const refund = await apiPost(api, `/api/portfolios/${seeded.id}/operations/${foodOperation.id}/refund`, {
    amount: money('20000'),
    date: '2026-12-12',
    accountId: salary.id,
  });
  await confirmOperation(api, seeded.id, refund.id, {
    date: '2026-12-12',
    amount: '20000',
    accountId: salary.id,
  });
  const repayment = await addTransfer(api, {
    date: '2026-12-13',
    amount: '260000',
    transfer: 'REPAY',
    from: salary.id,
    to: credit.id,
    done: false,
  });
  await confirmTransfer(api, repayment.group, { date: '2026-12-13', amount: '260000' });
  await addTransfer(api, {
    date: '2026-12-18',
    amount: '200000',
    transfer: 'WITHDRAW',
    from: credit.id,
    to: salary.id,
    rate: '150',
    feeAccount: salary.id,
    done: false,
  });
}

async function findOperation(api, portfolioId, name) {
  const portfolio = await getPortfolio(api, portfolioId);
  const row = portfolio.rows.find((item) => item.name === name && !item.sourceId);
  if (!row) throw new Error('Operation not found: ' + name);
  return row;
}

export async function createInvitedUser(prefix) {
  if (!ADMIN_STATE) throw new Error('Admin state is not configured');
  const admin = await apiContext({ storageState: ADMIN_STATE });
  const user = await apiContext();
  try {
    const portfolios = await getPortfolios(admin);
    const invitePortfolio = portfolios.find((item) => item.name === 'Семья') ?? portfolios[0];
    if (!invitePortfolio) throw new Error('Admin portfolio is missing; run first-admin.spec.mjs first');
    const invitation = await apiPost(admin, `/api/portfolios/${invitePortfolio.id}/invitations`, {
      role: 'VIEWER',
    });
    const email = uniqueEmail(prefix);
    const password = uniquePassword();
    const registered = await apiPost(user, '/api/auth/register', {
      email,
      password,
      invite: invitation.token,
    });
    await apiPost(admin, `/api/portfolios/${invitePortfolio.id}/members/${registered.user.id}`, {
      action: 'REVOKE',
    });
    const state = await user.storageState();
    return { email, password, id: registered.user.id, api: user, cookies: state.cookies };
  } catch (error) {
    await user.dispose();
    throw error;
  } finally {
    await admin.dispose();
  }
}

export function telegramInitData(user, token = '123456:TEST-bot-token', startParam) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: 'AAEAAQ',
    user: JSON.stringify(user),
  });
  if (startParam) params.set('start_param', startParam);
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

export async function createTelegramUser(prefix = 'tg') {
  if (!ADMIN_STATE) throw new Error('Admin state is not configured');
  const admin = await apiContext({ storageState: ADMIN_STATE });
  const user = await apiContext();
  try {
    const portfolios = await getPortfolios(admin);
    const invitePortfolio = portfolios.find((item) => item.name === 'Семья') ?? portfolios[0];
    if (!invitePortfolio) throw new Error('Admin portfolio is missing; run first-admin.spec.mjs first');
    const invitation = await apiPost(admin, `/api/portfolios/${invitePortfolio.id}/invitations`, {
      role: 'VIEWER',
    });
    const telegramId = String(800000000 + Math.floor(Math.random() * 99999999));
    const initData = telegramInitData({
      id: Number(telegramId),
      first_name: 'Telegram',
      username: `${prefix}_${telegramId.slice(-6)}`,
    });
    const response = await user.post('/api/auth/telegram/webapp', {
      data: { initData, create: true, invite: invitation.token },
    });
    if (!response.ok()) {
      throw new Error(`Telegram webapp registration failed: ${response.status()} ${await response.text()}`);
    }
    const registered = await response.json();
    await apiPost(admin, `/api/portfolios/${invitePortfolio.id}/members/${registered.user.id}`, {
      action: 'REVOKE',
    });
    const state = await user.storageState();
    return { telegramId, id: registered.user.id, api: user, cookies: state.cookies };
  } catch (error) {
    await user.dispose();
    throw error;
  } finally {
    await admin.dispose();
  }
}

export const test = base.extend({
  monitorCsp: async ({ browserName }, use) => {
    const violations = [];
    await use(async (context) => {
      await context.exposeFunction('recordCspViolation', (directive, disposition) => {
        violations.push({ directive, disposition });
      });
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          globalThis.recordCspViolation(event.effectiveDirective, event.disposition);
        });
      });
    });
    expect(violations, `Нарушения Content Security Policy в ${browserName}`).toEqual([]);
  },
  context: async ({ context, monitorCsp }, use) => {
    await monitorCsp(context);
    await use(context);
  },
  userPrefix: ['user', { option: true }],
  user: async ({ context, userPrefix }, use) => {
    const created = await createInvitedUser(userPrefix);
    await context.addCookies(created.cookies);
    await use(created);
    await created.api.dispose();
  },
  portfolio: async ({ user }, use) => {
    await use(await standardPortfolio(user.api));
  },
});

export { expect };

export async function goToSection(page, name) {
  const nav = page.locator('nav.workspace-nav');
  const label = { 'Сводный обзор': 'Главная', Прогноз: 'Календарь', Аналитика: 'Отчёты' }[name] ?? name;
  if (label === 'Портфели' && page.viewportSize().width > 720) {
    await page.locator('.workspace-sidebar .portfolio-panel-title').click();
    return;
  }
  if (page.viewportSize().width > 720 || ['Главная', 'Календарь', 'Операции'].includes(label)) {
    await button(nav, label).click();
    return;
  }
  await nav.getByRole('link', { name: 'Ещё', exact: true }).click();
  await button(
    page.locator('.capabilities .navigation-menu [data-menu-scope="mobile"] .navigation-link'),
    label,
  ).click();
}
export async function openPortfolioById(page, portfolioId, name = 'Семья') {
  await page.goto('/accounts/' + portfolioId);
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}
/** Кнопка «Портфели» в панели портфелей открывает корень `/accounts`; помощник входит в портфель через список доступных портфелей. */
export async function openPortfolioAccounts(page, name = 'Семья') {
  await goToSection(page, 'Портфели');
  const list = page.getByRole('list', { name: 'Доступные портфели' });
  if (await list.isVisible().catch(() => false)) {
    await list.getByRole('link', { name: new RegExp(name) }).click();
  }
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}
export async function openJournalTools(page) {
  const toggle = page.locator('.journal-tools-toggle');
  if ((await toggle.isVisible().catch(() => false)) && (await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
}
