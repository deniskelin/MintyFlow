import { addOperation, expect, openJournalTab, test } from './fixtures.mjs';

// Keep the visible part of the email stable while each registration stays unique.
test.use({ userPrefix: 'user-12345678', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

const viewports = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '390x844', width: 390, height: 844 },
];

const themes = ['light', 'dark'];
const fixedDate = '2026-12-12';
const fixedRange = { from: fixedDate, to: fixedDate };
const fixedTime = Date.parse(`${fixedDate}T12:00:00Z`);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stableUuid(index) {
  const hex = 'ff' + index.toString(16).padStart(6, '0');
  return `${hex}-0000-4000-8000-${hex}0000`;
}

function stabilizeMetadata(value, stableId) {
  if (typeof value === 'string') return uuidPattern.test(value) ? stableId(value) : value;
  if (Array.isArray(value)) return value.map((item) => stabilizeMetadata(item, stableId));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stabilizeMetadata(item, stableId)]));
  }
  return value;
}

// Replace values that differ between runs (time, UUIDs, parsed device) with stable equivalents.
function stabilizeAudit(body) {
  const ids = new Map();
  const stableId = (value) => {
    if (typeof value !== 'string' || !uuidPattern.test(value)) return value;
    if (!ids.has(value)) ids.set(value, stableUuid(ids.size + 1));
    return ids.get(value);
  };
  const stableDevice = { platform: 'Linux', browser: 'Chrome', name: null, forgotten: false };
  if (Array.isArray(body.portfolios)) {
    body.portfolios = body.portfolios.map((portfolio) => ({ ...portfolio, id: stableId(portfolio.id) }));
  }
  if (Array.isArray(body.devices)) {
    body.devices = body.devices.map((device) => ({
      ...device,
      id: stableId(device.id),
      ...stableDevice,
    }));
  }
  if (Array.isArray(body.events)) {
    body.events = body.events.map((event, index) => ({
      ...event,
      actorLabel: !event.actorId
        ? 'Система'
        : typeof event.actorLabel === 'string' && event.actorLabel.startsWith('Администратор')
          ? 'Администратор · admin@example.test'
          : 'user-12345678@example.test',
      createdAt: new Date(fixedTime - index * 60_000).toISOString(),
      portfolioIds: (event.portfolioIds ?? []).map(stableId),
      entityId: event.entityId ? stableId(event.entityId) : event.entityId,
      deviceId: event.deviceId ? stableId(event.deviceId) : event.deviceId,
      device: event.device ? { ...event.device, id: stableId(event.device.id), ...stableDevice } : event.device,
      metadata: event.metadata ? stabilizeMetadata(event.metadata, stableId) : event.metadata,
    }));
  }
  body.availableRange = fixedRange;
  body.fullRange = fixedRange;
  return body;
}

async function openJournal(page, viewport, theme) {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.route('**/api/audit?*', async (route) => {
    const response = await route.fetch();
    const body = stabilizeAudit(await response.json());
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.goto('/');
  await openJournalTab(page);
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
