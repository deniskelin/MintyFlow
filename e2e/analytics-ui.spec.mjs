import {
  addAccount,
  addOperation,
  apiPost,
  confirmOperation,
  getPortfolio,
  goToSection,
  seedSalaryHistory,
  expect,
  test,
} from './fixtures.mjs';

const fixedNow = new Date('2026-12-12T12:00:00');
const modes = ['summary', 'monthly', 'categories', 'plan', 'capital', 'credit', 'forecast'];

async function addConfirmedExpense(user, portfolio, { name, amount, categoryId, tags = [] }) {
  const salary = portfolio.account('Зарплатный');
  const operation = await addOperation(user.api, portfolio.id, {
    name,
    kind: 'EXPENSE',
    amount,
    date: '2026-12-12',
    accountId: salary.id,
    categoryId,
    tags,
    done: false,
  });
  await confirmOperation(user.api, portfolio.id, operation.id, {
    date: '2026-12-12',
    amount,
    accountId: salary.id,
    allowNegative: true,
  });
}

async function assertNoHorizontalOverflow(page) {
  const metrics = await page.evaluate(() => {
    const root = document.documentElement;
    const reports = document.querySelector('.reports');
    return {
      width: root.scrollWidth,
      client: root.clientWidth,
      reportsWidth: reports ? reports.scrollWidth : 0,
      reportsClient: reports ? reports.clientWidth : 0,
    };
  });
  expect(metrics.width, 'горизонтальное переполнение корня').toBeLessThanOrEqual(metrics.client);
  expect(metrics.reportsWidth, 'горизонтальное переполнение отчётов').toBeLessThanOrEqual(
    metrics.reportsClient + 1,
  );
}

async function assertLastActionVisible(page, viewport) {
  await page.evaluate(() => {
    document.documentElement.scrollTop = document.documentElement.scrollHeight;
  });
  const last = page
    .locator('.reports button:visible, .reports input:visible, .reports select:visible, .reports summary:visible')
    .last();
  await expect(last).toBeVisible();
  const box = await last.boundingBox();
  expect(box).not.toBeNull();
  const nav = viewport.width <= 720 ? await page.locator('nav.workspace-nav').boundingBox() : null;
  const limit = nav ? nav.y : viewport.height;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(
    box.y + box.height,
    'последнее действие перекрыто нижней панелью или выходит за экран',
  ).toBeLessThanOrEqual(limit + 1);
}

const viewports = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

for (const theme of ['light', 'dark']) {
  test(`analytics layout stays inside the viewport at all sizes in ${theme} theme`, async ({
    page,
    user,
    portfolio,
  }) => {
    await seedSalaryHistory(user.api, portfolio);
    const food = portfolio.category('Продукты');
    await addConfirmedExpense(user, portfolio, { name: 'Продукты', amount: '5000', categoryId: food.id });
    await page.clock.setFixedTime(fixedNow);
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/');
      await goToSection(page, 'Аналитика');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('.figure').first()).toBeVisible();
      const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
      for (const value of modes) {
        await mode.selectOption(value);
        if (value === 'summary') await expect(page.locator('.figure').first()).toBeVisible();
        if (value === 'monthly') await expect(page.locator('.bar-set').first()).toBeVisible();
        if (value === 'categories') await expect(page.locator('.ring-section').first()).toBeVisible();
        if (value === 'plan') await expect(page.locator('.comparison summary').first()).toBeVisible();
        if (value === 'capital') await expect(page.locator('.trend')).toBeVisible();
        if (value === 'credit') await expect(page.locator('.credit-section')).toBeVisible();
        if (value === 'forecast') await expect(page.locator('.goal-field')).toBeVisible();
        await assertNoHorizontalOverflow(page);
        await assertLastActionVisible(page, viewport);
        if (value === 'plan') {
          const height = await page
            .locator('.comparison summary')
            .first()
            .evaluate((element) => {
              return element.getBoundingClientRect().height;
            });
          expect(height, `${viewport.name} ${theme}: высота summary`).toBeGreaterThanOrEqual(
            viewport.width <= 720 ? 44 : 32,
          );
        }
      }
    }
  });
}

test('long names, amounts and periods wrap without overflow at every width', async ({ page, user, portfolio }) => {
  await seedSalaryHistory(user.api, portfolio);
  const salary = portfolio.account('Зарплатный');
  const longCategory = `Категория${'X'.repeat(69)}`;
  const longTag = `Тег${'Y'.repeat(43)}`;
  const longName = `Операция ${'Z'.repeat(64)}`;
  const longAmount = '123456789012345';
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/categories`, { name: longCategory });
  const refreshed = await getPortfolio(user.api, portfolio.id);
  const category = refreshed.categories.find((item) => item.name === longCategory);
  expect(category).toBeTruthy();
  await addConfirmedExpense(user, portfolio, {
    name: longName,
    amount: longAmount,
    categoryId: category.id,
    tags: [longTag],
  });
  const planned = await addOperation(user.api, portfolio.id, {
    name: longName,
    kind: 'EXPENSE',
    amount: longAmount,
    date: '2026-12-15',
    accountId: salary.id,
    categoryId: category.id,
    tags: [longTag],
    done: false,
  });
  expect(planned.id).toBeTruthy();
  await addAccount(user.api, portfolio.id, {
    name: `Карта${'К'.repeat(68)}`,
    base: 'CREDIT',
    opening: '2026-01-01',
    balance: '-100000',
    limit: '500000',
    creditMode: 'LIMIT',
  });

  await page.clock.setFixedTime(fixedNow);
  await page.goto('/');
  await page.evaluate(
    ({ key, period }) => {
      document.defaultView.localStorage.setItem(key, JSON.stringify(period));
    },
    {
      key: 'mintyflow-working-period-1-' + user.id,
      period: { mode: 'months', from: '2024-01-01', to: '2026-12-31' },
    },
  );

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({
      colorScheme: viewport.width === 320 || viewport.width === 1440 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    await page.goto('/');
    await goToSection(page, 'Аналитика');
    await expect(page.locator('.figure').first()).toBeVisible();
    const trigger = page.locator('.analytics-period .period-trigger');
    await expect(trigger).toContainText('Январь 2024');
    await expect(trigger).toContainText('Декабрь 2026');
    const triggerFit = await trigger.evaluate((element) => {
      const text = element.querySelector('.period-trigger-text');
      return {
        elementOverflow: element.scrollWidth - element.clientWidth,
        textOverflow: text ? text.scrollWidth - text.clientWidth : 0,
      };
    });
    expect(triggerFit.elementOverflow, `${viewport.name}: полоса периода`).toBeLessThanOrEqual(1);
    expect(triggerFit.textOverflow, `${viewport.name}: текст периода`).toBeLessThanOrEqual(1);

    const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
    await mode.selectOption('categories');
    await expect(page.locator('.ring-section').first()).toContainText(longCategory);
    await assertNoHorizontalOverflow(page);
    const categoryRow = page.locator('.ring-section .series-row').filter({ hasText: longCategory });
    await expect(categoryRow).toHaveCount(1);
    const rowFit = await categoryRow.first().evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(rowFit, `${viewport.name}: строка категории`).toBeLessThanOrEqual(1);
    await assertLastActionVisible(page, viewport);

    await mode.selectOption('plan');
    const summary = page.locator('.comparison').filter({ hasText: longName }).locator('summary').first();
    await expect(summary).toBeVisible();
    await summary.click();
    await assertNoHorizontalOverflow(page);
    const summaryFit = await summary.evaluate((element) => ({
      width: element.scrollWidth - element.clientWidth,
      height: element.getBoundingClientRect().height,
    }));
    expect(summaryFit.width, `${viewport.name}: строка плана`).toBeLessThanOrEqual(1);
    await assertLastActionVisible(page, viewport);

    await mode.selectOption('credit');
    await expect(page.locator('.credit-section')).toContainText('Карта');
    await assertNoHorizontalOverflow(page);
    const creditButton = page.locator('.credit-section .credit-row').filter({ hasText: 'Карта' });
    const creditFit = await creditButton.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(creditFit, `${viewport.name}: строка кредита`).toBeLessThanOrEqual(1);
    await assertLastActionVisible(page, viewport);

    await mode.selectOption('forecast');
    await expect(page.locator('.goal-field')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertLastActionVisible(page, viewport);
  }
});

test('analytics controls meet compact desktop and touch mobile target heights', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  const food = portfolio.category('Продукты');
  await addConfirmedExpense(user, portfolio, { name: 'Продукты', amount: '5000', categoryId: food.id });
  await page.clock.setFixedTime(fixedNow);
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  for (const viewport of [
    { width: 1440, height: 900, target: 32, minWidth: 24 },
    { width: 390, height: 844, target: 44, minWidth: 44 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await goToSection(page, 'Аналитика');
    await expect(page.locator('.figure').first()).toBeVisible();
    const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
    for (const value of ['summary', 'categories', 'plan', 'capital', 'credit', 'forecast']) {
      await mode.selectOption(value);
      const items = await page.evaluate(() => {
        return [...document.querySelectorAll('.reports button, .reports select, .reports input, .reports summary')]
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
          })
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return {
              tag: element.tagName.toLowerCase(),
              className: element.className,
              width: rect.width,
              height: rect.height,
            };
          });
      });
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.height, `${viewport.width}px, ${value}: ${item.tag}.${item.className}`).toBeGreaterThanOrEqual(
          viewport.target,
        );
        expect(item.width, `${viewport.width}px, ${value}: ${item.tag}.${item.className}`).toBeGreaterThanOrEqual(
          viewport.minWidth,
        );
      }
      for (const density of ['compact', 'roomy']) {
        await page.evaluate((next) => {
          document.documentElement.dataset.density = next;
        }, density);
        await assertNoHorizontalOverflow(page);
      }
      await page.evaluate(() => {
        delete document.documentElement.dataset.density;
      });
    }
  }
});

test('analytics remains readable with enlarged text without horizontal overflow', async ({
  page,
  user,
  portfolio,
}) => {
  await seedSalaryHistory(user.api, portfolio);
  const food = portfolio.category('Продукты');
  await addConfirmedExpense(user, portfolio, { name: 'Продукты', amount: '5000', categoryId: food.id });
  await page.clock.setFixedTime(fixedNow);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/');
    await goToSection(page, 'Аналитика');
    await expect(page.locator('.figure').first()).toBeVisible();
    await page.addStyleTag({
      content:
        '.reports{font-size:150%!important}.reports :is(button, select, input, summary, small, p, h2){font-size:1em!important}',
    });
    const mode = page.getByRole('combobox', { name: 'Раздел аналитики' });
    for (const value of ['summary', 'categories', 'plan', 'capital', 'credit', 'forecast']) {
      await mode.selectOption(value);
      await assertNoHorizontalOverflow(page);
    }
  }
});
