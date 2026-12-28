import { expect } from '@playwright/test';

export const SCREEN_PATH_NAV = 'Путь экрана';
export const SCREEN_PATH_BRAND = 'MintyFlow — на главную';

export const pathNav = (page) => page.getByRole('navigation', { name: SCREEN_PATH_NAV });
export const brandLink = (page) => page.getByRole('link', { name: SCREEN_PATH_BRAND, exact: true });

export function normalizeText(value) {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export async function readPathLabels(page) {
  const brand = brandLink(page);
  const nav = pathNav(page);
  if (await brand.count()) {
    const brandText = normalizeText(await brand.innerText());
    if (await nav.isVisible().catch(() => false)) {
      const navTexts = await nav
        .getByRole('listitem')
        .evaluateAll((items) => items.map((item) => (item.innerText || '').replace(/\s+/g, ' ').trim()));
      const brandInNav = (await nav.getByRole('link', { name: SCREEN_PATH_BRAND, exact: true }).count()) > 0;
      return brandInNav ? navTexts : [brandText, ...navTexts];
    }
    return [brandText];
  }
  if (await nav.isVisible().catch(() => false)) {
    return nav
      .getByRole('listitem')
      .evaluateAll((items) => items.map((item) => (item.innerText || '').replace(/\s+/g, ' ').trim()));
  }
  return [];
}

export async function expectPath(page, expected) {
  await expect
    .poll(async () => JSON.stringify(await readPathLabels(page)), {
      message: `Путь экрана: ${expected.join(' › ')}`,
    })
    .toBe(JSON.stringify(expected));
}

export async function expectCurrentPath(page, label) {
  const brand = brandLink(page);
  if ((await brand.getAttribute('aria-current')) === 'page') {
    expect(normalizeText(await brand.innerText())).toBe(label);
    return;
  }
  const current = pathNav(page).locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveText(label);
  expect(await current.evaluate((element) => element.tagName)).not.toBe('A');
}

export async function expectPathLink(page, label, href) {
  if (label === 'MintyFlow') {
    const brand = brandLink(page);
    await expect(brand).toBeVisible();
    await expect(brand).toHaveAttribute('href', href);
    return;
  }
  const link = pathNav(page).getByRole('link', { name: label, exact: true }).first();
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', href);
}

export async function activeElementInfo(page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof globalThis.HTMLElement)) return null;
    return {
      tag: element.tagName,
      href: element.getAttribute('href'),
      label: (element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g, ' ').trim(),
      inPath: Boolean(element.closest('nav[aria-label="Путь экрана"]')),
      current: element.getAttribute('aria-current'),
    };
  });
}

export async function expectMessage(page, text) {
  const matcher =
    text instanceof RegExp
      ? page.getByText(text).filter({ visible: true }).first()
      : page.getByText(text, { exact: true }).filter({ visible: true }).first();
  await expect(matcher).toBeVisible();
}

export async function navigationHistory(page) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Page.enable');
    return await session.send('Page.getNavigationHistory');
  } finally {
    await session.detach().catch(() => undefined);
  }
}

export async function expectNoHorizontalOverflow(page, label = '') {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    label ? `${label}: горизонтальная прокрутка` : 'горизонтальная прокрутка',
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
}
