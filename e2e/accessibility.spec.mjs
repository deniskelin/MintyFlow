import { openSettings, backToAccounts } from './account-page.mjs';
import { measure, contrastSamples } from '../docs/ux-audit/measure.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ADMIN_STATE, BASE_URL, money } from './config.mjs';
import {
  addAccount,
  addOperation,
  addSeries,
  apiPost,
  button,
  confirmOperation,
  expect,
  fill,
  goToSection,
  openJournalTools,
  openPortfolioAccounts,
  seedSalaryHistory,
  test,
} from './fixtures.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const fixedNow = new Date('2026-12-12T09:00:00.000Z');
const stableCss = '*,*::before,*::after{animation:none!important;transition:none!important;}';
const viewports = [
  { name: '390x844', width: 390, height: 844 },
  { name: '1440x900', width: 1440, height: 900 },
];
const themes = ['light', 'dark'];

test.use({ userPrefix: 'a11y', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

async function injectAxe(page) {
  if (!(await page.evaluate(() => Boolean(globalThis.axe)))) {
    await page.evaluate(axeSource);
  }
}

async function audit(page, label) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  const violations = await page.evaluate(async () => {
    const result = await globalThis.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({
        target: node.target,
        html: node.html,
        summary: node.failureSummary,
      })),
    }));
  });
  expect.soft(violations, `axe violations: ${label}\n${JSON.stringify(violations, null, 2)}`).toEqual([]);
}

async function preparePage(page, theme, viewport) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.clock.setFixedTime(fixedNow);
  await page.goto('/');
  await expect(page.locator('nav.workspace-nav')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: stableCss });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await injectAxe(page);
}

async function seedFixture(user, portfolio) {
  await apiPost(user.api, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });
  await seedSalaryHistory(user.api, portfolio);
  const salary = portfolio.account('Зарплатный');
  const expense = await addOperation(user.api, portfolio.id, {
    name: 'Продукты на неделю',
    kind: 'EXPENSE',
    amount: '5000',
    date: '2026-12-12',
    accountId: salary.id,
    categoryId: portfolio.category('Продукты').id,
    done: false,
  });
  await confirmOperation(user.api, portfolio.id, expense.id, {
    date: '2026-12-12',
    amount: '5000',
    accountId: salary.id,
    allowNegative: true,
  });
  const savings = await addAccount(user.api, portfolio.id, {
    name: 'Накопительный',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '150000',
    savings: true,
  });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/goals`, {
    name: 'Отпуск',
    targetAmount: money('200000'),
    targetDate: '2027-06-01',
    accountIds: [savings.id],
    contributions: [{ amount: money('10000'), date: '2027-01-10', recurring: true }],
  });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/envelopes`, {
    categoryId: portfolio.category('Дача').id,
    month: '2026-12',
    amount: money('3000'),
  });
  await addSeries(user.api, portfolio.id, {
    name: 'Подписка',
    kind: 'EXPENSE',
    amount: '5000',
    date: '2026-12-20',
    accountId: salary.id,
    categoryId: '',
    comment: '',
    tags: [],
    schedule: {
      start: '2026-12-20',
      unit: 'MONTH',
      interval: 1,
      days: [20],
      weekdays: [1],
      ordinal: 1,
      weekday: 1,
      offset: 0,
      missing: 'LAST',
      weekend: 'NEXT',
      calendar: 'RU',
    },
  });
}

const settingsSectionKeys = {
  'Мой аккаунт': 'account',
  Аккаунт: 'account',
  Безопасность: 'security',
  'Устройства и действия': 'devices',
  Уведомления: 'notifications',
  'Telegram-уведомления': 'telegram',
  'Архив данных': 'data',
  Визуализация: 'appearance',
  'Помощь и знакомство': 'help',
  'О программе': 'about',
  'Приложение и состояние системы': 'about',
  Администрирование: 'admin',
  'Опасная зона': 'account',
};

const settingsHeadings = {
  'Мой аккаунт': /^(Аккаунт|Мой аккаунт)$/,
  Аккаунт: /^(Аккаунт|Мой аккаунт)$/,
  Безопасность: /^Безопасность$/,
  'Устройства и действия': /^Устройства и действия$/,
  Уведомления: /^Уведомления$/,
  'Telegram-уведомления': /^Telegram-уведомления$/,
  'Архив данных': /^Архив данных$/,
  Визуализация: /^Визуализация$/,
  'Помощь и знакомство': /^Помощь и знакомство$/,
  'О программе': /^О программе$/,
  'Приложение и состояние системы': /^О программе$/,
  'Опасная зона': /^(Аккаунт|Мой аккаунт)$/,
};

async function showSettingsSection(page, name) {
  const key = settingsSectionKeys[name];
  await page.goto('/settings/' + key);
  const heading = page
    .locator('.settings-content')
    .getByRole('heading', { name: settingsHeadings[name] ?? new RegExp(`^${name}$`) })
    .first();
  await expect(heading).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: stableCss });
  await page.evaluate(() => document.fonts.ready);
  await injectAxe(page);
}

for (const theme of themes) {
  for (const viewport of viewports) {
    const suffix = `${viewport.name} ${theme}`;

    test(`core screens have no axe violations (${suffix})`, async ({ page, user, portfolio }) => {
      test.setTimeout(300000);
      await seedFixture(user, portfolio);
      await preparePage(page, theme, viewport);

      await expect(page.locator('.tile-free')).toBeVisible();
      await audit(page, `home ${suffix}`);

      if (viewport.width <= 720) {
        await page.locator('nav.workspace-nav').getByRole('link', { name: 'Ещё', exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: 'Ещё', exact: true })).toBeVisible();
        await audit(page, `mobile-capabilities ${suffix}`);
      } else {
        await page.locator('nav.workspace-nav').getByRole('link', { name: 'Все возможности', exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: 'Все возможности', exact: true })).toBeVisible();
        await audit(page, `desktop-capabilities ${suffix}`);
      }

      await openPortfolioAccounts(page);
      await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
      await openSettings(page, 'Зарплатный');
      await audit(page, 'account settings ' + suffix);
      await page.locator('#account-tab-settings').press('ArrowLeft');
      await expect(page.locator('#account-tab-overview')).toBeFocused();
      await audit(page, 'account overview ' + suffix);
      await backToAccounts(page);
      await expect(page.getByRole('heading', { level: 1, name: 'Семья', exact: true })).toBeFocused();
      await goToSection(page, 'Операции');
      await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
      await expect(page.locator('.ledger-row').first()).toBeVisible();
      await audit(page, `operations ${suffix}`);

      const opener = page.getByRole('button', { name: 'Операция', exact: true }).filter({ visible: true }).last();
      await opener.press('Enter');
      const operationDialog = page.locator('dialog[open]');
      await expect(operationDialog).toBeVisible();
      await audit(page, `operation-dialog ${suffix}`);

      await operationDialog.locator('[data-date-field="date"] .period-trigger').click();
      const picker = page.locator('.picker-popover');
      await expect(picker).toBeVisible();
      await audit(page, `date-picker ${suffix}`);
      await page.keyboard.press('Escape');
      await expect(picker).toHaveCount(0);
      await expect(operationDialog).toBeVisible();

      await fill(page, 'amount', '1234,56');
      await operationDialog.getByText('Дополнительные параметры', { exact: true }).click();
      await fill(page, 'name', 'Проверка ошибки');
      await operationDialog.locator('select[name=accountId]').selectOption({ label: 'Зарплатный' });
      const failPost = async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
          return;
        }
        await route.continue();
      };
      await page.route('**/api/portfolios/*/operations', failPost);
      try {
        await button(page, 'Сохранить').click();
        await expect(operationDialog.getByRole('alert')).toHaveText('Проверьте заполненные поля.');
        await audit(page, `operation-form-error ${suffix}`);
      } finally {
        await page.unroute('**/api/portfolios/*/operations', failPost);
      }
      await page.keyboard.press('Escape');
      await expect(operationDialog).toHaveCount(0);
      await expect(opener).toBeFocused();

      await openJournalTools(page);
      await button(page, 'История операций').click();
      await expect(page.locator('dialog[open] .op-history')).toBeVisible();
      await expect(page.locator('.op-history .history-item').first()).toBeVisible();
      await audit(page, `operation-history ${suffix}`);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);

      await openJournalTools(page);
      await button(page, 'Регулярные').click();
      const regularDialog = page.locator('dialog[open]');
      await expect(regularDialog.getByRole('heading', { name: 'Регулярные', exact: true })).toBeVisible();
      await expect(regularDialog).toContainText('Подписка');
      await audit(page, `recurring-dialog ${suffix}`);
      await page.keyboard.press('Escape');
      await expect(regularDialog).toHaveCount(0);

      await openPortfolioAccounts(page);
      await page.locator('#tab-budget').click();
      await expect(page.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
      await expect(page.locator('.goals')).toContainText('Отпуск');
      await expect(page.locator('.envelopes')).toContainText('Дача');
      await audit(page, `accounts ${suffix}`);

      await page.locator('.goals .goals-add').click();
      await expect(page.locator('.goals-form')).toBeVisible();
      await audit(page, `goal-form ${suffix}`);
      await page.locator('.goals-form').getByRole('button', { name: 'Отмена', exact: true }).click();
      await expect(page.locator('.goals-form')).toHaveCount(0);

      await page.locator('.envelopes .envelopes-add').click();
      await expect(page.locator('.envelopes-form')).toBeVisible();
      await audit(page, `envelope-form ${suffix}`);
      await page.locator('.envelopes-form').getByRole('button', { name: 'Отмена', exact: true }).click();
      await expect(page.locator('.envelopes-form')).toHaveCount(0);

      await page.locator('#tab-accounts').click();
      await button(page, 'Добавить счёт').click();
      await expect(page.getByRole('heading', { level: 1, name: 'Новый счёт', exact: true })).toBeVisible();
      await audit(page, `account-screen ${suffix}`);
      await button(page, 'Отмена').click();
      await expect(page.locator('.account-row').first()).toBeVisible();

      await goToSection(page, 'Прогноз');
      await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
      await audit(page, `calendar ${suffix}`);
      if (viewport.width <= 720) {
        await page.locator('.cal-cell[data-date="2026-12-15"] .cal-pick').click();
        const dayPanel = page.locator('.cal-panel');
        await expect(dayPanel).toBeVisible();
        await expect(dayPanel).toHaveAttribute('role', 'dialog');
        await audit(page, `calendar-day-sheet ${suffix}`);
        await page.keyboard.press('Escape');
        await expect(dayPanel).toBeHidden();
      }

      await goToSection(page, 'Аналитика');
      await expect(page.locator('.figure').first()).toBeVisible();
      const modeSelect = page.getByRole('combobox', { name: 'Раздел аналитики' });
      const modes = [
        ['summary', '.figure'],
        ['monthly', '.bar-set'],
        ['categories', '.ring-section'],
        ['plan', '.comparison summary'],
        ['capital', '.trend'],
        ['credit', '.credit-section'],
        ['forecast', '.goal-field'],
      ];
      for (const [value, selector] of modes) {
        await modeSelect.selectOption(value);
        await expect(page.locator(selector).first()).toBeVisible();
        await audit(page, `analytics-${value} ${suffix}`);
      }

      await showSettingsSection(page, 'Аккаунт');
      await expect(
        page.locator('.settings-content').getByRole('heading', { name: /^(Аккаунт|Мой аккаунт)$/ }),
      ).toBeVisible();
      await audit(page, `settings-account ${suffix}`);

      await showSettingsSection(page, 'Безопасность');
      await audit(page, `settings-security ${suffix}`);

      await showSettingsSection(page, 'Устройства и действия');
      await audit(page, `settings-devices ${suffix}`);
      await page.getByRole('tab', { name: 'Журнал действий', exact: true }).click();
      const journal = page.locator('.admin-journal');
      await expect(journal).toBeVisible();
      await expect(journal.locator('[data-testid="journal-row"]').first()).toBeVisible();

      await journal.locator('.journal-filters-button').click();
      const filterPanel = page.locator('#journal-filters-panel');
      await expect(filterPanel).toBeVisible();
      await audit(page, `journal-filters ${suffix}`);
      await page.keyboard.press('Escape');
      await expect(filterPanel).toHaveCount(0);

      const detailsButton = journal.locator('[data-testid="journal-details-button"]').first();
      await detailsButton.click();
      const details = page.locator('[data-testid="journal-details"]');
      await expect(details).toBeVisible();
      await audit(page, `journal-details ${suffix}`);
      await page.keyboard.press('Escape');
      await expect(details).toHaveCount(0);

      await showSettingsSection(page, 'О программе');
      await audit(page, `settings-app ${suffix}`);

      await showSettingsSection(page, 'Визуализация');
      await audit(page, `settings-appearance ${suffix}`);

      await showSettingsSection(page, 'Помощь и знакомство');
      await audit(page, `settings-help ${suffix}`);

      await showSettingsSection(page, 'Telegram-уведомления');
      await audit(page, `settings-telegram ${suffix}`);

      await showSettingsSection(page, 'Опасная зона');
      await page.getByRole('button', { name: 'Опасная зона', exact: true }).click();
      await expect(page.locator('.danger-card button').first()).toBeVisible();
      await audit(page, `settings-danger ${suffix}`);
      await page.locator('.danger-card .danger-button').first().click();
      await expect(page.getByRole('heading', { name: 'Подтвердите сброс данных', exact: true })).toBeVisible();
      await audit(page, `danger-confirm ${suffix}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('heading', { name: 'Опасная зона', exact: true })).toBeVisible();
    });

    test(`auth screens have no axe violations (${suffix})`, async ({ browser, user, portfolio }) => {
      const invitation = await apiPost(user.api, `/api/portfolios/${portfolio.id}/invitations`, { role: 'VIEWER' });
      const context = await browser.newContext({
        baseURL: BASE_URL,
        locale: 'ru-RU',
        timezoneId: 'Europe/Moscow',
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: theme,
        reducedMotion: 'reduce',
      });
      const guest = await context.newPage();
      try {
        await guest.clock.setFixedTime(fixedNow);
        await guest.goto('/#invite=' + invitation.token);
        await expect(guest.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
        await guest.addStyleTag({ content: stableCss });
        await guest.evaluate(() => document.fonts.ready);
        await injectAxe(guest);
        await audit(guest, `auth-login-invite ${suffix}`);
        await button(guest, 'Регистрация по приглашению').click();
        await expect(guest.getByRole('heading', { name: 'Регистрация по приглашению', exact: true })).toBeVisible();
        await audit(guest, `auth-register ${suffix}`);
      } finally {
        await context.close();
      }
    });

    test(`admin screens have no axe violations (${suffix})`, async ({ browser, user, portfolio }) => {
      await seedSalaryHistory(user.api, portfolio);
      const context = await browser.newContext({
        baseURL: BASE_URL,
        storageState: ADMIN_STATE,
        locale: 'ru-RU',
        timezoneId: 'Europe/Moscow',
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: theme,
        reducedMotion: 'reduce',
      });
      const admin = await context.newPage();
      try {
        await admin.clock.setFixedTime(fixedNow);
        await admin.goto('/');
        const adminButton = admin.getByRole('button', { name: 'Администратор', exact: true });
        await expect(adminButton).toBeVisible();
        await admin.addStyleTag({ content: stableCss });
        await admin.evaluate(() => document.fonts.ready);
        await injectAxe(admin);
        await adminButton.click();
        await expect(admin.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
        await expect(admin.locator('input[name=query]')).toBeVisible();
        await audit(admin, `admin-list ${suffix}`);
        await admin.locator('input[name=query]').fill(user.email);
        await button(admin, 'Найти').click();
        const rowOrCard =
          viewport.width <= 720
            ? admin.locator('.admin-cards .admin-user-card').filter({ hasText: user.email })
            : admin.locator('.admin-table tbody tr').filter({ hasText: user.email });
        await expect(rowOrCard).toBeVisible();
        await rowOrCard.getByRole('button', { name: 'Открыть', exact: true }).click();
        await expect(admin.getByRole('heading', { name: user.email, exact: true })).toBeVisible();
        await expect(admin.locator('.admin-journal')).toBeVisible();
        await audit(admin, `admin-user-card ${suffix}`);
        await admin.getByRole('link', { name: 'Глобальные настройки' }).click();
        await expect(admin.locator('.admin-registration')).toBeVisible();
        await audit(admin, `admin-settings ${suffix}`);
        await admin.getByRole('link', { name: 'Общий журнал действий' }).click();
        await expect(admin.locator('.admin-event').first()).toBeVisible();
        await audit(admin, `admin-journal ${suffix}`);
      } finally {
        await context.close();
      }
    });
  }
}

test('calendar cash gaps keep axe clean in light theme', async ({ page, user, portfolio }) => {
  test.setTimeout(180000);
  await apiPost(user.api, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });
  await seedSalaryHistory(user.api, portfolio);
  const salary = portfolio.account('Зарплатный');
  const categoryId = portfolio.category('Продукты').id;
  for (let day = 1; day <= 31; day += 1) {
    await addOperation(user.api, portfolio.id, {
      name: `Мартовский расход ${day}`,
      kind: 'EXPENSE',
      amount: '900000',
      date: `2027-03-${String(day).padStart(2, '0')}`,
      accountId: salary.id,
      categoryId,
      done: false,
    });
  }
  await preparePage(page, 'light', { width: 1440, height: 900 });
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
  for (const first of ['2027-01-01', '2027-02-01', '2027-03-01']) {
    await button(page, 'Вперёд на период').click();
    await expect(page.locator('.cal-grid [data-date]').first()).toHaveAttribute('data-date', first);
  }
  await expect(page.locator('.cal-gaps summary')).toContainText('31');
  await audit(page, 'calendar-gap-march light 1440');
  await page.locator('.cal-gaps > summary').click();
  await expect(page.locator('.cal-gaps')).toHaveAttribute('open', '');
  await expect(page.locator('.cal-gap-row')).toHaveCount(31);
  await audit(page, 'calendar-gap-open-march light 1440');
});

test('palette picker in appearance settings remains accessible in all palettes', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await preparePage(page, 'light', viewports[1]);
  await page.goto('/settings/appearance');
  await expect(
    page.locator('.settings-content').getByRole('heading', { name: 'Визуализация', exact: true }),
  ).toBeVisible();
  await page.addStyleTag({ content: stableCss });
  await page.evaluate(() => document.fonts.ready);
  await injectAxe(page);
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const id of [
      'ruby',
      'terracotta',
      'amber',
      'olive',
      'pine',
      'mint',
      'lagoon',
      'ocean',
      'indigo',
      'iris',
      'plum',
      'berry',
      'rose',
      'sand',
      'graphite',
    ]) {
      await page.locator('.palette-picker input[value="' + id + '"]').check();
      if (id === 'mint') await audit(page, 'picker ' + theme);
      await expect(page.locator('html')).toHaveAttribute('data-palette', id);
      await audit(page, id + ' ' + theme);
    }
  }
});

test('skip link bypasses navigation in high contrast', async ({ page, portfolio }) => {
  expect(portfolio.id).toBeTruthy();
  await page.emulateMedia({ forcedColors: 'active', contrast: 'more' });
  const response = await page.goto('/');
  expect(response.headers()['content-security-policy']).toContain("script-src 'self'");
  expect(response.headers()['strict-transport-security']).toContain('max-age=31536000');
  expect(response.headers()['permissions-policy']).toContain('camera=()');
  await expect(page.locator('nav.workspace-nav')).toBeVisible();
  // Первый keydown завершает сбор LCP в web-vitals. Дожидаемся метрики до нажатия Tab.
  await expect
    .poll(() => page.evaluate(() => globalThis.performance.getEntriesByName('LCP', 'mark').length))
    .toBeGreaterThan(0);
  await page.keyboard.press('Tab');
  const link = page.getByRole('link', { name: 'Перейти к содержимому' });
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('outline-style', 'dashed');
  await page.keyboard.press('Enter');
  await expect(page.locator('.workspace-main')).toBeFocused();
});

async function checkContrast(locator, property = 'color', minimum = 4.5) {
  await expect(locator).toBeVisible();
  const colors = await locator.evaluate((element, key) => {
    let background = element;
    while (background && /^rgba\(.+, 0\)$/.test(getComputedStyle(background).backgroundColor))
      background = background.parentElement;
    return [getComputedStyle(element)[key], getComputedStyle(background).backgroundColor];
  }, property);
  const [ink, surface] = colors.map((rgb) => {
    expect(rgb).toMatch(/^rgb\(/);
    return (
      '#' +
      rgb
        .match(/\d+/g)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')
    );
  });
  const [{ ratio }] = contrastSamples(ink, [surface]);
  expect(ratio, locator.toString() + ' ' + colors).toBeGreaterThanOrEqual(minimum);
}

for (const mode of ['forced', 'more']) {
  for (const theme of themes) {
    test('keyboard and contrast ' + mode + ' ' + theme, async ({ page, portfolio }) => {
      expect(portfolio.id).toBeTruthy();
      await page.emulateMedia({
        colorScheme: theme,
        reducedMotion: 'reduce',
        ...(mode === 'forced' ? { forcedColors: 'active' } : { contrast: 'more' }),
      });
      await page.goto('/');
      await expect(page.locator('nav.workspace-nav')).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(page.locator('.skip-link')).toBeFocused();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await expect(page.locator('#workspace-content :focus')).toHaveCount(1);
      await openPortfolioAccounts(page);
      const gear = button(page, 'Настройки счёта · Зарплатный');
      await page.locator('.account-row').filter({ hasText: 'Зарплатный' }).press('Tab');
      await expect(gear).toBeFocused();
      await expect(gear).toHaveCSS('outline-style', mode === 'forced' ? 'dashed' : 'solid');
      await checkContrast(gear.locator('svg'), 'stroke', 3);
      await checkContrast(gear, 'outlineColor', 3);
      await gear.press('Enter');
      await expect(page.locator('#account-title')).toBeFocused();
      await checkContrast(page.locator('.account-page .account-sum'));
      const field = page.locator('.account-settings-content [name=name]');
      await expect(field).toHaveCSS('border-top-style', 'solid');
      await checkContrast(field, 'borderTopColor', 3);
      await field.fill('Черновик');
      const tab = page.locator('#account-tab-settings');
      await tab.press('ArrowLeft');
      const dialog = page.getByRole('dialog', { name: 'Есть несохранённые изменения' });
      await expect(dialog).toHaveAccessibleDescription(/данные.*потеряны/);
      await expect(button(dialog, 'Остаться')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(button(dialog, 'Продолжить')).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Escape');
      await expect(tab).toBeFocused();
      await expect(field).toHaveValue('Черновик');
      await button(page.locator('.account-settings-content'), 'Сохранить').press('Enter');
      const saved = page.locator('.account-saved');
      await expect(saved).toHaveText('Изменения сохранены');
      await checkContrast(saved);
      const metrics = await page.evaluate(measure);
      console.log(mode, theme, metrics.overflowX, metrics.effectiveSmall24);
      expect(metrics.overflowX).toBe(0);
      const breadcrumbs = page.getByRole('navigation', { name: 'Путь экрана' });
      await breadcrumbs.getByRole('link', { name: 'Семья', exact: true }).press('Enter');
      await expect(page.locator('.account-page')).toHaveCount(0);
      await expect(button(page, 'Настройки счёта · Черновик')).toBeVisible();
      const profile = page.locator('button.profile');
      await profile.focus();
      await profile.press('Enter');
      await expect(page).toHaveURL('/settings/account');
      await expect(
        page
          .locator('.settings-content')
          .getByRole('heading', { name: /^(Аккаунт|Мой аккаунт)$/ })
          .first(),
      ).toBeVisible();
    });
  }
}
