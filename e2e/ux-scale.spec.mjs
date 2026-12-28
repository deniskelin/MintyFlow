import { BASE_URL } from './config.mjs';
import {
  addAccount,
  addOperation,
  apiPost,
  button,
  expect,
  goToSection,
  openPortfolioAccounts,
  openSettingsSection,
  seedCalendarHistory,
  test,
} from './fixtures.mjs';
import { measure } from '../docs/ux-audit/measure.mjs';

// Профильная проверка масштаба F-16: ширины, темы, плотности, увеличение текста и переходы оболочки.
test.use({ userPrefix: 'ux-scale', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

const fixedNow = new Date('2026-12-12T12:00:00');

const viewports = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 719, height: 900 },
  { width: 720, height: 900 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1199, height: 900 },
  { width: 1200, height: 900 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

async function openOperationForm(page) {
  const mobile = page.viewportSize().width <= 720;
  if (mobile) await goToSection(page, 'Сводный обзор');
  await page.getByRole('button', { name: 'Операция', exact: true }).filter({ visible: true }).last().click();
  if (mobile) await button(page, 'Запланировать').click();
  await expect(page.locator('dialog[open] .operation-form')).toBeVisible();
}

const screens = [
  {
    name: 'home',
    open: async (page) => {
      await expect(page.locator('.tile-free')).toBeVisible();
    },
  },
  {
    name: 'operations',
    open: async (page) => {
      await goToSection(page, 'Операции');
      await expect(page.locator('.ledger-table')).toBeVisible();
    },
  },
  {
    name: 'accounts',
    open: async (page) => {
      await openPortfolioAccounts(page);
      await expect(page.locator('.detail .portfolio-heading h1')).toBeVisible();
    },
  },
  {
    name: 'forecast',
    open: async (page) => {
      await goToSection(page, 'Прогноз');
      await expect(page.locator('.cal-controls')).toBeVisible();
      await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
    },
  },
  {
    name: 'analytics',
    open: async (page) => {
      await goToSection(page, 'Аналитика');
      await expect(page.locator('.reports')).toBeVisible();
      await expect(page.locator('.figure').first()).toBeVisible();
    },
  },
  {
    name: 'settings',
    open: async (page) => {
      await openSettingsSection(page, 'Аккаунт');
      await expect(page.locator('.settings-content')).toBeVisible();
    },
  },
  {
    name: 'operation-form',
    open: openOperationForm,
  },
];

const mobilePrimaryActions = [
  'nav.workspace-nav > button',
  '.home-briefing-primary',
  '.home-figure',
  '.home-tools button',
  '.home-title .line button',
  '.summary .line button',
  '.workspace-sidebar > .portfolio-panel .choices button',
  '.workspace-sidebar > .portfolio-panel > .new-portfolio',
  '.journal-tools-toggle',
  '.ledger .line .add-op',
  '.ledger-filters .switcher button',
  '.mobile-select select',
  '.cal-control-actions > button',
  '.cal-period > button',
  '.cal-period .period-trigger',
  '.cal-controls select',
  '.calendar-notice button',
  '.portfolio-toc a',
  '.portfolio-section-toggle',
  '.portfolio-section-actions button',
  '.reports .report-controls select',
  '.reports .report-controls .analytics-period .period-trigger',
  '.reports .comparison > summary',
  '.reports .credit-row.plain',
  '.settings-root-link',
  '.settings-root-back',
  '.settings-content button',
  '.dialog[open] .dismiss',
  '.operation-form-actions button',
  '.operation-form .switcher button',
  'main:not(:has(.workspace)) form button',
];

const maxReportedOverflow = 8;

async function rootMetrics(page) {
  return page.evaluate((limit) => {
    const root = document.documentElement;
    const overflowing = [];
    if (root.scrollWidth > root.clientWidth) {
      const viewportWidth = root.clientWidth;
      const scrollX = globalThis.scrollX;
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest('script, style, noscript, template')) continue;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const left = rect.left + scrollX;
        const right = rect.right + scrollX;
        const excess = Math.max(right - viewportWidth, -left);
        if (excess <= 0.5) continue;
        const isField = el.matches('input, textarea, select, option');
        overflowing.push({
          tag: el.tagName.toLowerCase(),
          className: typeof el.className === 'string' ? el.className.trim().replace(/\s+/gu, ' ').slice(0, 60) : '',
          text: isField ? '' : (el.textContent || '').trim().replace(/\s+/gu, ' ').slice(0, 40),
          left: Math.round(left),
          right: Math.round(right),
          width: Math.round(rect.width),
          excess: Math.round(excess),
        });
      }
      overflowing.sort((a, b) => b.excess - a.excess);
      overflowing.length = Math.min(overflowing.length, limit);
    }
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      overflowX: Math.max(0, root.scrollWidth - root.clientWidth),
      overflowing,
    };
  }, maxReportedOverflow);
}

function overflowMessage(label, metrics, allowance = 0) {
  const condition = allowance ? `scrollWidth <= clientWidth + ${allowance}` : 'scrollWidth <= clientWidth';
  const details = metrics.overflowing.length
    ? metrics.overflowing
        .map((el) => {
          const className = el.className ? `.${el.className.split(' ').join('.')}` : '';
          const text = el.text ? ` «${el.text}»` : '';
          return `${el.tag}${className}${text} left=${el.left} right=${el.right} width=${el.width} превышение=${el.excess}px`;
        })
        .join('; ')
    : 'видимые переполняющие элементы не найдены';
  return `${label}: ${condition}, scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth}; ${details}`;
}

async function collectTargets(page) {
  return page.evaluate(
    ({ primarySelectors }) => {
      const visible = (el) => {
        if (el.closest('[hidden], [inert], [aria-hidden="true"], .visually-hidden')) return false;
        if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
          return false;
        if (getComputedStyle(el).visibility !== 'visible') return false;
        for (let node = el.parentElement; node; node = node.parentElement) {
          if (node.matches('details:not([open])') && !node.querySelector(':scope > summary')?.contains(el))
            return false;
        }
        return [...el.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
      };
      const modals = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].filter(visible);
      const scope = modals.findLast((el) => el.contains(document.activeElement)) ?? modals.at(-1) ?? document;
      const selector = 'button,a[href],input,textarea,select,summary,[role="button"],[tabindex="0"]';
      return [...scope.querySelectorAll(selector)]
        .filter((el) => !el.matches(':disabled,[disabled]') && !el.closest('[aria-disabled="true"]') && visible(el))
        .map((el) => {
          const rects = [...el.getClientRects()];
          const effective =
            getComputedStyle(el).pointerEvents === 'none'
              ? []
              : el.matches('input[type="checkbox"],input[type="radio"]')
                ? [...rects, ...[...el.labels].flatMap((label) => [...label.getClientRects()])]
                : [...rects];
          const width = Math.max(0, ...rects.map((rect) => rect.width));
          const height = Math.max(0, ...rects.map((rect) => rect.height));
          const effectiveWidth = Math.max(0, ...effective.map((rect) => rect.width));
          const effectiveHeight = Math.max(0, ...effective.map((rect) => rect.height));
          return {
            tag: el.tagName.toLowerCase(),
            className: typeof el.className === 'string' ? el.className.slice(0, 100) : '',
            text: (el.textContent || '').trim().replace(/\s+/gu, ' ').slice(0, 60),
            primary: primarySelectors.some((item) => el.matches(item)),
            width,
            height,
            effectiveWidth,
            effectiveHeight,
          };
        });
    },
    { primarySelectors: mobilePrimaryActions },
  );
}

async function layoutProblems(page, rootSelector = 'body') {
  return page.evaluate((selector) => {
    const root = selector === 'body' ? document.body : document.querySelector(selector);
    if (!root) return { missing: rootSelector, outside: [], clipped: [], overlaps: [] };
    const visible = (el) => {
      if (el.closest('[hidden], [inert], [aria-hidden="true"], .visually-hidden')) return false;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      for (let node = el.parentElement; node; node = node.parentElement) {
        if (node.matches('details:not([open])') && !node.querySelector(':scope > summary')?.contains(el))
          return false;
      }
      return [...el.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
    };
    const outside = [];
    const clipped = [];
    const check = (el, kind) => {
      if (!visible(el)) return;
      const rect = el.getBoundingClientRect();
      if (rect.left < -1 || rect.right > globalThis.innerWidth + 1) {
        outside.push({
          kind,
          tag: el.tagName.toLowerCase(),
          className: typeof el.className === 'string' ? el.className.slice(0, 80) : '',
          text: (el.textContent || '').trim().replace(/\s+/gu, ' ').slice(0, 40),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        });
      }
      if (el.closest('.profile, .screen-path-brand')) return;
      if (kind === 'heading' || el.matches('button, a[href], summary, label')) {
        const ownText = [...el.childNodes]
          .filter((node) => node.nodeType === globalThis.Node.TEXT_NODE)
          .map((node) => node.textContent.trim())
          .join(' ');
        const text = ownText || (el.textContent || '').trim().replace(/\s+/gu, ' ');
        if (!text || text.length > 40) return;
        const style = getComputedStyle(el);
        const horizontal = ['hidden', 'clip'].includes(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
        const vertical = ['hidden', 'clip'].includes(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
        if (horizontal || vertical) {
          clipped.push({
            kind,
            tag: el.tagName.toLowerCase(),
            className: typeof el.className === 'string' ? el.className.slice(0, 80) : '',
            text,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
          });
        }
      }
    };
    for (const el of root.querySelectorAll('h1, h2, h3')) check(el, 'heading');
    for (const el of root.querySelectorAll('button, a[href], summary, label, input, select')) check(el, 'action');
    for (const el of root.querySelectorAll('h1 *, h2 *, h3 *, button *, a[href] *, summary *')) check(el, 'child');

    const overlaps = [];
    const groups = [
      'nav.workspace-nav > button',
      '.home-briefing-primary',
      '.cal-control-actions > button',
      '.cal-period > button',
      '.screen-path-actions button, .screen-path-actions .sync-indicator',
      '.portfolio-panel .choices button',
      '.settings-root-link, .settings-root-back, .settings-content button',
      '.operation-form-actions button',
    ];
    for (const group of groups) {
      const items = [...document.querySelectorAll(group)].filter(visible);
      for (let index = 0; index < items.length; index += 1) {
        for (let other = index + 1; other < items.length; other += 1) {
          const a = items[index].getBoundingClientRect();
          const b = items[other].getBoundingClientRect();
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > 1 && overlapY > 1) {
            overlaps.push({
              group,
              first: (items[index].textContent || '').trim().slice(0, 30),
              second: (items[other].textContent || '').trim().slice(0, 30),
            });
          }
        }
      }
    }
    return { missing: false, outside, clipped, overlaps };
  }, rootSelector);
}

async function waitForLayout(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
    );
  });
}

async function expectLayout(page, label) {
  // Даём браузеру применить медиазапросы и пересчитать сетку после навигации.
  await waitForLayout(page);
  const metrics = await rootMetrics(page);
  expect(metrics.scrollWidth, overflowMessage(label, metrics)).toBeLessThanOrEqual(metrics.clientWidth);
  const geometry = await page.evaluate(measure);
  expect(geometry.small24, `${label}: small24`).toBe(0);
  expect(geometry.tightGaps, `${label}: слипшиеся по вертикали блоки`).toEqual([]);
  expect(geometry.effectiveSmall24, `${label}: effectiveSmall24`).toBe(0);
  expect(geometry.spacingException.conflict, `${label}: конфликты расстояний`).toBe(0);
  expect(geometry.spacingException.review, `${label}: неоднозначные расстояния`).toBe(0);
  const targets = await collectTargets(page);
  expect(targets.length, `${label}: есть интерактивные цели`).toBeGreaterThan(0);
  const tooSmall = targets.filter((target) => target.effectiveWidth < 32 || target.effectiveHeight < 32);
  expect(tooSmall, `${label}: компактные цели меньше 32 px`).toEqual([]);
  const mobile = page.viewportSize().width <= 720;
  if (mobile) {
    const smallPrimary = targets.filter(
      (target) => target.primary && (target.effectiveWidth < 44 || target.effectiveHeight < 44),
    );
    expect(smallPrimary, `${label}: основные мобильные действия меньше 44 px`).toEqual([]);
  } else {
    const nonStandard = targets.filter(
      (target) => target.effectiveHeight > 32.5 && target.effectiveHeight < 39.5 && target.effectiveWidth > 32.5,
    );
    expect(nonStandard, `${label}: настольные контролы между 32 и 40 px`).toEqual([]);
  }
  const problems = await layoutProblems(page);
  expect(problems.missing, `${label}: корень макета`).toBe(false);
  expect(problems.outside, `${label}: обрезка по краям`).toEqual([]);
  expect(problems.clipped, `${label}: обрезанные короткие подписи`).toEqual([]);
  expect(problems.overlaps, `${label}: наложения действий`).toEqual([]);
}

async function setDensity(page, density) {
  await page.evaluate((next) => {
    document.documentElement.dataset.density = next;
  }, density);
  await expect(page.locator('html')).toHaveAttribute('data-density', density);
}

async function scaleText(page, selector, factor) {
  await page.evaluate(
    ({ rootSelector, scale }) => {
      const root = document.querySelector(rootSelector);
      if (!root) return;
      const items = [root, ...root.querySelectorAll('*')].map((el) => ({
        el,
        size: parseFloat(getComputedStyle(el).fontSize),
      }));
      for (const { el, size } of items) {
        if (Number.isFinite(size) && size > 0) el.style.setProperty('font-size', `${size * scale}px`, 'important');
      }
    },
    { rootSelector: selector, scale: factor },
  );
}

async function expectNoBoxOverflow(locator, label) {
  const offenders = await locator.evaluateAll((elements) =>
    elements
      .filter((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          style.overflowX !== 'auto' &&
          style.overflowX !== 'scroll' &&
          element.scrollWidth - element.clientWidth > 1
        );
      })
      .map((element) => ({
        className: String(element.className).slice(0, 80),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      })),
  );
  expect(offenders, label).toEqual([]);
}

async function seedScaleFixture(user, portfolio) {
  await apiPost(user.api, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });
  await seedCalendarHistory(user.api, portfolio);
  const savings = await addAccount(user.api, portfolio.id, {
    name: 'Накопительный',
    base: 'SAVINGS',
    balance: '150000',
    savings: true,
  });
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/goals`, {
    name: 'Отпуск',
    targetAmount: '20000000',
    targetDate: '2027-06-01',
    accountIds: [savings.id],
    contributions: [{ amount: '1000000', date: '2027-01-10', recurring: true }],
  });
}

async function prepareLogin(page) {
  await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

for (const theme of ['light', 'dark']) {
  test(`ключевые экраны на всех ширинах без переполнения и обрезки: ${theme}`, async ({
    page,
    browser,
    user,
    portfolio,
  }) => {
    test.setTimeout(540000);
    expect(portfolio.account('Зарплатный')).toBeTruthy();
    await seedScaleFixture(user, portfolio);
    await page.clock.setFixedTime(fixedNow);
    const guest = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ru-RU',
      timezoneId: 'Europe/Moscow',
    });
    const guestPage = await guest.newPage();
    await guestPage.clock.setFixedTime(fixedNow);
    try {
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        for (const screen of screens) {
          const label = `${viewport.width}x${viewport.height} ${theme} ${screen.name}`;
          // Обычные разделы открываем через навигацию. После настроек нужен чистый экран.
          if (screen.name === 'home' || screen.name === 'operation-form') {
            await page.goto('/');
            await expect(page.locator('.workspace')).toBeVisible();
          }
          await screen.open(page);
          await expectLayout(page, label);
        }

        await guestPage.setViewportSize(viewport);
        await guestPage.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await guestPage.goto('/');
        await prepareLogin(guestPage);
        await waitForLayout(guestPage);
        const label = `${viewport.width}x${viewport.height} ${theme} login`;
        const metrics = await rootMetrics(guestPage);
        expect(metrics.scrollWidth, overflowMessage(label, metrics)).toBeLessThanOrEqual(metrics.clientWidth);
        const geometry = await guestPage.evaluate(measure);
        expect(geometry.small24, `${label}: small24`).toBe(0);
        expect(geometry.effectiveSmall24, `${label}: effectiveSmall24`).toBe(0);
        expect(geometry.spacingException.conflict, `${label}: конфликты расстояний`).toBe(0);
        const problems = await layoutProblems(guestPage);
        expect(problems.outside, `${label}: обрезка по краям`).toEqual([]);
        expect(problems.clipped, `${label}: обрезанные подписи`).toEqual([]);
      }
    } finally {
      await guest.close();
    }
  });
}

test('оболочка переключает нижнее меню и сайдбар на границах 719/720 и 1199/1200', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const width of [719, 720, 721, 1199, 1200]) {
      const label = `${width} ${theme}`;
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(page.locator('.tile-free')).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        globalThis.scrollTo(0, 0);
      });
      await waitForLayout(page);
      const state = await page.evaluate(() => {
        const nav = document.querySelector('nav.workspace-nav');
        const sidebar = document.querySelector('.workspace-sidebar');
        const topbar = document.querySelector('.workspace > .screen-path');
        const main = document.querySelector('.workspace-main');
        const workspace = document.querySelector('.workspace');
        const sideRect = sidebar.getBoundingClientRect();
        const navRect = nav.getBoundingClientRect();
        const mainRect = main.getBoundingClientRect();
        const topbarRect = topbar.getBoundingClientRect();
        const workspaceRect = workspace.getBoundingClientRect();
        const sidebarToggle = document.querySelector('.workspace-sidebar .sidebar-toggle');
        return {
          navPosition: getComputedStyle(nav).position,
          sidebarPosition: getComputedStyle(sidebar).position,
          navRect: { x: navRect.x, y: navRect.y, width: navRect.width, height: navRect.height },
          sideWidth: sideRect.width,
          sideRect: { x: sideRect.x, y: sideRect.y, width: sideRect.width, height: sideRect.height },
          topbarHeight: topbarRect.height,
          mainX: mainRect.x,
          mainWidth: mainRect.width,
          workspaceX: workspaceRect.x,
          workspaceWidth: workspaceRect.width,
          sidebarToggleVisible: !!sidebarToggle && sidebarToggle.getClientRects().length > 0,
          viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight },
          scrollX: globalThis.scrollX,
          scrollY: globalThis.scrollY,
        };
      });
      expect(state.scrollX, `${label}: горизонтальный скролл сброшен`).toBe(0);
      if (width <= 720) {
        expect(state.navPosition, `${label}: нижнее меню`).toBe('fixed');
        expect(state.navRect.width, `${label}: меню во всю ширину`).toBeCloseTo(width, 0);
        expect(state.navRect.y + state.navRect.height, `${label}: меню у нижнего края`).toBeCloseTo(900, 0);
        expect(state.topbarHeight, `${label}: заголовок телефона`).toBeCloseTo(56, 0);
        expect(state.sideWidth, `${label}: сайдбар не занимает колонку`).toBe(0);
        expect(state.mainX, `${label}: контент от левого края`).toBeCloseTo(state.workspaceX, 0);
        expect(state.mainWidth, `${label}: контент во всю ширину`).toBeCloseTo(state.workspaceWidth, 0);
      } else {
        const expectedSidebar = width >= 1200 ? 240 : 72;
        expect(['fixed', 'sticky'], `${label}: сайдбар закреплён`).toContain(state.sidebarPosition);
        expect(state.sideRect.x, `${label}: панель у левого края`).toBeCloseTo(0, 0);
        expect(state.sideRect.y, `${label}: панель от верхнего края`).toBeCloseTo(0, 0);
        expect(state.sideWidth, `${label}: ширина панели`).toBeCloseTo(expectedSidebar, 0);
        expect(state.sideRect.height, `${label}: высота панели`).toBeCloseTo(900, 0);
        expect(state.topbarHeight, `${label}: заголовок компьютера`).toBeCloseTo(64, 0);
        expect(state.mainX, `${label}: контент после панели`).toBeCloseTo(expectedSidebar, 0);
        expect(state.mainWidth, `${label}: колонка без панели`).toBeCloseTo(
          state.workspaceWidth - expectedSidebar,
          0,
        );
        expect(state.sidebarToggleVisible, `${label}: сворачивание только от 1200`).toBe(width >= 1200);
      }
      const problems = await layoutProblems(page);
      expect(problems.outside, `${label}: нет обрезки`).toEqual([]);
      expect(problems.overlaps, `${label}: нет наложений`).toEqual([]);
    }
  }
});

test('плотности normal/compact/roomy не ломают Главную и Прогноз на 390 и 1440', async ({
  page,
  user,
  portfolio,
}) => {
  test.setTimeout(240000);
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await apiPost(user.api, '/api/portfolios/intro', { action: 'hint', hint: 'disabled' });
  await seedCalendarHistory(user.api, portfolio);
  await addOperation(user.api, portfolio.id, {
    name: 'Длинная операция для проверки плотности карточек и календаря',
    kind: 'EXPENSE',
    amount: '12345678.90',
    date: '2026-12-15',
    accountId: portfolio.account('Зарплатный').id,
  });
  await page.clock.setFixedTime(fixedNow);
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      for (const density of ['normal', 'compact', 'roomy']) {
        for (const screen of ['home', 'forecast']) {
          const label = `${viewport.width} ${theme} ${density} ${screen}`;
          await page.goto('/');
          await expect(page.locator('.workspace')).toBeVisible();
          if (screen === 'forecast') {
            await goToSection(page, 'Прогноз');
            await expect(page.locator('.cal-controls')).toBeVisible();
            await expect(page.locator('.cal-grid [data-date]').first()).toBeVisible();
            if (viewport.width <= 720) {
              await page.locator('.cal-cell[data-date="2026-12-12"] .cal-pick').click();
              await expect(page.locator('.cal-panel')).toBeVisible();
            }
          } else {
            await expect(page.locator('.tile-free')).toBeVisible();
          }
          await setDensity(page, density);
          await waitForLayout(page);
          const metrics = await rootMetrics(page);
          expect(metrics.scrollWidth, overflowMessage(label, metrics)).toBeLessThanOrEqual(metrics.clientWidth);
          if (screen === 'home') {
            await expectNoBoxOverflow(
              page.locator(
                '.home-briefing, .home-figure, .home-attention, .home-flow, .tile-next, .home-accounts, .home-more, .cal-box',
              ),
              label,
            );
          } else {
            await expectNoBoxOverflow(page.locator('.cal-box, .cal-panel, .cal-grid'), label);
            const gaps = page.locator('.cal-gaps');
            expect(await gaps.count(), `${label}: список разрывов есть`).toBe(1);
            const gapsPadding = await gaps.evaluate((element) => getComputedStyle(element).padding);
            expect(gapsPadding, `${label}: у списка разрывов нет двойного отступа`).toBe('0px');
          }
          const box = page.locator(screen === 'home' ? '.home-flow' : '.cal-box:not(.cal-gaps)').first();
          const padding = await box.evaluate((element) => getComputedStyle(element).padding);
          if (density === 'compact') expect(padding, label).toBe('9px');
          if (density === 'roomy') expect(padding, label).toBe('21px');
          const problems = await layoutProblems(page, '.workspace-main');
          expect(problems.outside, `${label}: нет обрезки`).toEqual([]);
          expect(problems.clipped, `${label}: нет обрезанных подписей`).toEqual([]);
          expect(problems.overlaps, `${label}: нет наложений`).toEqual([]);
        }
      }
    }
  }
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  for (const theme of ['light', 'dark']) {
    test(`увеличение текста 150% и 200% без переполнения: ${viewport.width} ${theme}`, async ({
      page,
      browser,
      user,
      portfolio,
    }) => {
      test.setTimeout(300000);
      expect(portfolio.account('Зарплатный')).toBeTruthy();
      await seedScaleFixture(user, portfolio);
      await page.clock.setFixedTime(fixedNow);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const guest = await browser.newContext({
        baseURL: BASE_URL,
        locale: 'ru-RU',
        timezoneId: 'Europe/Moscow',
      });
      const guestPage = await guest.newPage();
      await guestPage.clock.setFixedTime(fixedNow);
      await guestPage.setViewportSize(viewport);
      await guestPage.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      try {
        for (const scale of [1.5, 2]) {
          for (const screen of screens) {
            const label = `${viewport.width} ${theme} scale ${scale} ${screen.name}`;
            await page.goto('/');
            await expect(page.locator('.workspace')).toBeVisible();
            await screen.open(page);
            await page.evaluate(() => document.fonts.ready);
            const rootSelector =
              screen.name === 'operation-form' ? 'dialog[open] .operation-form' : '.workspace-main';
            await scaleText(page, rootSelector, scale);
            await waitForLayout(page);
            const metrics = await rootMetrics(page);
            expect(metrics.scrollWidth, overflowMessage(label, metrics, 1)).toBeLessThanOrEqual(
              metrics.clientWidth + 1,
            );
            const problems = await layoutProblems(page, rootSelector);
            expect(problems.outside, `${label}: нет обрезки`).toEqual([]);
            expect(problems.clipped, `${label}: нет обрезанных коротких подписей`).toEqual([]);
          }
          const label = `${viewport.width} ${theme} scale ${scale} login`;
          await guestPage.goto('/');
          await prepareLogin(guestPage);
          await scaleText(guestPage, 'main:not(:has(.workspace)) .panel', scale);
          await waitForLayout(guestPage);
          const metrics = await rootMetrics(guestPage);
          expect(metrics.scrollWidth, overflowMessage(label, metrics, 1)).toBeLessThanOrEqual(
            metrics.clientWidth + 1,
          );
          const problems = await layoutProblems(guestPage, 'main:not(:has(.workspace)) .panel');
          expect(problems.outside, `${label}: нет обрезки`).toEqual([]);
          expect(problems.clipped, `${label}: нет обрезанных коротких подписей`).toEqual([]);
        }
      } finally {
        await guest.close();
      }
    });
  }
}
