import { BASE_URL } from './config.mjs';
import { apiGet, apiPost, button, expect, test } from './fixtures.mjs';

test('anonymous demo cabinet starts with one button, persists edits and isolates visitors', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    extraHTTPHeaders: { origin: BASE_URL },
  });
  const page = await context.newPage();
  try {
    await page.goto('/');
    await button(page, 'Открыть демо').click();
    await expect(page.locator('.demo-banner')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
    const before = await apiGet(page.request, '/api/portfolios');
    expect(before.portfolios.length).toBeGreaterThanOrEqual(2);
    const portfolio = before.portfolios.find((item) => !item.archived && item.role === 'OWNER');
    expect(portfolio).toBeTruthy();
    await apiPost(page.request, `/api/portfolios/${portfolio.id}/operations`, {
      name: 'Демо покупка',
      kind: 'EXPENSE',
      amount: '1000',
      date: '2026-12-12',
    });
    const after = await apiGet(page.request, '/api/portfolios');
    expect(after.rows.some((row) => row.name === 'Демо покупка')).toBe(true);

    const otherContext = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ru-RU',
      timezoneId: 'Europe/Moscow',
      extraHTTPHeaders: { origin: BASE_URL },
    });
    const other = await otherContext.newPage();
    try {
      await other.goto('/');
      await button(other, 'Открыть демо').click();
      await expect(other.locator('.demo-banner')).toBeVisible();
      await expect(other.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
      const otherData = await apiGet(other.request, '/api/portfolios');
      expect(otherData.portfolios.some((item) => item.id === portfolio.id)).toBe(false);
      expect(otherData.rows.some((row) => row.name === 'Демо покупка')).toBe(false);
    } finally {
      await otherContext.close();
    }

    await page.reload();
    await expect(page.locator('.demo-banner')).toBeVisible();
    const reloaded = await apiGet(page.request, '/api/portfolios');
    expect(reloaded.rows.some((row) => row.name === 'Демо покупка')).toBe(true);

    await button(page, 'Сбросить демо').click();
    await expect
      .poll(async () => {
        const reset = await apiGet(page.request, '/api/portfolios');
        return reset.rows.some((row) => row.name === 'Демо покупка');
      })
      .toBe(false);
    await expect(page.locator('.demo-banner')).toBeVisible();

    await button(page, 'Выйти из демо').click();
    await expect(button(page, 'Открыть демо')).toBeVisible();
  } finally {
    await context.close();
  }
});
