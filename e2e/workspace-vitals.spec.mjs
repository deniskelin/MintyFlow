import { test, expect, standardPortfolio } from './fixtures.mjs';

test.skip(process.env.MEASURE_WORKSPACE !== '1', 'Ручной замер');

test('mobile workspace vitals', async ({ browser, user, monitorCsp, baseURL }) => {
  test.setTimeout(240000);
  await standardPortfolio(user.api);
  const results = { cold: [], warm: [] };
  console.log(browser.version());
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext({
      baseURL,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      viewport: { width: 390, height: 844 },
    });
    try {
      await monitorCsp(context);
      await context.addCookies(user.cookies);
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: 200000,
        uploadThroughput: 93750,
      });
      for (const mode of ['cold', 'warm']) {
        await page.goto('/');
        const menu = page.locator('nav.workspace-nav').getByRole('link', { name: 'Ещё', exact: true });
        await expect(menu).toBeVisible({ timeout: 30000 });
        const ready = await page.evaluate(() => globalThis.performance.now());
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready;
        });
        await menu.tap();
        await expect(page.locator('.navigation-menu')).toBeVisible();
        await page.waitForFunction(() => globalThis.performance.getEntriesByName('INP').length > 0);
        const values = await page.evaluate(() =>
          ['LCP', 'INP'].map((key) =>
            Math.round(globalThis.performance.getEntriesByName(key, 'mark').at(-1).detail),
          ),
        );
        values.push(Math.round(ready));
        results[mode].push(values);
        console.log(mode, values);
      }
    } finally {
      await context.close();
    }
  }
  for (const [mode, rows] of Object.entries(results))
    console.log(
      mode,
      'median LCP INP ready',
      rows[0].map((_, i) => rows.map((row) => row[i]).sort((a, b) => a - b)[2]),
    );
});
