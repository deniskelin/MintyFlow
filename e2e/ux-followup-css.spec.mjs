import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { request } from '@playwright/test';
import { BASE_URL, uniqueEmail, uniquePassword } from './config.mjs';
import {
  addAccount,
  addCategory,
  addOperation,
  apiPost,
  button,
  expect,
  goToSection,
  openJournalTools,
  openPortfolioAccounts,
  seedCalendarHistory,
  test,
} from './fixtures.mjs';
import { measure } from '../docs/ux-audit/measure.mjs';

test.use({ userPrefix: 'ux-followup-css', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

const fixedNow = new Date('2026-12-12T12:00:00');
const longUuid = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const longAccountName = 'Очень длинное название накопительного счёта для семейных целей и резерва';
const longCategoryName = 'Очень длинное название категории расходов для проверки переноса';
const longOperationName = 'Очень длинное название операции для проверки переноса ' + longUuid;

function cssFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? cssFiles(path) : entry.name.endsWith('.css') ? [path] : [];
  });
}

async function rootOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function expectNoAggressiveWrap(page, selectors, label) {
  const offenders = await page.evaluate((list) => {
    const found = [];
    for (const selector of list) {
      for (const element of document.querySelectorAll(selector)) {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        if (!rect.width || !rect.height || style.visibility === 'hidden' || style.display === 'none') continue;
        if (style.overflowWrap === 'anywhere') {
          found.push({
            selector,
            text: (element.textContent || '').trim().replace(/\s+/gu, ' ').slice(0, 60),
          });
        }
      }
    }
    return found;
  }, selectors);
  expect(offenders, label).toEqual([]);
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

async function brokenWords(locator) {
  return locator.evaluate((root) => {
    const broken = [];
    const walker = document.createTreeWalker(root, globalThis.NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent?.trim()) continue;
      const parent = node.parentElement;
      if (parent?.closest('small, .visually-hidden')) continue;
      const pattern = /\S+/gu;
      let match;
      while ((match = pattern.exec(node.textContent))) {
        if (match[0].length < 2) continue;
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const tops = new Set(
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0 && rect.height > 0)
            .map((rect) => Math.round(rect.top)),
        );
        if (tops.size > 1) broken.push(match[0]);
      }
    }
    return broken;
  });
}

async function setDensity(page, density) {
  await page.evaluate((next) => {
    document.documentElement.dataset.density = next;
  }, density);
  await expect(page.locator('html')).toHaveAttribute('data-density', density);
}

test('overflow-wrap anywhere остаётся только у технических значений', () => {
  const allowed = new Set([
    '.email',
    '.key',
    '.secret',
    '.codes',
    '.admin-copy code',
    '.admin-tg-cell > span',
    '.journal-details-code',
    '.journal-details-useragent',
    '.journal-details-raw',
    // В новых экранах и пути допустимы длинные названия портфелей и счетов без пробелов.
    '.screen-path-brand-label',
    '.screen-path-label',
    '.accounts-root-row-name',
    '.settings-root-link span',
    '.account-page .portfolio-heading h1',
    '.account-page .account-sum',
    '.route-messages p',
    // Технические значения архива и диагностики: UUID, версии и идентификаторы сборки.
    '.data-archive-collisions ul',
    '.data-archive-collisions code',
    '.data-archive-selected',
    '.data-archive-meta dd',
    '.app-rows dd',
    // Название устройства и технические значения карточки (IP, браузер, сроки).
    '.device-head strong',
    '.device-meta dd',
  ]);
  const found = new Set();
  for (const file of cssFiles('apps/web/src')) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      if (!/overflow-wrap:\s*anywhere\b/u.test(match[2])) continue;
      for (const selector of match[1].split(',')) {
        found.add(selector.trim().replace(/\s+/gu, ' '));
      }
    }
  }
  expect([...found].filter((selector) => !allowed.has(selector))).toEqual([]);
  expect([...found].length).toBeGreaterThan(0);
  expect(found.has('.email')).toBe(true);
  expect(found.has('.journal-details-raw')).toBe(true);
});

test('плотности compact и roomy не ломают Главную и Прогноз', async ({ page, user, portfolio }) => {
  test.setTimeout(180000);
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await seedCalendarHistory(user.api, portfolio);
  await addOperation(user.api, portfolio.id, {
    name: 'Длинная операция для проверки плотности карточек и календаря',
    kind: 'EXPENSE',
    amount: '12345678.90',
    date: '2026-12-15',
    accountId: portfolio.account('Зарплатный').id,
  });
  await page.clock.setFixedTime(fixedNow);

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    for (const density of ['normal', 'compact', 'roomy']) {
      for (const screen of ['home', 'calendar']) {
        const label = `${viewport.width} ${density} ${screen}`;
        await page.goto('/');
        await expect(page.locator('.workspace')).toBeVisible();
        if (screen === 'calendar') {
          await goToSection(page, 'Прогноз');
          await expect(page.locator('.cal-controls')).toBeVisible();
        }
        await setDensity(page, density);
        await page.waitForTimeout(50);
        expect(await rootOverflow(page), label).toBeLessThanOrEqual(1);
        if (screen === 'home') {
          await expect(page.locator('.tile-free')).toBeVisible();
          await expect(page.locator('.tile-next')).toBeVisible();
          await expect(page.locator('.tile-attention')).toBeVisible();
          await expectNoBoxOverflow(
            page.locator(
              '.home-briefing, .home-figure, .tile button.stat, .tile-next, .home-attention, .home-accounts, .home-more',
            ),
            label,
          );
          const padding = await page
            .locator('.home-flow')
            .first()
            .evaluate((element) => getComputedStyle(element).padding);
          if (density === 'compact') expect(padding, label).toBe('9px');
          if (density === 'roomy') expect(padding, label).toBe('21px');
        } else {
          await expect(page.locator('.cal-chart')).toBeVisible();
          if (viewport.width <= 720) {
            await page.locator('.cal-cell[data-date="2026-12-12"] .cal-pick').click();
          }
          await expect(page.locator('.cal-panel')).toBeVisible();
          await expectNoBoxOverflow(page.locator('.cal-box, .cal-panel, .cal-grid'), label);
          const boxPadding = await page
            .locator('.cal-box:not(.cal-gaps)')
            .first()
            .evaluate((element) => getComputedStyle(element).padding);
          if (density === 'compact') expect(boxPadding, label).toBe('9px');
          if (density === 'roomy') expect(boxPadding, label).toBe('21px');
          const panelPadding = await page
            .locator('.cal-panel')
            .evaluate((element) => getComputedStyle(element).paddingTop);
          if (density === 'compact') expect(panelPadding, label).toBe('9px');
          if (density === 'roomy') expect(panelPadding, label).toBe('21px');
          const gapsPadding = await page
            .locator('.cal-gaps')
            .evaluate((element) => getComputedStyle(element).padding);
          expect(gapsPadding, `${label}: у списка разрывов нет двойного отступа`).toBe('0px');
          const gapsBox = await page.locator('.cal-gaps').evaluate((element) => {
            const summary = element.querySelector(':scope > summary');
            return {
              box: element.getBoundingClientRect().height,
              summary: summary ? summary.getBoundingClientRect().height : 0,
            };
          });
          expect(
            gapsBox.box - gapsBox.summary,
            `${label}: компактный список разрывов не получает внешний отступ`,
          ).toBeLessThanOrEqual(3);
        }
      }
    }
  }
});

async function contrastOnCell(locator) {
  return locator.evaluate((element) => {
    const parse = (value) => {
      let match = value.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
      if (match) {
        return {
          r: Number(match[1]),
          g: Number(match[2]),
          b: Number(match[3]),
          a: match[4] === undefined ? 1 : Number(match[4]),
        };
      }
      match = value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
      if (match) {
        return {
          r: Number(match[1]) * 255,
          g: Number(match[2]) * 255,
          b: Number(match[3]) * 255,
          a: match[4] === undefined ? 1 : Number(match[4]),
        };
      }
      return null;
    };
    const blend = (foreground, background) => ({
      r: foreground.r * foreground.a + background.r * (1 - foreground.a),
      g: foreground.g * foreground.a + background.g * (1 - foreground.a),
      b: foreground.b * foreground.a + background.b * (1 - foreground.a),
      a: 1,
    });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const normalized = value / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const style = getComputedStyle(element);
    const foreground = parse(style.color);
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const background = parse(getComputedStyle(node).backgroundColor);
      if (background && background.a > 0) {
        layers.push(background);
        if (background.a === 1) break;
      }
    }
    let background = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) background = blend(layer, background);
    const finalForeground = blend(foreground, background);
    const left = luminance(finalForeground);
    const right = luminance(background);
    return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
  });
}

test('календарь марта 2027: стрелки движения вниз контрастны в светлой теме', async ({ page, user, portfolio }) => {
  test.setTimeout(120000);
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  const account = portfolio.account('Зарплатный');
  for (let day = 1; day <= 31; day += 1) {
    await addOperation(user.api, portfolio.id, {
      name: 'Плановый расход ' + day,
      kind: 'EXPENSE',
      amount: '500000',
      date: '2027-03-' + String(day).padStart(2, '0'),
      accountId: account.id,
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await goToSection(page, 'Прогноз');
  await expect(page.locator('.cal-controls')).toBeVisible();
  for (const first of ['2027-01-01', '2027-02-01', '2027-03-01']) {
    await button(page, 'Вперёд на период').click();
    await expect(page.locator('.cal-grid [data-date]').first()).toHaveAttribute('data-date', first);
  }
  const moves = page.locator('.cal-cell[data-risk="gap"] .cal-move[data-direction="down"] > span');
  await expect(moves.first()).toBeVisible();
  expect(await moves.count()).toBeGreaterThan(0);
  for (const move of await moves.all()) {
    expect(await contrastOnCell(move), 'контраст подписи движения вниз в ячейке разрыва').toBeGreaterThanOrEqual(
      4.5,
    );
  }
});

test('раскрытые параметры операции и фильтры экспорта не дают small24', async ({ page, portfolio }) => {
  test.setTimeout(120000);
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.clock.setFixedTime(fixedNow);
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const label = viewport.width + 'px';
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.tile-free')).toBeVisible();
    await page.getByRole('button', { name: 'Операция', exact: true }).filter({ visible: true }).last().click();
    if (viewport.width <= 720) await button(page, 'Запланировать').click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.locator('.operation-form')).toBeVisible();
    await dialog.locator('summary').filter({ hasText: 'Дополнительные параметры' }).click();
    await expect(dialog.locator('input[name=tags]')).toBeVisible();
    const toggles = await dialog
      .locator('label.toggle')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    expect(toggles.length, `${label}: переключатели операции`).toBeGreaterThanOrEqual(2);
    for (const height of toggles) {
      expect(height, `${label}: высота подписи переключателя операции`).toBeGreaterThanOrEqual(
        viewport.width <= 720 ? 44 : 40,
      );
    }
    const operationGeometry = await page.evaluate(measure);
    expect(operationGeometry.small24, `${label}: operation-form-more small24`).toBe(0);
    expect(operationGeometry.effectiveSmall24, `${label}: operation-form-more effectiveSmall24`).toBe(0);
    expect(operationGeometry.spacingException, `${label}: operation-form-more spacing`).toEqual({
      clear: 0,
      conflict: 0,
      review: 0,
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await page.goto('/');
    await expect(page.locator('.workspace')).toBeVisible();
    await goToSection(page, 'Операции');
    await expect(page.getByRole('heading', { name: 'Операции', exact: true })).toBeVisible();
    await openJournalTools(page);
    await button(page, 'Экспорт').click();
    const exportDialog = page.locator('dialog[open] .file-panel');
    await expect(exportDialog).toBeVisible();
    const checks = exportDialog.locator('details.file-check');
    await expect(checks).toHaveCount(3);
    const summaryHeights = await checks
      .locator('summary')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    for (const height of summaryHeights) {
      expect(height, `${label}: цель summary фильтра экспорта`).toBeGreaterThanOrEqual(24);
    }
    const exportGeometry = await page.evaluate(measure);
    expect(exportGeometry.small24, `${label}: exchange-export small24`).toBe(0);
    expect(exportGeometry.effectiveSmall24, `${label}: exchange-export effectiveSmall24`).toBe(0);
    expect(exportGeometry.spacingException, `${label}: exchange-export spacing`).toEqual({
      clear: 0,
      conflict: 0,
      review: 0,
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  }
});

test('длинные UUID, email и названия не переполняют экраны 320 и 1440 в обеих темах', async ({
  page,
  user,
  portfolio,
}) => {
  test.setTimeout(240000);
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const longEmail = uniqueEmail('very.long.family.portfolio.member.address.for.overflow');
  await addCategory(user.api, portfolio.id, longCategoryName);
  await addAccount(user.api, portfolio.id, {
    name: longAccountName,
    base: 'DEBIT',
    balance: '0',
  });
  const uuidAccount = await addAccount(user.api, portfolio.id, {
    name: longUuid,
    base: 'SAVINGS',
    balance: '999999999999.99',
    savings: true,
  });
  await addOperation(user.api, portfolio.id, {
    name: longOperationName,
    kind: 'EXPENSE',
    amount: '12345678.90',
    date: '2026-12-15',
    accountId: uuidAccount.id,
  });
  const invitation = await apiPost(user.api, `/api/portfolios/${portfolio.id}/invitations`, { role: 'VIEWER' });
  const member = await request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { origin: BASE_URL },
  });
  try {
    await apiPost(member, '/api/auth/register', {
      email: longEmail,
      password: uniquePassword(),
      invite: invitation.token,
    });
  } finally {
    await member.dispose();
  }
  await page.clock.setFixedTime(fixedNow);

  const userSelectors = [
    '.workspace-nav > button',
    '.home-title .line button',
    '.home-briefing-primary',
    '.home-figure',
    '.home-figure strong',
    '.tile button.stat',
    '.tile button.stat strong',
    '.tile-next .account-row',
    '.tile-attention .notice-text',
    '.home-links button',
    '.portfolio-toc a',
    '.portfolio-section-toggle',
    '.account-row',
    '.category-list button',
    '.goals button',
    '.envelopes button',
    '.cal-controls button',
    '.cal-controls select',
    '.cal-period button',
    '.cal-grid .cal-pick',
    '.cal-event-main',
    '.cal-event',
    '.cal-line',
    '.cal-gaps > summary',
    '.gap-highlight',
    '.gap-highlight strong',
    '.gap-balances span',
    '.cal-panel h2',
    '.journal-tools button',
    '.journal-tools select',
    '.ledger-open',
    '.ledger-operation',
    '.ledger-row',
    '.member',
    '.member strong',
  ];

  for (const theme of ['light', 'dark']) {
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 1440, height: 900 },
    ]) {
      const label = `${viewport.width} ${theme}`;
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });

      // Главная: длинные названия и сумма на карточке показателя.
      await page.goto('/');
      await expect(page.locator('.workspace')).toBeVisible();
      await expect(page.locator('.tile-free')).toBeVisible();
      expect(await rootOverflow(page), `${label}: Главная`).toBeLessThanOrEqual(1);
      await expectNoAggressiveWrap(page, userSelectors, `${label}: Главная`);
      await expectNoBoxOverflow(
        page.locator(
          '.home-briefing, .home-figure, .home-more-grid .tile, .tile button.stat, .tile-next, .home-account-row',
        ),
        `${label}: Главная`,
      );
      expect(await brokenWords(page.locator('.workspace-nav')), `${label}: меню`).toEqual([]);
      expect(await brokenWords(page.locator('.home-briefing')), `${label}: вывод`).toEqual([]);
      expect(await brokenWords(page.locator('.home-title')), `${label}: заголовок`).toEqual([]);

      // Счета: длинные счета, категории и email участника в диалоге.
      await openPortfolioAccounts(page);
      await expect(page.locator('#portfolio-accounts')).toBeVisible();
      expect(await rootOverflow(page), `${label}: Счета`).toBeLessThanOrEqual(1);
      await expectNoAggressiveWrap(page, userSelectors, `${label}: Счета`);
      await expect(page.locator('.account-row').filter({ hasText: longUuid })).toBeVisible();
      await page.locator('#tab-budget').click();
      await expect(page.locator('.category-list')).toContainText(longCategoryName);
      await expectNoBoxOverflow(
        page.locator('.account-row, .category-list button, .portfolio-toc'),
        `${label}: Счета`,
      );
      expect(await brokenWords(page.locator('.portfolio-toc')), `${label}: оглавление`).toEqual([]);
      await page.getByRole('button', { name: 'Участники', exact: true }).click();
      const dialog = page.locator('dialog[open]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.member')).toContainText(longEmail);
      await expectNoAggressiveWrap(page, ['.member', '.member strong'], `${label}: участники`);
      expect(
        await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
        `${label}: участники`,
      ).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // Прогноз: длинное событие, разрыв и панель дня.
      await goToSection(page, 'Прогноз');
      await expect(page.locator('.cal-controls')).toBeVisible();
      expect(await rootOverflow(page), `${label}: Прогноз`).toBeLessThanOrEqual(1);
      await expectNoAggressiveWrap(page, userSelectors, `${label}: Прогноз`);
      await expectNoBoxOverflow(page.locator('.cal-box, .cal-panel, .cal-grid'), `${label}: Прогноз`);
      const day = page.locator('.cal-cell[data-date="2026-12-15"] .cal-pick');
      await day.click();
      await expect(page.locator('.cal-panel')).toBeVisible();
      await expect(page.locator('.cal-panel .cal-event')).toHaveCount(1);
      await expect(page.locator('.cal-panel .cal-event')).toContainText(longOperationName);
      await expectNoAggressiveWrap(page, userSelectors, `${label}: панель дня`);
      expect(
        await page.locator('.cal-panel').evaluate((element) => element.scrollWidth - element.clientWidth),
        `${label}: панель дня`,
      ).toBeLessThanOrEqual(1);
      if (viewport.width <= 720) await page.keyboard.press('Escape');

      // Операции: длинное название в таблице или мобильных карточках.
      await goToSection(page, 'Операции');
      await expect(page.locator('.ledger-table')).toBeVisible();
      expect(await rootOverflow(page), `${label}: Операции`).toBeLessThanOrEqual(1);
      await expectNoAggressiveWrap(page, userSelectors, `${label}: Операции`);
      await expect(page.locator('.ledger-table')).toContainText(longUuid);
      await expectNoBoxOverflow(page.locator('.ledger-sheet, .ledger-table'), `${label}: Операции`);
    }
  }
});
