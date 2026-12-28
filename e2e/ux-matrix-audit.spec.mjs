import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { request as apiRequest } from '@playwright/test';
import { ADMIN_STATE, BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  addAccount,
  addOperation,
  addSeries,
  apiPost,
  button,
  confirmOperation,
  createPortfolio,
  expect,
  getPortfolio,
  goToSection,
  openJournalTools,
  openPortfolioAccounts,
  standardPortfolio,
  test,
} from './fixtures.mjs';
import { measure } from '../docs/ux-audit/measure.mjs';

// Повторный прогон матрицы baseline-2026-12-22.csv на синтетических данных.
// Запускается только по явному запросу, чтобы не замедлять обычный E2E:
//   MINTYFLOW_UX_MATRIX=1 MINTYFLOW_UX_MATRIX_OUT=.local/ux-matrix-re-run.jsonl \
//   MINTYFLOW_UX_AXE=<путь к axe.min.js> pnpm exec playwright test e2e/ux-matrix-audit.spec.mjs
const ENABLED = process.env.MINTYFLOW_UX_MATRIX === '1';
const OUT = resolve(process.env.MINTYFLOW_UX_MATRIX_OUT || '.local/ux-matrix-re-run.jsonl');
const ERRORS = OUT.replace(/\.jsonl$/u, '') + '.errors.jsonl';
const AXE_PATH = process.env.MINTYFLOW_UX_AXE ? resolve(process.env.MINTYFLOW_UX_AXE) : '';

const fixedNow = new Date('2026-12-12T09:00:00.000Z');

function currentSha() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'local';
  }
}
const SHA = currentSha();

function parseBaseline() {
  const text = readFileSync(
    new URL('../docs/ux-audit/2026-12-22/baseline-2026-12-22.csv', import.meta.url),
    'utf8',
  );
  const lines = text.trim().split(/\r?\n/u);
  return lines.slice(1).map((line) => {
    const [screen, viewport, theme] = line.split(',');
    const [width, height] = viewport.split('x').map(Number);
    return { screen, viewport, theme, width, height };
  });
}
const baselineRows = parseBaseline();
const pointsFor = (screen) => baselineRows.filter((row) => row.screen === screen);
const newPoints = (screen, viewports = ['390x844', '1440x900'], themes = ['light', 'dark']) =>
  viewports.flatMap((viewport) => {
    const [width, height] = viewport.split('x').map(Number);
    return themes.map((theme) => ({ screen, viewport, theme, width, height }));
  });

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(value) + '\n');
}

let axeDetails = [];
let axeIssues = [];
async function runAxe(page) {
  if (!AXE_PATH || !existsSync(AXE_PATH)) return 'NA';
  if (!(await page.evaluate(() => !!globalThis.axe))) await page.evaluate(readFileSync(AXE_PATH, 'utf8'));
  const result = await page.evaluate(async () => {
    const options = { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } };
    const report = await globalThis.axe.run(document, options);
    return {
      rules: report.violations.length,
      ids: [...new Set(report.violations.map((violation) => violation.id))],
      issues: report.violations.flatMap((violation) =>
        violation.nodes.slice(0, 2).map((node) => ({
          id: violation.id,
          target: node.target.join(' '),
          summary: String(node.failureSummary ?? '')
            .replace(/\s+/gu, ' ')
            .slice(0, 240),
        })),
      ),
    };
  });
  axeDetails = result.ids;
  axeIssues = result.issues;
  return result.rules;
}

async function record(page, screen, point, hints = 'off') {
  const geometry = await page.evaluate(measure);
  const axeRules = await runAxe(page);
  const row = {
    screen,
    viewport: geometry.viewport,
    theme: point.theme,
    height: geometry.height,
    overflowX: geometry.overflowX,
    targets: geometry.targets,
    small24: geometry.small24,
    small44: geometry.small44,
    contrastCandidates: 'NA',
    axeRules,
    sha: SHA,
    takenAtUtc: new Date().toISOString(),
    timeZone: geometry.timeZone,
    hints,
    density: geometry.density,
    method: geometry.method,
    targetStatus: geometry.targetStatus,
    effectiveSmall24: geometry.effectiveSmall24,
    effectiveSmall44: geometry.effectiveSmall44,
    spacingClear: geometry.spacingException.clear,
    spacingConflict: geometry.spacingException.conflict,
    spacingReview: geometry.spacingException.review,
    ...(axeIssues.length ? { axeIssues } : {}),
  };
  writeJson(OUT, row);
  if (axeDetails.length) console.log('UX_MATRIX_AXE', screen, point.viewport, point.theme, axeDetails.join(','));
  if (axeIssues.length) {
    console.log('UX_MATRIX_AXE_ISSUES', screen, point.viewport, point.theme, JSON.stringify(axeIssues));
  }
  console.log('UX_MATRIX_ROW', JSON.stringify(row));
  return row;
}

const errorMessage = (error) =>
  String(error?.message ?? error)
    .split('\n')[0]
    .slice(0, 300);

async function basePrepare(page, point) {
  await page.setViewportSize({ width: point.width, height: point.height });
  await page.emulateMedia({ colorScheme: point.theme, reducedMotion: 'reduce' });
  await page.clock.setFixedTime(fixedNow);
}

async function openApp(page, point, waitWorkspace = true) {
  await basePrepare(page, point);
  await page.goto('/');
  if (waitWorkspace) await expect(page.locator('.workspace')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.evaluate(() => globalThis.scrollTo(0, 0)).catch(() => {});
}

async function measurePoint(page, screen, point, open, { hints = 'off', waitWorkspace = true } = {}) {
  try {
    await openApp(page, point, waitWorkspace);
    await open(page, point);
    await settle(page);
    await record(page, screen, point, hints);
  } catch (error) {
    const message = errorMessage(error);
    writeJson(ERRORS, { screen, viewport: point.viewport, theme: point.theme, message });
    console.error('UX_MATRIX_ERROR', screen, point.viewport, point.theme, message);
  }
}

async function seedBaselineFixture(user) {
  const seeded = await standardPortfolio(user.api, { categories: ['Дача'] });
  const family = seeded.id;
  const salary = seeded.account('Зарплатный');
  const familyNow = await getPortfolio(user.api, family);
  const food = seeded.category('Продукты');
  const dacha = seeded.category('Дача');
  const housing = familyNow.categories.find((item) => item.name === 'Жильё');
  const transport = familyNow.categories.find((item) => item.name === 'Транспорт');

  const savings = await addAccount(user.api, family, {
    name: 'Накопительный',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '150000',
    savings: true,
  });
  await addAccount(user.api, family, {
    name: 'Резервный',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '50000',
  });

  const trip = await createPortfolio(user.api, { name: 'Отпуск', minimum: '0' });
  await addAccount(user.api, trip.id, {
    name: 'Отпускные',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '40000',
  });
  await addAccount(user.api, trip.id, {
    name: 'Карта Отпуск',
    base: 'DEBIT',
    opening: '2026-01-01',
    balance: '20000',
  });

  const archived = await createPortfolio(user.api, { name: 'Дача 2025', minimum: '0' });
  await apiPost(user.api, `/api/portfolios/${archived.id}/lifecycle`, { action: 'ARCHIVE' });

  // Подсказки отключаются, чтобы одинаковые состояния снимались без разовых баннеров.
  await apiPost(user.api, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });

  for (const name of ['Отпуск', 'Новый автомобиль']) {
    await apiPost(user.api, `/api/portfolios/${family}/goals`, {
      name,
      targetAmount: name === 'Отпуск' ? '20000000' : '80000000',
      targetDate: '2027-06-01',
      accountIds: [savings.id],
      contributions: [{ amount: '1000000', date: '2027-01-10', recurring: true }],
    });
  }
  await apiPost(user.api, `/api/portfolios/${family}/envelopes`, {
    categoryId: food.id,
    month: '2026-12',
    amount: '900000',
  });
  await apiPost(user.api, `/api/portfolios/${family}/envelopes`, {
    categoryId: dacha.id,
    month: '2026-12',
    amount: '300000',
  });

  // 75 обычных операций + 2 первые операции регулярных серий + 4 операции
  // второго активного портфеля = 81 операция, как в исходном наборе аудита.
  const decOps = [
    ['Зарплата', 'INCOME', '160000', '2026-12-10', salary.id, undefined, true],
    ['Еда на декабрь', 'EXPENSE', '50000', '2026-12-12', salary.id, food.id, false],
    ['Просроченная подписка', 'EXPENSE', '1000', '2026-12-10', salary.id, food.id, false],
    ['Аренда квартиры', 'EXPENSE', '45000', '2026-12-15', salary.id, housing.id, false],
    ['Продукты недели', 'EXPENSE', '6500', '2026-12-16', salary.id, food.id, false],
    ['Метро и такси', 'EXPENSE', '2400', '2026-12-17', salary.id, transport.id, false],
    ['Подарки', 'EXPENSE', '8000', '2026-12-18', salary.id, dacha.id, false],
    ['Интернет', 'EXPENSE', '900', '2026-12-19', salary.id, housing.id, false],
    ['Кафе', 'EXPENSE', '3200', '2026-12-20', salary.id, food.id, false],
    ['Лекарства', 'EXPENSE', '2100', '2026-12-21', salary.id, food.id, false],
    ['Поездка на дачу', 'EXPENSE', '5000', '2026-12-22', salary.id, transport.id, false],
    ['Коммунальные', 'EXPENSE', '7200', '2026-12-23', salary.id, housing.id, false],
    ['Кино', 'EXPENSE', '1800', '2026-12-24', salary.id, dacha.id, false],
    ['Продукты к празднику', 'EXPENSE', '12000', '2026-12-25', salary.id, food.id, false],
    ['Премия', 'INCOME', '30000', '2026-12-26', salary.id, undefined, false],
    ['Ремонт', 'EXPENSE', '15000', '2026-12-27', salary.id, housing.id, false],
    ['Такси', 'EXPENSE', '1300', '2026-12-28', salary.id, transport.id, false],
  ];
  for (const [name, kind, amount, date, accountId, categoryId, confirm] of decOps) {
    const operation = await addOperation(user.api, family, {
      name,
      kind,
      amount,
      date,
      accountId,
      ...(categoryId ? { categoryId } : {}),
      done: false,
    });
    if (confirm) {
      await confirmOperation(user.api, family, operation.id, {
        date,
        amount,
        accountId,
      });
    }
  }
  // Одна фактическая операция для отчётов «План и факт» и фактов в аналитике.
  const confirmedFood = await addOperation(user.api, family, {
    name: 'Фактические продукты',
    kind: 'EXPENSE',
    amount: '12000',
    date: '2026-12-12',
    accountId: salary.id,
    categoryId: food.id,
    done: false,
  });
  await confirmOperation(user.api, family, confirmedFood.id, {
    date: '2026-12-12',
    amount: '12000',
    accountId: salary.id,
  });
  const decOpsCount = decOps.length + 1;

  const planned = (month, count, startDay, categoryIds) =>
    Array.from({ length: count }, (_, index) => [
      `План ${month} ${index + 1}`,
      'EXPENSE',
      String(1500 + index * 250),
      `${month}-${String(startDay + (index % 12)).padStart(2, '0')}`,
      salary.id,
      categoryIds[index % categoryIds.length],
    ]);
  const otherOps = [
    ...planned('2027-01', 10, 5, [food.id, housing.id, transport.id]),
    ...planned('2027-02', 8, 4, [food.id, housing.id]),
    ...Array.from({ length: 31 }, (_, index) => [
      `Мартовский расход ${index + 1}`,
      'EXPENSE',
      '900000',
      `2027-03-${String(index + 1).padStart(2, '0')}`,
      salary.id,
      housing.id,
    ]),
    ...planned('2027-04', 8, 3, [food.id, dacha.id]),
  ];
  for (const [name, kind, amount, date, accountId, categoryId] of otherOps) {
    await addOperation(user.api, family, { name, kind, amount, date, accountId, categoryId, done: false });
  }
  const expectedFamilyOps = decOpsCount + otherOps.length;
  // 75 обычных + 2 серии = 77; если состав изменился, это отметится в отчёте, а не молча.
  console.log('UX_MATRIX_SEED', JSON.stringify({ expectedFamilyOps, decOpsCount, otherOps: otherOps.length }));

  const scheduleBase = {
    unit: 'MONTH',
    interval: 1,
    days: [15],
    weekdays: [1],
    ordinal: 1,
    weekday: 1,
    offset: 0,
    missing: 'LAST',
    weekend: 'KEEP',
    calendar: 'WEEK',
  };
  await addSeries(user.api, family, {
    name: 'Подписка',
    kind: 'EXPENSE',
    amount: '5000',
    accountId: salary.id,
    categoryId: food.id,
    comment: '',
    tags: [],
    schedule: { ...scheduleBase, start: '2027-06-15', days: [15], count: 1 },
  });
  await addSeries(user.api, family, {
    name: 'Аренда 2027',
    kind: 'EXPENSE',
    amount: '30000',
    accountId: salary.id,
    categoryId: housing?.id ?? undefined,
    comment: '',
    tags: [],
    schedule: { ...scheduleBase, start: '2027-06-20', days: [20], count: 1 },
  });

  const tripAccounts = (await getPortfolio(user.api, trip.id)).accounts;
  for (const [name, amount, date] of [
    ['Отель', '18000', '2026-12-14'],
    ['Билеты', '9000', '2026-12-15'],
    ['Экскурсии', '4500', '2026-12-18'],
    ['Сувениры', '2000', '2026-12-21'],
  ]) {
    await addOperation(user.api, trip.id, {
      name,
      kind: 'EXPENSE',
      amount,
      date,
      accountId: tripAccounts[0].id,
      done: false,
    });
  }

  await apiPost(user.api, `/api/portfolios/${family}/snapshots`, {
    name: 'Начало декабря',
    today: '2026-12-12',
  });
  await apiPost(user.api, `/api/portfolios/${family}/snapshots`, {
    name: 'Перед праздниками',
    today: '2026-12-12',
  });
  await apiPost(user.api, `/api/portfolios/${family}/scenarios`, {
    name: 'Отпуск 2027',
    changes: [],
  });

  return { family, trip: trip.id, archived: archived.id, salary, savings, food, dacha };
}

async function goAccounts(page) {
  await openPortfolioAccounts(page);
  await expect(page.locator('.detail h1').first()).toBeVisible();
  await expect(page.locator('#portfolio-accounts')).toBeVisible();
  // Goals загружаются отдельным запросом после workspace: ждём их, чтобы высота была стабильной.
  await expect(page.locator('.goals .goal-card')).toHaveCount(2);
}

async function goOperations(page) {
  await goAccounts(page);
  await goToSection(page, 'Операции');
  await expect(page.locator('.ledger-table')).toBeVisible();
  await expect(page.locator('.ledger-row').first()).toBeVisible();
}

async function selectPortfolio(page, name) {
  const buttonLocator = page.locator(`.workspace-sidebar .portfolio-panel .choices button[title="${name}"]`);
  if (await buttonLocator.isVisible().catch(() => false)) {
    await buttonLocator.click();
    return;
  }
  const select = page.locator('.mobile-select select');
  await expect(select).toBeVisible();
  await select.selectOption({ label: name });
}

async function openForecast(page) {
  await selectPortfolio(page, 'Семья');
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.cal-controls')).toBeVisible();
  const viewSelect = page.getByLabel('Представление', { exact: true });
  if ((await viewSelect.inputValue().catch(() => '')) !== 'month') await viewSelect.selectOption('month');
  await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
  await expect(page.locator('.cal-grid [data-date]')).toHaveCount(31);
}

async function openAnalytics(page, mode = 'summary') {
  await goToSection(page, 'Аналитика');
  await expect(page.locator('.reports')).toBeVisible();
  if (mode !== 'summary') {
    await page.getByRole('combobox', { name: 'Раздел аналитики' }).selectOption(mode);
  }
  const markers = {
    summary: '.figure',
    monthly: '.bar-set',
    categories: '.ring-section',
    plan: '.comparison summary',
    capital: '.trend',
    credit: '.credit-section',
    forecast: '.goal-field',
  };
  await expect(page.locator(markers[mode]).first()).toBeVisible();
}

async function openSettings(page) {
  await page.getByRole('button', { name: /— Настройки$/u }).click();
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  await expect(page.locator('.settings-shell')).toBeVisible();
}

async function openSettingsSection(page, name) {
  await openSettings(page);
  const back = page.getByRole('button', { name: 'К разделам', exact: true });
  if (await back.isVisible().catch(() => false)) await back.click();
  await page.locator('.settings-nav').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.settings-content').getByRole('heading', { name, exact: true }).first()).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('.settings-content')
        .evaluate((element) => element.querySelectorAll('button, input, select').length),
    )
    .toBeGreaterThan(0);
}

test.describe('UX matrix audit re-run', () => {
  test.use({ userPrefix: 'ux-matrix', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  test.skip(!ENABLED, 'Запускается только с MINTYFLOW_UX_MATRIX=1');

  test('workspace: overview, accounts, operations', async ({ page, user }) => {
    test.setTimeout(20 * 60 * 1000);
    await seedBaselineFixture(user);
    const open = {
      overview: async (p) => {
        await expect(p.locator('.tile-free')).toBeVisible();
        await expect(p.locator('.tile-free')).toContainText('₽');
      },
      accounts: async (p) => {
        await goAccounts(p);
        await expect(p.locator('.detail h1').filter({ hasText: 'Семья' })).toBeVisible();
      },
      operations: async (p) => {
        await goOperations(p);
        await expect(p.locator('.ledger-table')).toContainText('Зарплата');
      },
    };
    for (const screen of ['overview', 'accounts', 'operations']) {
      for (const point of pointsFor(screen)) await measurePoint(page, screen, point, open[screen]);
    }
  });

  test('analytics and archived portfolio', async ({ page, user }) => {
    test.setTimeout(20 * 60 * 1000);
    await seedBaselineFixture(user);
    const openers = {
      analytics: (p) => openAnalytics(p, 'summary'),
      'analytics-capital': (p) => openAnalytics(p, 'capital'),
      'analytics-categories': (p) => openAnalytics(p, 'categories'),
      'analytics-credit': (p) => openAnalytics(p, 'credit'),
      'analytics-plan': (p) => openAnalytics(p, 'plan'),
      'analytics-monthly': (p) => openAnalytics(p, 'monthly'),
      'analytics-forecast': (p) => openAnalytics(p, 'forecast'),
      'archived-portfolio': async (p) => {
        await p.locator('.workspace-sidebar .portfolio-panel .choices button[title="Дача 2025"]').click();
        await expect(p.getByRole('heading', { name: 'Дача 2025', exact: true })).toBeVisible();
        await expect(p.locator('.badge').filter({ hasText: 'В архиве' })).toBeVisible();
      },
    };
    const order = [
      ...pointsFor('analytics'),
      ...pointsFor('analytics-capital'),
      ...pointsFor('analytics-categories'),
      ...pointsFor('analytics-credit'),
      ...pointsFor('analytics-plan'),
      ...newPoints('analytics-monthly'),
      ...newPoints('analytics-forecast'),
      ...pointsFor('archived-portfolio'),
    ];
    for (const point of order) await measurePoint(page, point.screen, point, openers[point.screen]);
  });

  test('calendar states', async ({ page, user }) => {
    test.setTimeout(20 * 60 * 1000);
    await seedBaselineFixture(user);
    const openers = {
      calendar: (p) => openForecast(p),
      'calendar-day': async (p) => {
        await openForecast(p);
        await p.locator('.cal-cell[data-date="2026-12-15"] .cal-pick').click();
        await expect(p.locator('.cal-panel.expanded')).toBeVisible();
      },
      'calendar-gap': async (p) => {
        await openForecast(p);
        for (const first of ['2027-01-01', '2027-02-01', '2027-03-01']) {
          await button(p, 'Вперёд на период').click();
          await expect(p.locator('.cal-grid [data-date]').first()).toHaveAttribute('data-date', first);
        }
        await expect(p.locator('.cal-gaps summary')).toContainText('31');
      },
      'calendar-year': async (p) => {
        await openForecast(p);
        await p.getByLabel('Представление', { exact: true }).selectOption('year');
        await expect(p.locator('.cal-year')).toBeVisible();
      },
      'calendar-list': async (p) => {
        await openForecast(p);
        await p.getByLabel('Представление', { exact: true }).selectOption('list');
        await expect(p.locator('.spending')).toBeVisible();
      },
      'calendar-gap-open': async (p) => {
        await openForecast(p);
        for (const first of ['2027-01-01', '2027-02-01', '2027-03-01']) {
          await button(p, 'Вперёд на период').click();
          await expect(p.locator('.cal-grid [data-date]').first()).toHaveAttribute('data-date', first);
        }
        await p.locator('.cal-gaps > summary').click();
        await expect(p.locator('.cal-gaps')).toHaveAttribute('open', '');
        await expect(p.locator('.cal-gap-row')).toHaveCount(31);
      },
    };
    const order = [
      ...pointsFor('calendar'),
      ...pointsFor('calendar-day'),
      ...pointsFor('calendar-gap'),
      ...pointsFor('calendar-year'),
      ...newPoints('calendar-list'),
      ...newPoints('calendar-gap-open'),
    ];
    for (const point of order) await measurePoint(page, point.screen, point, openers[point.screen]);
  });

  test('overview and account dialogs', async ({ page, user }) => {
    test.setTimeout(20 * 60 * 1000);
    await seedBaselineFixture(user);
    const openers = {
      'choose-portfolios': async (p) => {
        await button(p, 'Выбрать портфели').click();
        await expect(p.locator('dialog[open]')).toContainText('Выбрать портфели');
      },
      'dashboard-settings': async (p) => {
        await button(p, 'Настроить главную').click();
        await expect(p.locator('dialog[open]')).toContainText('Настроить главную');
      },
      'date-picker': async (p) => {
        await goAccounts(p);
        await p.locator('.as-of .period-trigger').filter({ visible: true }).last().click();
        await expect(p.locator('.picker-popover .picker-days')).toBeVisible();
      },
      'operation-form': async (p) => {
        await goAccounts(p);
        await p.locator('.workspace-nav .add-op').click();
        if (p.viewportSize().width <= 720) await button(p, 'Запланировать').click();
        await expect(p.locator('dialog[open] .operation-form')).toBeVisible();
      },
      'operation-form-more': async (p) => {
        await goAccounts(p);
        await p.locator('.workspace-nav .add-op').click();
        if (p.viewportSize().width <= 720) await button(p, 'Запланировать').click();
        const form = p.locator('dialog[open] .operation-form');
        await expect(form).toBeVisible();
        await form.locator('summary').filter({ hasText: 'Дополнительные параметры' }).click();
        await expect(form.locator('details.form-section').first()).toHaveJSProperty('open', true);
      },
      'quick-add': async (p) => {
        await p.locator('.workspace-nav .add-op').click();
        await expect(p.locator('dialog[open]')).toContainText('Что добавить?');
      },
      'menu-all': async (p) => {
        const compact = p.viewportSize().width <= 720;
        await p
          .locator('.workspace-nav')
          .getByRole('button', { name: compact ? 'Ещё' : 'Все возможности', exact: true })
          .click();
        await expect(p.locator('dialog[open] .navigation-menu')).toBeVisible();
      },
    };
    const order = [
      ...pointsFor('choose-portfolios'),
      ...pointsFor('dashboard-settings'),
      ...pointsFor('date-picker'),
      ...pointsFor('operation-form'),
      ...pointsFor('operation-form-more'),
      ...pointsFor('quick-add'),
      ...pointsFor('menu-all'),
    ];
    for (const point of order) await measurePoint(page, point.screen, point, openers[point.screen]);
  });

  test('operations and forecast dialogs', async ({ page, user }) => {
    test.setTimeout(20 * 60 * 1000);
    await seedBaselineFixture(user);
    const openers = {
      exchange: async (p) => {
        await goOperations(p);
        await openJournalTools(p);
        await button(p, 'Импорт').click();
        await expect(p.locator('dialog[open] input[type=file]')).toBeVisible();
      },
      'exchange-export': async (p) => {
        await goOperations(p);
        await openJournalTools(p);
        await button(p, 'Экспорт').click();
        await expect(p.locator('dialog[open] .file-panel')).toBeVisible();
      },
      history: async (p) => {
        await goOperations(p);
        await openJournalTools(p);
        await button(p, 'История операций').click();
        await expect(p.locator('dialog[open] .op-history .history-item').first()).toBeVisible();
      },
      series: async (p) => {
        await goOperations(p);
        await openJournalTools(p);
        await button(p, 'Регулярные').click();
        const dialog = p.locator('dialog[open] .operation-form.series');
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText('Подписка');
      },
      snapshots: async (p) => {
        await openForecast(p);
        await button(p, 'Снимки плана').click();
        await expect(p.locator('dialog[open] .snapshots-list li')).toHaveCount(2);
      },
      scenarios: async (p) => {
        await openForecast(p);
        await button(p, 'Сценарии').click();
        await expect(p.locator('dialog[open] .scenarios-list li')).toHaveCount(1);
      },
      'month-close': async (p) => {
        await openForecast(p);
        await button(p, 'Закрыть месяц').click();
        await expect(p.locator('dialog[open]')).toContainText('Закрытие месяца');
        await expect(p.locator('dialog[open] .month-close-account').first()).toBeVisible();
      },
    };
    const order = [
      ...pointsFor('exchange'),
      ...newPoints('exchange-export'),
      ...pointsFor('history'),
      ...pointsFor('series'),
      ...pointsFor('snapshots'),
      ...pointsFor('scenarios'),
      ...pointsFor('month-close'),
    ];
    for (const point of order) await measurePoint(page, point.screen, point, openers[point.screen]);
  });

  test('settings screens', async ({ page, user }) => {
    test.setTimeout(20 * 60 * 1000);
    await seedBaselineFixture(user);
    const openers = {
      settings: async (p) => {
        await openSettings(p);
        await expect
          .poll(() =>
            p
              .locator('.settings-content')
              .evaluate((element) => element.querySelectorAll('button, input, select').length),
          )
          .toBeGreaterThan(0);
      },
      'settings-security': async (p) => {
        await openSettingsSection(p, 'Безопасность');
        await expect(p.getByRole('heading', { name: 'Ключи доступа', exact: true })).toBeVisible();
      },
      'settings-devices': async (p) => {
        await openSettingsSection(p, 'Устройства и действия');
        await expect(p.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
        await expect(p.locator('.settings-content .device').first()).toBeVisible();
        await expect(p.locator('.admin-journal .admin-pager')).toBeVisible();
      },
      'settings-telegram': async (p) => {
        await openSettingsSection(p, 'Telegram-уведомления');
        await expect(p.locator('.telegram-panel .tg-card').first()).toBeVisible();
      },
      'settings-app': async (p) => {
        await openSettingsSection(p, 'Приложение и состояние системы');
        await expect(p.locator('.app-overview')).toBeVisible();
        await expect(p.locator('.app-overview [role="status"]')).toHaveText('Все сервисы доступны');
        await expect(p.locator('.settings-content .services > button')).toBeEnabled();
        await expect(p.locator('.settings-content .services > button')).toHaveCSS('opacity', '1');
      },
      'settings-danger': async (p) => {
        await openSettingsSection(p, 'Опасная зона');
        await expect(p.locator('.danger-card .danger-button').first()).toBeEnabled();
        await expect(p.locator('.danger-card').first()).toBeVisible();
      },
    };
    const order = [
      ...pointsFor('settings'),
      ...pointsFor('settings-security'),
      ...pointsFor('settings-devices'),
      ...pointsFor('settings-telegram'),
      ...pointsFor('settings-app'),
      ...pointsFor('settings-danger'),
    ];
    for (const point of order) await measurePoint(page, point.screen, point, openers[point.screen]);
  });

  test('admin screens', async ({ browser, user }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext({
      storageState: ADMIN_STATE,
      locale: 'ru-RU',
      timezoneId: 'Europe/Moscow',
    });
    const page = await context.newPage();
    try {
      const openers = {
        'settings-admin': async (p) => {
          await p.getByRole('button', { name: 'Администратор', exact: true }).click();
          await expect(p.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
          await expect(p.locator('.admin-panel').first()).toBeVisible();
          await expect
            .poll(() =>
              p.locator('.admin-table tbody tr, .admin-cards .admin-user-card').filter({ visible: true }).count(),
            )
            .toBeGreaterThan(0);
          if (p.viewportSize().width > 859) {
            await expect(p.locator('.admin-table-wrap')).toBeVisible();
          } else {
            await expect(p.locator('.admin-cards')).toBeVisible();
          }
        },
        'admin-detail': async (p) => {
          await p.getByRole('button', { name: 'Администратор', exact: true }).click();
          await expect(p.getByRole('heading', { name: 'Администрирование', exact: true })).toBeVisible();
          await p.locator('input[name=query]').fill(user.email);
          await button(p, 'Найти').click();
          const card = p
            .locator('.admin-cards .admin-user-card, .admin-table tbody tr')
            .filter({ hasText: user.email })
            .filter({ visible: true })
            .first();
          await expect(card).toBeVisible();
          await card.getByRole('button', { name: 'Открыть', exact: true }).click();
          await expect(p.getByRole('heading', { name: user.email, exact: true })).toBeVisible();
          await expect(p.locator('.admin-journal .admin-pager')).toBeVisible();
        },
      };
      for (const point of [...pointsFor('settings-admin'), ...pointsFor('admin-detail')]) {
        await measurePoint(page, point.screen, point, openers[point.screen]);
      }
    } finally {
      await context.close();
    }
  });

  test('login screen', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext({ locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
    const page = await context.newPage();
    try {
      for (const point of pointsFor('login')) {
        await measurePoint(
          page,
          'login',
          point,
          async (p) => {
            await expect(p.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
            await expect(p.locator('form input[name=email]')).toBeVisible();
          },
          { hints: 'NA', waitWorkspace: false },
        );
      }
    } finally {
      await context.close();
    }
  });

  test('connection error state', async ({ page, user }) => {
    test.setTimeout(5 * 60 * 1000);
    void user;
    await page.route('**/api/auth/session', (route) => route.abort());
    for (const point of pointsFor('error-state')) {
      await measurePoint(
        page,
        'error-state',
        point,
        async (p) => {
          await expect(p.locator('.disconnected h1')).toBeVisible({ timeout: 15000 });
          await expect(p.locator('.disconnected h1')).toHaveText('Нет подключения к серверу');
          await expect(p.locator('.disconnected button')).toHaveText('Проверить ещё раз');
        },
        { hints: 'NA', waitWorkspace: false },
      );
    }
  });

  test('viewer read-only accounts', async ({ browser, user }) => {
    test.setTimeout(10 * 60 * 1000);
    const { family } = await seedBaselineFixture(user);
    const invitation = await apiPost(user.api, `/api/portfolios/${family}/invitations`, {
      role: 'VIEWER',
    });
    const viewerApi = await apiRequest.newContext({
      baseURL: BASE_URL,
      extraHTTPHeaders: { origin: BASE_URL },
    });
    const email = uniqueEmail('ux-matrix-viewer');
    const password = uniquePassword();
    let context;
    try {
      await apiPost(viewerApi, '/api/auth/register', { email, password, invite: invitation.token });
      await apiPost(viewerApi, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });
      const state = await viewerApi.storageState();
      context = await browser.newContext({ locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
      await context.addCookies(state.cookies);
      const page = await context.newPage();
      for (const point of pointsFor('viewer')) {
        await measurePoint(page, 'viewer', point, async (p) => {
          const card = p.getByRole('region', { name: 'Вас пригласили в портфель' });
          if (await card.isVisible().catch(() => false)) await button(card, 'Пропустить').click();
          await expect(card).toHaveCount(0);
          await goAccounts(p);
          await expect(p.getByRole('heading', { name: 'Семья', exact: true })).toBeVisible();
          await expect(p.locator('.account-row').filter({ hasText: 'Зарплатный' })).toBeVisible();
          await expect(p.getByRole('button', { name: 'Добавить счёт', exact: true })).toHaveCount(0);
          await expect(p.getByRole('group', { name: 'Действия портфеля' })).toHaveCount(0);
        });
      }
    } finally {
      await context?.close();
      await viewerApi.dispose();
    }
  });
});
