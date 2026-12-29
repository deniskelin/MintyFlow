import { addAccount, apiPost, expect, test } from './fixtures.mjs';
import {
  activeElementInfo,
  brandLink,
  expectCurrentPath,
  expectNoHorizontalOverflow,
  expectPath,
  expectPathLink,
  normalizeText,
  pathNav,
} from './screen-path-helpers.mjs';

test.use({ locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

async function openSixLevelPath(page, portfolio) {
  const account = portfolio.account('Зарплатный');
  await page.goto(`/accounts/${portfolio.id}/${account.id}/settings/rules`);
  await expect(page.getByRole('heading', { level: 1, name: account.name, exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели', 'Семья', account.name, 'Настройки', 'Правила учёта']);
  return account;
}

test('screen path exposes a labelled navigation, ordered list and hidden non-focusable arrows', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = await openSixLevelPath(page, portfolio);
  const nav = pathNav(page);
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('list')).toBeVisible();
  await expectPathLink(page, 'MintyFlow', '/');
  await expectPathLink(page, 'Портфели', '/accounts');
  await expectPathLink(page, 'Семья', `/accounts/${portfolio.id}`);
  await expectPathLink(page, account.name, `/accounts/${portfolio.id}/${account.id}`);
  await expectPathLink(page, 'Настройки', `/accounts/${portfolio.id}/${account.id}/settings`);
  await expectCurrentPath(page, 'Правила учёта');

  const arrows = nav.locator('svg');
  await expect(arrows.first()).toBeVisible();
  const arrowInfo = await arrows.evaluateAll((nodes) =>
    nodes.map((node) => ({
      ariaHidden: node.getAttribute('aria-hidden'),
      focusable: node.getAttribute('focusable'),
      tabIndex: node.getAttribute('tabindex'),
    })),
  );
  expect(arrowInfo.length).toBeGreaterThan(0);
  for (const info of arrowInfo) {
    expect(info.ariaHidden).toBe('true');
    expect(info.focusable).not.toBe('true');
    expect(info.tabIndex === null || info.tabIndex === '-1').toBe(true);
  }
  const navText = normalizeText(await nav.innerText());
  expect(navText).not.toMatch(/[›>]/);
  const current = nav.locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveText('Правила учёта');
  expect(await current.evaluate((element) => element.tagName)).not.toBe('A');
});

test('wide keyboard order runs from brand through path links to header actions', async ({ page, portfolio }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSixLevelPath(page, portfolio);
  const account = portfolio.account('Зарплатный');
  const brand = brandLink(page);
  await brand.focus();
  await expect(brand).toBeFocused();

  const pathHrefs = [];
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Tab');
    const focused = await activeElementInfo(page);
    expect(focused?.inPath, `Tab ${index + 1}: элемент пути`).toBe(true);
    pathHrefs.push(focused?.href);
  }
  expect(pathHrefs).toEqual([
    '/accounts',
    `/accounts/${portfolio.id}`,
    `/accounts/${portfolio.id}/${account.id}`,
    `/accounts/${portfolio.id}/${account.id}/settings`,
  ]);

  await page.keyboard.press('Tab');
  const firstAction = await activeElementInfo(page);
  expect(firstAction, 'действие шапки после пути').not.toBeNull();
  expect(firstAction.inPath).toBe(false);
  expect(['BUTTON', 'A']).toContain(firstAction.tag);
  expect(firstAction.label).not.toBe('Правила учёта');
  expect(firstAction.current).not.toBe('page');
});

test('phone keyboard order runs from brand through actions to path and brand stays visible at 320', async ({
  page,
  portfolio,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const account = await openSixLevelPath(page, portfolio);
  const brand = brandLink(page);
  await expect(brand).toBeVisible();
  await expect(brand).toContainText('MintyFlow');
  const nav = pathNav(page);
  await expect(nav).toBeVisible();
  const brandBox = await brand.boundingBox();
  const navBox = await nav.boundingBox();
  expect(brandBox).not.toBeNull();
  expect(navBox).not.toBeNull();
  expect(navBox.y).toBeGreaterThan(brandBox.y + brandBox.height - 2);

  await brand.focus();
  await expect(brand).toBeFocused();
  let sawActionBeforePath = false;
  let firstPathIndex = -1;
  const pathHrefs = [];
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press('Tab');
    const focused = await activeElementInfo(page);
    expect(focused, `Tab ${index + 1}`).not.toBeNull();
    if (!focused.inPath) {
      if (firstPathIndex < 0) sawActionBeforePath = true;
      continue;
    }
    firstPathIndex = firstPathIndex < 0 ? index : firstPathIndex;
    pathHrefs.push(focused.href);
    const next = [];
    for (let inner = 0; inner < 6; inner += 1) {
      await page.keyboard.press('Tab');
      const nextFocused = await activeElementInfo(page);
      if (!nextFocused?.inPath) break;
      next.push(nextFocused.href);
    }
    pathHrefs.push(...next);
    break;
  }
  expect(sawActionBeforePath, 'действия идут до пути на телефоне').toBe(true);
  expect(firstPathIndex, 'путь достигнут после действий').toBeGreaterThan(0);
  expect(pathHrefs).toEqual([
    '/accounts',
    `/accounts/${portfolio.id}`,
    `/accounts/${portfolio.id}/${account.id}`,
    `/accounts/${portfolio.id}/${account.id}/settings`,
  ]);

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(brand).toBeVisible();
  await expect(brand.getByText('MintyFlow', { exact: true })).toBeVisible();
  const brandBoxSmall = await brand.boundingBox();
  expect(brandBoxSmall?.width).toBeGreaterThan(60);
  await expectNoHorizontalOverflow(page, '320');
  for (const label of ['Портфели', 'Семья', account.name, 'Настройки', 'Правила учёта']) {
    const item = pathNav(page).getByText(label, { exact: true }).first();
    await expect(item, `320: ${label}`).toBeVisible();
    const box = await item.boundingBox();
    expect(box, `320: ${label}`).not.toBeNull();
    expect(box.x, `320: ${label}`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `320: ${label}`).toBeLessThanOrEqual(321);
  }
});

test('screen path fits key widths without horizontal clipping or hidden ancestors', async ({
  page,
  user,
  portfolio,
}) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const account = await openSixLevelPath(page, portfolio);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 361, 390, 720, 721, 768, 859, 860, 1024, 1199, 1200, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(() => resolve(undefined))));
    await expectNoHorizontalOverflow(page, `${width}`);
    await expect(brandLink(page), `${width}: бренд`).toBeVisible();
    await expect(
      page.getByRole('button', { name: new RegExp(user.email) }).first(),
      `${width}: профиль`,
    ).toBeVisible();
    const nav = pathNav(page);
    await expect(nav, `${width}: путь`).toBeVisible();
    for (const label of ['Портфели', 'Семья', account.name, 'Настройки', 'Правила учёта']) {
      const item = nav.getByText(label, { exact: true }).first();
      await expect(item, `${width}: ${label}`).toBeVisible();
      const box = await item.boundingBox();
      expect(box, `${width}: ${label}`).not.toBeNull();
      expect(box.x, `${width}: ${label} слева`).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width, `${width}: ${label} справа`).toBeLessThanOrEqual(width + 1);
    }
  }
});

test('long unbroken portfolio and account names wrap inside the path at 320 without page overflow', async ({
  page,
  user,
  portfolio,
}) => {
  const longPortfolio = 'ОченьДлинноеНазваниеПортфеляБезПробеловДляПроверкиПереноса';
  const longAccount = 'ОченьДлинноеНазваниеСчётаБезПробеловДляПроверкиПереноса';
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/settings`, { name: longPortfolio });
  const account = await addAccount(user.api, portfolio.id, {
    name: longAccount,
    base: 'DEBIT',
    balance: '1000',
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`/accounts/${portfolio.id}/${account.id}/settings/rules`);
  await expect(page.getByRole('heading', { level: 1, name: longAccount, exact: true })).toBeVisible();
  await expectPath(page, ['MintyFlow', 'Портфели', longPortfolio, longAccount, 'Настройки', 'Правила учёта']);
  await expectNoHorizontalOverflow(page, '320 long names');
  const nav = pathNav(page);
  for (const label of ['Портфели', longPortfolio, longAccount, 'Настройки', 'Правила учёта']) {
    const item = nav.getByText(label, { exact: true }).first();
    await expect(item, label).toBeVisible();
    const box = await item.boundingBox();
    expect(box, label).not.toBeNull();
    expect(box.x, `${label} слева`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `${label} справа`).toBeLessThanOrEqual(321);
  }
  await expect(brandLink(page).getByText('MintyFlow', { exact: true })).toBeVisible();
});
