import { goToSection, openPortfolioAccounts } from './fixtures.mjs';
import { expect } from '@playwright/test';

export async function seedDecember(page) {
  const origin = new URL(page.url()).origin;
  const api = async (path = '', data) => {
    const response = await page.request.fetch('/api/portfolios' + path, {
      headers: { origin },
      method: data ? 'POST' : 'GET',
      data,
    });
    if (!response.ok()) throw Error(path + ' ' + response.status());
    return response.status() !== 204 && response.json();
  };
  const p = await api('', { name: 'Декабрь' });
  await api('/selection', { ids: [p.id] });
  const route = '/' + p.id;
  for (const [name, balance] of [
    ['Зарплатный', '30000000'],
    ['Кредитка 1', '-26000000'],
    ['Кредитка 2', '-20000000'],
  ]) {
    const typeId = p.types.find((t) => t.base === (balance.startsWith('-') ? 'CREDIT' : 'DEBIT')).id;
    await api(route + '/accounts', {
      name,
      typeId,
      balance,
      opening: '2026-12-01',
      limit: balance.startsWith('-') ? '30000000' : '0',
    });
  }
  const { accounts } = (await api()).portfolios.find((item) => item.id === p.id);
  const [cash, one, two] = ['Зарплатный', 'Кредитка 1', 'Кредитка 2'].map(
    (name) => accounts.find((a) => a.name === name).id,
  );
  for (const [name, kind, amount] of [
    ['Зарплата', 'INCOME', '16000000'],
    ['Еда на декабрь', 'EXPENSE', '5000000'],
  ])
    await api(route + '/operations', { name, kind, amount, date: '2026-12-10', accountId: cash, done: true });
  for (const [card, amount, due, value, offset] of [
    [one, '26000000', '2026-12-11', '20000000', 7],
    [two, '20000000', '2026-12-13', '10000000', 0],
  ]) {
    const policy = { source: cash, manual: [{ due, amount }], start: '2026-12-01', cap: '30000000', revision: 0 };
    const path = route + '/credit/' + card;
    const { links } = await api(path, policy);
    await api(path, {
      ...policy,
      revision: 1,
      draws: [{ group: links[0].group, destination: cash, offset, value, kind: 'FIXED' }],
    });
    if (card === one) await api('/transfers/' + links[0].group + '/confirm', { date: due, amount });
  }
  const result = await api('/forecast?portfolio=' + p.id + '&start=2026-12-01&today=2026-12-12&months=1');
  expect(result[12]).toMatchObject({ low: '-5000000', close: '5000000' });
  expect(result[17].close).toBe('25000000');
  return p.id;
}

export async function december(page) {
  const viewport = page.viewportSize();
  const pageErrors = [];
  const onPageError = (error) => pageErrors.push(String(error));
  page.on('pageerror', onPageError);
  const scope = await seedDecember(page);
  for (const [width, height] of [
    [1440, 940],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/?scope=' + scope);
    for (const [selector, value] of [
      ['.tile-free strong', '150 000 ₽'],
      ['.tile-room strong', '0 ₽'],
      ['.home-briefing-number', '50 000 ₽'],
      ['.tile-net strong', '−50 000 ₽'],
      ['.tile-end strong', '250 000 ₽'],
    ])
      await expect(page.locator(selector).first()).toHaveText(value);

    const warning = page.locator('.home-briefing');
    await expect(warning).toContainText('13 декабря');
    await expect(warning).toContainText('Минимум −50 000 ₽');
    await expect(warning).toContainText('К вечеру 50 000 ₽');
    await expect(page.locator('.home-title')).toContainText('Декабрь');
    const openGap = warning.locator('.home-briefing-primary');
    await expect(openGap).toContainText('Разобрать 13 декабря');
    const chart = page.locator('.tile-chart');
    await expect(chart).toContainText('Минимум −50 000 ₽');
    await expect(chart).toContainText('К вечеру 50 000 ₽');
    const dates = chart.locator('.closing-dates small');
    await expect(dates).toHaveText(['1 дек.', '16 дек.', '31 дек.']);
    const plot = await chart.locator('.closing-plot').boundingBox();
    const firstDate = await dates.first().boundingBox();
    const lastDate = await dates.last().boundingBox();
    expect(firstDate.x).toBeLessThan(plot.x + 8);
    expect(lastDate.x + lastDate.width).toBeGreaterThan(plot.x + plot.width - 8);
    const slider = chart.getByRole('slider');
    await slider.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', /14 дек/);
    await slider.press('ArrowLeft');
    await expect(slider).toHaveAttribute('aria-valuetext', /13 дек/);
    await page.mouse.move(0, 0);
    await page.locator('html').evaluate((node) => node.scrollTo(0, 0));
    if (process.env.MINTYFLOW_PREVIEW)
      await page.screenshot({ path: 'test-results/home-' + width + '.png', fullPage: true });
    await openGap.click();
    if (width > 1150) await expect(page.locator('.scope-label')).toContainText('Декабрь');
    else
      await expect(
        page.getByRole('combobox', { name: 'Портфель', exact: true }).locator('option:checked'),
      ).toContainText('Декабрь');
    await expect(page.locator('.cal-panel')).toContainText('13 декабря');
    await page.getByLabel('Представление', { exact: true }).selectOption('month');
    const risk = page.locator('.cal-grid [data-date="2026-12-13"]');
    await expect(risk).toContainText('−50к');
    await expect(page.locator('.cal-body .gap-highlight')).toContainText('К вечеру 50 000 ₽');
    if (process.env.MINTYFLOW_PREVIEW) await page.screenshot({ path: 'test-results/month-' + width + '.png' });
    await page.locator('.cal-body .gap-highlight').click();
    await expect(page.locator('.cal-panel')).toContainText('−50 000 ₽');
    const repair = page.locator('.cal-panel .gap-repair-open');
    await expect(repair).toBeVisible();
    await repair.click();
    const repairDialog = page.locator('dialog.gap-repair-dialog');
    await expect(repairDialog).toBeVisible();
    await expect(repairDialog).toContainText('Кассовый разрыв всего портфеля');
    await expect(repairDialog).toContainText('50 000 ₽');
    await expect(repairDialog).toContainText('Дефицит сохраняется');
    await expect(repairDialog.locator('.gap-repair-option')).toContainText('Не устраняет проблему');
    await expect(repairDialog.locator('.gap-repair-actions .secondary')).toBeDisabled();
    expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
    await repairDialog.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(repairDialog).toHaveCount(0);
    await expect(page.locator('.cal-grid [data-date="2026-12-13"]')).toContainText('−50к');
    if (width === 390) await page.keyboard.press('Escape');
    await goToSection(page, 'Сводный обзор');
    await goToSection(page, 'Аналитика');
    await expect(page.locator('.figure').first()).toContainText('160 000 ₽');
    await expect(page.locator('.figure').nth(1)).toContainText('50 000 ₽');
    const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
    for (const key of ['categories', 'plan', 'capital', 'credit', 'monthly', 'forecast']) {
      await mode.selectOption(key);
      if (key === 'credit') await expect(page.locator('progress')).toHaveCount(2);
      if (key === 'categories') await expect(page.locator('.ring')).toHaveCount(1);
      expect(await page.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await goToSection(page, 'Сводный обзор');
    await expect(page.locator('.tile-free')).toBeVisible();
  }
  const shell = () =>
    page.evaluate(() => {
      const rect = (selector) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error('Не найден элемент ' + selector);
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.x),
          y: Math.round(r.y),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      };
      const nav = document.querySelector('nav.workspace-nav');
      const panel = innerWidth > 720 ? document.querySelector('.workspace-sidebar') : nav;
      const nr = panel.getBoundingClientRect();
      const ns = getComputedStyle(panel);
      const main = document.querySelector('.workspace-main');
      const mr = main.getBoundingClientRect();
      const desktop = innerWidth > 1150;
      const buttons = desktop
        ? [...nav.querySelectorAll('button')].map((b) => {
            const r = b.getBoundingClientRect();
            return {
              label: (b.getAttribute('aria-label') || b.textContent || '').trim(),
              x: Math.round(r.x),
              y: Math.round(r.y),
              width: Math.round(r.width),
              height: Math.round(r.height),
            };
          })
        : null;
      const aside = desktop ? document.querySelector('.workspace-sidebar .portfolio-panel') : null;
      const ar = aside?.getBoundingClientRect();
      const topbar = rect('.screen-path');
      return {
        // Высота пути на телефоне зависит от числа предков, поэтому сверяем положение и ширину шапки.
        topbar: { x: topbar.x, y: topbar.y, width: topbar.width },
        logo: rect('.screen-path-brand'),
        nav: {
          x: Math.round(nr.x),
          y: Math.round(nr.y),
          width: Math.round(nr.width),
          height: Math.round(nr.height),
          radius: ns.borderRadius,
          background: ns.backgroundColor,
        },
        buttons,
        aside: ar
          ? {
              x: Math.round(ar.x),
              y: Math.round(ar.y),
              width: Math.round(ar.width),
              height: Math.round(ar.height),
              choices: [...aside.querySelectorAll('.choices button')].map((b) =>
                b.textContent.replace(/\s+/g, ' ').trim(),
              ),
            }
          : null,
        main: { x: Math.round(mr.x), width: Math.round(mr.width) },
        overflow: document.documentElement.scrollWidth <= innerWidth,
      };
    });
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('.tile-free')).toBeVisible();
    const home = await shell();
    expect(home.overflow).toBe(true);
    if (width > 720) {
      expect(home.nav.width).toBe(width > 1199 ? 240 : 72);
      expect(home.main.x).toBe(home.nav.x + home.nav.width);
    }
    await goToSection(page, 'Операции');
    await expect(page.locator('.ledger-row').first()).toBeVisible();
    expect(await shell()).toEqual(home);
    await goToSection(page, 'Прогноз');
    await expect(page.getByRole('combobox', { name: 'Представление', exact: true })).toBeVisible();
    expect(await shell()).toEqual(home);
    await openPortfolioAccounts(page, 'Декабрь');
    await expect(page.locator('.summary')).toBeVisible();
    expect(await shell()).toEqual(home);
    await goToSection(page, 'Сводный обзор');
    await expect(page.locator('.tile-free')).toBeVisible();
    if (width > 720) await goToSection(page, 'Аналитика');
    else await page.locator('.home-title .mobile-analytics').click();
    await expect(page.locator('.figure').first()).toBeVisible();
    expect(await shell()).toEqual(home);
    await goToSection(page, 'Сводный обзор');
    await expect(page.locator('.tile-free')).toBeVisible();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  const expanded = await shell();
  await expect(page.getByRole('button', { name: 'Свернуть меню', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Свернуть меню', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Развернуть меню', exact: true })).toBeVisible();
  const collapsed = await shell();
  expect(collapsed.overflow).toBe(true);
  expect(collapsed.nav.width).toBe(72);
  expect(collapsed.aside.width).toBeLessThan(72);
  await goToSection(page, 'Операции');
  await expect(page.locator('.ledger-row').first()).toBeVisible();
  expect(await shell()).toEqual(collapsed);
  await goToSection(page, 'Прогноз');
  await expect(page.getByRole('combobox', { name: 'Представление', exact: true })).toBeVisible();
  expect(await shell()).toEqual(collapsed);
  await goToSection(page, 'Сводный обзор');
  await expect(page.locator('.tile-free')).toBeVisible();
  await page.getByRole('button', { name: 'Развернуть меню', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Свернуть меню', exact: true })).toBeVisible();
  expect(await shell()).toEqual(expanded);
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/');
  await expect(page.locator('.tile-free')).toBeVisible();
  await goToSection(page, 'Прогноз');
  const view = page.getByRole('combobox', { name: 'Представление', exact: true });
  await view.selectOption('month');
  const risk = page.locator('.cal-grid [data-date="2026-12-13"]');
  await expect(risk).toContainText('−50к');
  await expect(risk).not.toContainText('Погашение');
  await expect(page.locator('.cal-changes')).toHaveCount(0);
  const detail = page.getByRole('combobox', { name: 'Детализация', exact: true });
  await expect(detail).toHaveCount(0);
  await risk.locator('.cal-pick').click();
  await view.selectOption('week');
  await expect(page.locator('.cal-grid [data-date]')).toHaveCount(7);
  await expect(page.locator('.cal-changes')).toHaveCount(0);
  await expect(detail).toHaveCount(0);
  await view.selectOption('day');
  await expect(page.locator('.cal-grid [data-date]')).toHaveCount(1);
  await expect(page.locator('.cal-changes')).toHaveCount(1);
  await expect(page.locator('.cal-changes')).toContainText('Погашение');
  await expect(detail).toBeVisible();
  await detail.selectOption('compact');
  await expect(page.locator('.cal-changes')).not.toContainText('Погашение');
  await expect(page.locator('.cal-changes')).toContainText('+100 000 ₽');
  await detail.selectOption('full');
  await expect(page.locator('.cal-changes')).toContainText('Кредитка');
  await detail.selectOption('normal');
  await view.selectOption('month');
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('.tile-free')).toBeVisible();
    await goToSection(page, 'Прогноз');
    await page.getByRole('combobox', { name: 'Представление', exact: true }).selectOption('month');
    await page.locator('.cal-grid [data-date]').first().waitFor();
    await page.locator('.cal-grid [data-date="2026-12-13"] .cal-pick').click();
    const scrim = page.locator('.cal-scrim');
    await expect(scrim).toBeVisible();
    await page.mouse.move(10, 10);
    await expect(scrim).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.333)');
    await page.mouse.click(10, 10);
    await expect(scrim).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/');
  await goToSection(page, 'Сводный обзор');
  await expect(page.locator('.tile-free')).toBeVisible();
  page.off('pageerror', onPageError);
  expect(pageErrors).toEqual([]);
  await page.setViewportSize(viewport);
}
