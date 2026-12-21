import { addOperation, expect, openSettingsSection, test } from './fixtures.mjs';

// Keep the visible part of the email stable while each registration stays unique.
test.use({ userPrefix: 'user-12345678' });

const viewports = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '390x844', width: 390, height: 844 },
];

const themes = ['light', 'dark'];

async function openJournal(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.route('**/api/audit?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const base = Date.parse('2026-12-12T12:00:00Z');
    if (Array.isArray(body.events)) {
      body.events = body.events.map((event, index) => ({
        ...event,
        createdAt: new Date(base - index * 60_000).toISOString(),
      }));
    }
    if (body.availableRange) body.availableRange = { from: '2026-12-12', to: '2026-12-12' };
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  const journal = page.locator('.admin-journal');
  await expect(journal).toBeVisible();
  await expect(journal.locator('table[data-testid="journal-table"]')).toBeVisible();
  await expect(journal.locator('[data-testid="journal-row"]').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({
    content:
      '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;}html{scrollbar-width:none!important;}html::-webkit-scrollbar{display:none!important;}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  return journal;
}

for (const viewport of viewports) {
  for (const theme of themes) {
    test(`journal visual ${viewport.name} ${theme}`, async ({ page, user, portfolio }) => {
      await addOperation(user.api, portfolio.id, {
        name: 'Операция для журнала',
        kind: 'EXPENSE',
        amount: '1000',
        date: '2026-12-12',
        done: false,
      });
      const journal = await openJournal(page, viewport, theme);
      await expect(journal).toHaveScreenshot(`journal-${viewport.name}-${theme}.png`, {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.002,
      });
    });
  }
}
