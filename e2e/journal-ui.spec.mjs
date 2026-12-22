import {
  addOperation,
  apiGet,
  button,
  createPortfolio,
  expect,
  fill,
  openSettingsSection,
  test,
} from './fixtures.mjs';

const auditPath = (url) => new URL(url).pathname;

async function waitForAudit(page, path, action) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        auditPath(response.url()) === path &&
        new URL(response.url()).searchParams.get('limit') === '50',
    ),
    action(),
  ]);
  return new URL(response.url());
}

async function seedOperation(user, portfolio, name = 'Операция для журнала') {
  await addOperation(user.api, portfolio.id, {
    name,
    kind: 'EXPENSE',
    amount: '1000',
    date: '2026-12-12',
    done: false,
  });
}

async function openJournal(page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await page.goto('/');
  await openSettingsSection(page, 'Устройства и действия');
  const journal = page.locator('.admin-journal');
  await expect(journal).toBeVisible();
  const table = journal.locator('table[data-testid="journal-table"]');
  await expect(table).toBeVisible();
  const rows = journal.locator('[data-testid="journal-row"]');
  await expect(rows.first()).toBeVisible();
  return { journal, table, rows };
}

async function openFilterPanel(journal) {
  await journal.locator('.journal-filters-button').click();
  const panel = journal.page().locator('[data-testid="journal-filters-panel"]');
  await expect(panel).toBeVisible();
  return panel;
}

async function openFilterSection(panel, title) {
  const section = panel.locator('.journal-filter-section').filter({ hasText: title });
  const head = section.locator('.journal-filter-section-head');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  return section;
}

test('journal table rows are neutral, aligned and not expandable buttons', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  const { table, rows } = await openJournal(page);
  const row = rows.first();

  const style = await row.evaluate((el) => {
    const css = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    document.body.appendChild(probe);
    probe.style.backgroundColor = 'var(--action)';
    const action = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = 'var(--surface)';
    const surface = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      tagName: el.tagName,
      backgroundColor: css.backgroundColor,
      marginTop: css.marginTop,
      borderRadius: css.borderRadius,
      closestButton: el.closest('button') !== null,
      hasNestedDetails: el.querySelector('details') !== null,
      hasChevron: el.querySelector('.journal-chevron') !== null,
      action,
      surface,
      cellBackgrounds: Array.from(el.querySelectorAll('td, th')).map(
        (cell) => getComputedStyle(cell).backgroundColor,
      ),
    };
  });

  expect(style.tagName).toBe('TR');
  expect(style.closestButton).toBe(false);
  expect(style.hasNestedDetails).toBe(false);
  expect(style.hasChevron).toBe(false);
  expect(style.marginTop).toBe('0px');
  expect(Number.parseFloat(style.borderRadius)).toBe(0);
  const transparent = 'rgba(0, 0, 0, 0)';
  const neutral = (color) => color === transparent || color === style.surface;
  expect(neutral(style.backgroundColor), `фон строки: ${style.backgroundColor}`).toBe(true);
  expect(style.backgroundColor).not.toBe(style.action);
  for (const background of style.cellBackgrounds) {
    expect(neutral(background), `фон ячейки: ${background}`).toBe(true);
  }

  const headers = table.locator('thead th');
  const cells = row.locator('td, th');
  const headerCount = await headers.count();
  expect(headerCount).toBeGreaterThan(0);
  expect(await cells.count()).toBe(headerCount);
  for (let index = 0; index < headerCount; index += 1) {
    const headerBox = await headers.nth(index).boundingBox();
    const cellBox = await cells.nth(index).boundingBox();
    expect(headerBox, `заголовок колонки ${index}`).not.toBeNull();
    expect(cellBox, `ячейка колонки ${index}`).not.toBeNull();
    expect(Math.abs(headerBox.x - cellBox.x), `left колонки ${index}`).toBeLessThanOrEqual(2);
    expect(Math.abs(headerBox.width - cellBox.width), `width колонки ${index}`).toBeLessThanOrEqual(2);
  }

  const detailsButton = row.locator('[data-testid="journal-details-button"]');
  await expect(detailsButton).toHaveCount(1);
  await expect(detailsButton).toHaveAccessibleName(/Подробнее|Открыть детали|Детали/i);

  await row.locator('td, th').first().click();
  await expect(page.locator('[data-testid="journal-details"]')).toBeHidden();
  await expect(row.locator('[aria-expanded="true"]')).toHaveCount(0);
  expect(await row.locator('details').count()).toBe(0);
});

test('journal toolbar controls are aligned and filter footer buttons match', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  const { journal } = await openJournal(page);
  const controls = [
    ['period', journal.locator('.period-control-editable').first()],
    ['search', journal.locator('.journal-search input')],
    ['filters', journal.locator('.journal-filters-button')],
    ['refresh', journal.locator('.journal-refresh')],
  ];
  const boxes = [];
  for (const [name, locator] of controls) {
    await expect(locator, name).toBeVisible();
    const box = await locator.boundingBox();
    expect(box, name).not.toBeNull();
    boxes.push({ name, box });
  }
  const base = boxes[0];
  for (const { name, box } of boxes.slice(1)) {
    expect(Math.abs(box.y - base.box.y), `${name}: top`).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - base.box.height), `${name}: height`).toBeLessThanOrEqual(1);
  }

  const panel = await openFilterPanel(journal);
  const reset = panel.locator('.journal-filter-reset');
  const apply = panel.locator('.journal-filter-apply');
  await expect(reset).toBeVisible();
  await expect(apply).toBeVisible();
  const resetBox = await reset.boundingBox();
  const applyBox = await apply.boundingBox();
  expect(resetBox).not.toBeNull();
  expect(applyBox).not.toBeNull();
  expect(Math.abs(resetBox.height - applyBox.height), 'высота кнопок футера').toBeLessThanOrEqual(1);
  expect(await reset.evaluate((el) => getComputedStyle(el).marginTop)).toBe('0px');
  expect(await apply.evaluate((el) => getComputedStyle(el).marginTop)).toBe('0px');
});

test('journal filter checkboxes toggle from labels and keep readable sizes on desktop and phone', async ({
  page,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const { journal } = await openJournal(page, { width: 1440, height: 900 });
  const panel = await openFilterPanel(journal);
  const category = await openFilterSection(panel, 'Категория');
  const safetyInput = category.locator('input[value="security"]');
  const safetyLabel = category.locator('label.journal-check:has(input[value="security"])');
  const operationsInput = category.locator('input[value="operations"]');
  await expect(safetyInput).not.toBeChecked();
  await expect(operationsInput).not.toBeChecked();
  const desktopBox = await safetyLabel.boundingBox();
  expect(desktopBox).not.toBeNull();
  expect(desktopBox.height).toBeGreaterThanOrEqual(32);
  await safetyLabel.click({ position: { x: desktopBox.width - 12, y: desktopBox.height / 2 } });
  await expect(safetyInput).toBeChecked();
  await expect(operationsInput).not.toBeChecked();
  await safetyInput.focus();
  await page.keyboard.press('Space');
  await expect(safetyInput).not.toBeChecked();
  await safetyLabel.click({ position: { x: 12, y: desktopBox.height / 2 } });
  await expect(safetyInput).toBeChecked();
  await safetyLabel.click({ position: { x: desktopBox.width - 12, y: desktopBox.height / 2 } });
  await expect(safetyInput).not.toBeChecked();
  await expect(category.locator('.journal-filter-section-head .journal-filter-chevron svg')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileBox = await safetyLabel.boundingBox();
  expect(mobileBox).not.toBeNull();
  expect(mobileBox.height).toBeGreaterThanOrEqual(44);
  await safetyLabel.click({ position: { x: mobileBox.width - 12, y: mobileBox.height / 2 } });
  await expect(safetyInput).toBeChecked();
  await expect(operationsInput).not.toBeChecked();
  expect(await page.locator('html').evaluate((root) => root.scrollWidth)).toBeLessThanOrEqual(390);
  expect(
    await panel
      .locator('.journal-filter-intro')
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
  ).toBeGreaterThanOrEqual(12);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('journal text keeps readable sizes and does not break short words', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  const { journal, table, rows } = await openJournal(page, { width: 1440, height: 900 });
  await expect(rows.first()).toBeVisible();
  const typography = await page.evaluate(() => {
    const read = (selector, root = document) => {
      const element = root.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      return {
        fontSize: Number.parseFloat(style.fontSize),
        overflowWrap: style.overflowWrap,
        whiteSpace: style.whiteSpace,
      };
    };
    const table = document.querySelector('.journal-table');
    return {
      header: read('thead th', table),
      action: read('.journal-cell-action strong', table),
      actionMeta: read('.journal-cell-action small', table),
      badge: read('.journal-cell-result .admin-badge', table),
      detailsButton: read('.journal-details-button', table),
      title: read('.journal-title', document.querySelector('.admin-journal')),
    };
  });
  for (const [name, style] of Object.entries(typography)) {
    expect(style, name).not.toBeNull();
    expect(style.fontSize, `${name}: размер текста`).toBeGreaterThanOrEqual(12);
    expect(style.overflowWrap, `${name}: перенос`).not.toBe('anywhere');
  }
  expect(typography.detailsButton.whiteSpace).toBe('nowrap');
  expect(typography.action.overflowWrap).toBe('break-word');

  await rows.first().locator('[data-testid="journal-details-button"]').click();
  const details = page.locator('[data-testid="journal-details"]');
  await expect(details).toBeVisible();
  const detailSizes = await details.evaluate((root) => {
    const sizes = {};
    for (const selector of [
      '.journal-details-title',
      '.journal-details-row dt',
      '.journal-details-muted',
      '.journal-copy-button',
      '.journal-details-raw-toggle',
    ]) {
      const element = root.querySelector(selector);
      if (!element) continue;
      const style = getComputedStyle(element);
      sizes[selector] = {
        fontSize: Number.parseFloat(style.fontSize),
        overflowWrap: style.overflowWrap,
      };
    }
    return sizes;
  });
  for (const [selector, style] of Object.entries(detailSizes)) {
    expect(style.fontSize, `${selector}: размер`).toBeGreaterThanOrEqual(12);
  }
  expect(detailSizes['.journal-details-title'].overflowWrap).not.toBe('anywhere');
  expect(detailSizes['.journal-details-row dt'].overflowWrap).not.toBe('anywhere');
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(table).toBeVisible();
  await expect(journal.locator('.journal-filters-button')).toBeVisible();
});

test('refresh keeps toolbar fields in place while loading', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  const { journal } = await openJournal(page);
  const selectors = [
    '.period-control-editable',
    '.journal-search input',
    '.journal-filters-button',
    '.journal-refresh',
  ];
  const measure = async () =>
    Promise.all(
      selectors.map(async (selector) => {
        const box = await journal.locator(selector).first().boundingBox();
        expect(box, selector).not.toBeNull();
        return box;
      }),
    );

  const before = await measure();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const delayedRoute = async (route) => {
    await gate;
    await route.continue();
  };
  await page.route('**/api/audit?*', delayedRoute);
  try {
    const refreshResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        auditPath(response.url()) === '/api/audit' &&
        new URL(response.url()).searchParams.get('limit') === '50',
    );
    await journal.locator('.journal-refresh').click();
    await expect(journal.locator('.journal-refresh')).toHaveAttribute('aria-busy', 'true');
    const during = await measure();
    for (let index = 0; index < selectors.length; index += 1) {
      for (const key of ['x', 'y', 'width', 'height']) {
        expect(Math.abs(during[index][key] - before[index][key]), `${selectors[index]} ${key}`).toBeLessThanOrEqual(
          1,
        );
      }
    }
    release();
    await refreshResponse;
  } finally {
    release();
    await page.unroute('**/api/audit?*', delayedRoute);
  }
});

test('journal details drawer shows full User-Agent, supports copy and restores focus', async ({
  page,
  browser,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const longUserAgent =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 ExtraAgentSegment/1234567890 MintyFlowQA-LongAgent';
  expect(longUserAgent.length).toBeGreaterThan(120);
  expect(longUserAgent.length).toBeLessThanOrEqual(200);

  const anonymous = await browser.newContext({ userAgent: longUserAgent });
  const otherPage = await anonymous.newPage();
  try {
    await otherPage.goto('/');
    await fill(otherPage, 'email', user.email);
    await fill(otherPage, 'password', 'wrong-password-e2e-qa');
    await button(otherPage, 'Войти').click();
    await expect(otherPage.getByRole('alert')).toBeVisible();
  } finally {
    await anonymous.close();
  }

  const audit = await apiGet(user.api, '/api/audit?limit=50');
  const index = audit.events.findIndex((event) => event.userAgent === longUserAgent);
  expect(index, 'событие входа с длинным User-Agent').toBeGreaterThanOrEqual(0);
  const event = audit.events[index];
  expect(event.ip).toBeTruthy();
  expect(event.userAgent).toBe(longUserAgent);

  const { rows } = await openJournal(page);
  const row = rows.nth(index);
  await expect(row).toBeVisible();
  const detailsButton = row.locator('[data-testid="journal-details-button"]');
  await expect(detailsButton).toHaveCount(1);
  await expect(detailsButton).toHaveAccessibleName(/Подробнее|Открыть детали|Детали/i);
  await detailsButton.click();

  const details = page.locator('[data-testid="journal-details"]');
  await expect(details).toBeVisible();
  await expect(details).toHaveAttribute('role', 'dialog');
  await expect(details.getByRole('button', { name: /Закрыть|Close/i }).first()).toBeVisible();

  const agent = await details.evaluate((root, expected) => {
    const elements = Array.from(root.querySelectorAll('*'));
    const matching = elements.filter((el) => (el.textContent || '').includes(expected));
    const leaf = matching.find(
      (el) => !Array.from(el.children).some((child) => (child.textContent || '').includes(expected)),
    );
    if (!leaf) return { found: false };
    const chain = [];
    for (let node = leaf; node && node !== root.parentElement; node = node.parentElement) {
      const css = getComputedStyle(node);
      chain.push({
        node: node.tagName + (node.className ? '.' + String(node.className) : ''),
        whiteSpace: css.whiteSpace,
        overflowX: css.overflowX,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
      });
    }
    return { found: true, text: leaf.textContent || '', chain };
  }, longUserAgent);
  expect(agent.found).toBe(true);
  expect(agent.text).toContain(longUserAgent);
  for (const item of agent.chain) {
    expect(item.whiteSpace, `white-space у ${item.node}`).not.toBe('nowrap');
    if (item.overflowX === 'hidden' || item.overflowX === 'clip') {
      expect(item.scrollWidth, `обрезка у ${item.node}`).toBeLessThanOrEqual(item.clientWidth + 1);
    }
  }
  expect(agent.chain[0].scrollWidth, 'ширина текста User-Agent').toBeLessThanOrEqual(
    agent.chain[0].clientWidth + 1,
  );
  await expect(details.getByRole('button', { name: /Скопировать|Копировать|Copy/i }).first()).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(detailsButton).toBeFocused();

  await detailsButton.click();
  await expect(details).toBeVisible();
  await details
    .getByRole('button', { name: /Закрыть|Close/i })
    .first()
    .click();
  await expect(details).toBeHidden();
  await expect(detailsButton).toBeFocused();
});

test('journal row shows readable portfolio name and action without raw UUIDs', async ({
  page,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const audit = await apiGet(user.api, '/api/audit?limit=50');
  const event = audit.events.find(
    (item) => item.action === 'operation.create' && item.portfolioIds.includes(portfolio.id),
  );
  if (!event) throw new Error('Не найдено событие создания операции для портфеля');
  const index = audit.events.indexOf(event);

  const { rows } = await openJournal(page);
  await expect(rows.nth(index)).toBeVisible();
  const text = await rows.nth(index).innerText();
  expect(text).toContain(portfolio.portfolio.name);
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
  expect(text).not.toContain(event.action);
  expect(text).toMatch(/[А-Яа-яЁё]/);
});

test('filter panel keeps match toggle only for portfolios and preserves selected device', async ({
  page,
  user,
  portfolio,
}) => {
  const second = await createPortfolio(user.api, { name: 'Работа' });
  await seedOperation(user, portfolio);
  const audit = await apiGet(user.api, '/api/audit?limit=1');
  const deviceId = audit.events[0]?.deviceId;
  expect(deviceId).toBeTruthy();

  const { journal } = await openJournal(page);
  const panel = await openFilterPanel(journal);
  const categorySection = await openFilterSection(panel, 'Категория');
  await categorySection.locator('input[value="operations"]').check();
  await categorySection.locator('input[value="security"]').check();
  await expect(categorySection.locator('.journal-match-toggle')).toHaveCount(0);
  await expect(categorySection.getByRole('button', { name: /^(Все выбранные|И)$/ })).toHaveCount(0);

  const portfolioSection = await openFilterSection(panel, 'Портфель');
  await portfolioSection.locator('input[value="' + portfolio.id + '"]').check();
  await portfolioSection.locator('input[value="' + second.id + '"]').check();
  await expect(portfolioSection.locator('.journal-match-toggle')).toBeVisible();
  await expect(portfolioSection.getByRole('button', { name: 'Любой из', exact: true })).toBeVisible();
  await expect(portfolioSection.getByRole('button', { name: 'Все выбранные', exact: true })).toBeVisible();

  await panel.locator('.journal-filter-reset').click();
  const categorySectionAgain = await openFilterSection(panel, 'Категория');
  await categorySectionAgain.locator('input[value="security"]').check();
  const deviceSection = await openFilterSection(panel, 'Устройство');
  const deviceInput = deviceSection.locator('input[value="' + deviceId + '"]');
  await expect(deviceInput).toBeAttached();
  await deviceInput.check();
  const appliedUrl = await waitForAudit(page, '/api/audit', () => panel.locator('.journal-filter-apply').click());
  expect(appliedUrl.searchParams.get('category')).toBe('security');
  expect(appliedUrl.searchParams.get('device')).toBe(deviceId);
  await expect(panel).toBeHidden();
  await expect(journal.locator('.journal-refresh')).toBeEnabled();

  const reopened = await openFilterPanel(journal);
  const deviceSectionAgain = await openFilterSection(reopened, 'Устройство');
  const deviceInputAgain = deviceSectionAgain.locator('input[value="' + deviceId + '"]');
  await expect(deviceInputAgain).toBeAttached();
  await expect(deviceInputAgain).toBeChecked();
});

test('filter panel moves focus inside, closes on Escape and restores focus', async ({ page, user, portfolio }) => {
  await seedOperation(user, portfolio);
  const { journal } = await openJournal(page);
  const filtersButton = journal.locator('.journal-filters-button');
  const panel = page.locator('[data-testid="journal-filters-panel"]');
  await filtersButton.click();
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(filtersButton).toBeFocused();
});

test('journal mobile layout uses labelled cards without horizontal overflow and opens details', async ({
  page,
  user,
  portfolio,
}) => {
  await seedOperation(user, portfolio);
  const { rows } = await openJournal(page, { width: 390, height: 844 });
  const overflowWidth = () => page.locator('html').evaluate((node) => node.scrollWidth);
  expect(await overflowWidth()).toBeLessThanOrEqual(390);

  const row = rows.first();
  const cells = row.locator('td, th');
  const cellCount = await cells.count();
  expect(cellCount).toBeGreaterThan(0);
  let labelledCells = 0;
  for (let index = 0; index < cellCount; index += 1) {
    const cell = cells.nth(index);
    if ((await cell.locator('[data-testid="journal-details-button"]').count()) > 0) continue;
    const label = await cell.evaluate((el) => {
      const aria = el.getAttribute('aria-label');
      if (aria && aria.trim()) return aria.trim();
      const explicit = el.querySelector('label, [class*="label"], [data-field-label]');
      if (explicit && (explicit.textContent || '').trim()) return explicit.textContent.trim();
      const before = getComputedStyle(el, '::before').content;
      if (before && before !== 'none' && before !== 'normal' && before !== '""' && before !== "''") {
        return before;
      }
      return '';
    });
    expect(label, `подпись ячейки ${index}`).not.toBe('');
    labelledCells += 1;
  }
  expect(labelledCells).toBeGreaterThan(0);

  const detailsButton = row.locator('[data-testid="journal-details-button"]');
  await expect(detailsButton).toBeVisible();
  await expect(detailsButton).toHaveAccessibleName(/.+/);
  await detailsButton.click();
  const details = page.locator('[data-testid="journal-details"]');
  await expect(details).toBeVisible();
  await expect(details).toHaveAttribute('role', 'dialog');
  await expect(details.getByRole('button', { name: /Закрыть|Close/i }).first()).toBeVisible();
  expect(await overflowWidth()).toBeLessThanOrEqual(390);
  await details
    .getByRole('button', { name: /Закрыть|Close/i })
    .first()
    .click();
  await expect(details).toBeHidden();
});
