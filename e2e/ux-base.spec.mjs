import { appendFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { BASE_URL, money } from './config.mjs';
import { contrastOf } from './contrast.mjs';
import { addAccount, apiPost, expect, openPortfolioAccounts, openSettingsSection, test } from './fixtures.mjs';
import { contrastSamples, measure } from '../docs/ux-audit/measure.mjs';

// Синтетическая фикстура 0A: фиксируем дату, часовой пояс, роль владельца и данные.
test.use({ userPrefix: 'ux-base', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });

const fixedNow = new Date('2026-12-12T09:00:00.000Z');
function currentSha() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'local';
  }
}
const sha = currentSha();

async function recordMetrics(testInfo, label, page, extra = {}) {
  const geometry = await page.evaluate(measure);
  const entry = {
    label,
    sha,
    ...geometry,
    takenAtUtc: new Date().toISOString(),
    ...extra,
  };
  testInfo.annotations.push({ type: 'ux-measure', description: JSON.stringify(entry) });
  console.log('UX_MEASURE ' + JSON.stringify(entry));
  if (process.env.UX_BASE_OUT) {
    mkdirSync(dirname(process.env.UX_BASE_OUT), { recursive: true });
    appendFileSync(process.env.UX_BASE_OUT, JSON.stringify(entry) + '\n');
  }
}

async function seedGoalFixture(user, portfolio) {
  const savings = await addAccount(user.api, portfolio.id, {
    name: 'Накопительный',
    base: 'SAVINGS',
    opening: '2026-12-01',
    balance: '150000',
    savings: true,
  });
  const goals = [
    ['Отпуск', '200000'],
    ['Накопительный фонд для длительного семейного путешествия по северным городам', '1200000'],
  ];
  for (const [name, target] of goals) {
    await apiPost(user.api, `/api/portfolios/${portfolio.id}/goals`, {
      name,
      targetAmount: money(target),
      targetDate: '2027-06-01',
      accountIds: [savings.id],
      contributions: [{ amount: money('10000'), date: '2027-01-10', recurring: true }],
    });
  }
}

const goalViewports = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '1440x900', width: 1440, height: 900 },
];

for (const theme of ['light', 'dark']) {
  test(`goal cards keep content height and readable labels in ${theme} theme`, async ({
    page,
    user,
    portfolio,
  }, testInfo) => {
    expect(portfolio.account('Зарплатный')).toBeTruthy();
    await seedGoalFixture(user, portfolio);
    for (const viewport of goalViewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.clock.setFixedTime(fixedNow);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/');
      await openPortfolioAccounts(page);
      await page.locator('#tab-budget').click();
      await expect(page.locator('.goals')).toBeVisible();
      await expect(page.locator('.goal-card')).toHaveCount(2);

      const card = page.locator('.goal-card').filter({ hasText: 'Накопительный фонд' });
      await expect(card).toBeVisible();
      await expect(card.locator('header')).toHaveCount(1);

      const layout = await card.evaluate((element) => {
        const header = element.querySelector('header');
        const headerStyle = getComputedStyle(header);
        const headerRect = header.getBoundingClientRect();
        const cardRect = element.getBoundingClientRect();
        return {
          headerHeight: headerRect.height,
          headerMinHeight: headerStyle.minHeight,
          headerPaddingTop: headerStyle.paddingTop,
          headerBackgroundImage: headerStyle.backgroundImage,
          headerBackgroundColor: headerStyle.backgroundColor,
          headerColor: headerStyle.color,
          cardWidth: cardRect.width,
          overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        };
      });

      expect.soft(layout.headerBackgroundImage, `${viewport.name} ${theme}`).toBe('none');
      expect.soft(layout.headerBackgroundColor, `${viewport.name} ${theme}`).toBe('rgba(0, 0, 0, 0)');
      expect.soft(layout.headerMinHeight, `${viewport.name} ${theme}`).not.toBe('490px');
      expect.soft(layout.headerPaddingTop, `${viewport.name} ${theme}`).toBe('0px');
      expect.soft(layout.headerHeight, `${viewport.name} ${theme}`).toBeLessThan(200);
      expect.soft(layout.headerColor, `${viewport.name} ${theme}`).not.toBe('rgb(255, 255, 255)');
      expect.soft(layout.overflowX, `${viewport.name} ${theme}`).toBe(0);
      expect.soft(layout.cardWidth, `${viewport.name} ${theme}`).toBeGreaterThan(0);

      const label = card.locator('header small').first();
      const edit = card.locator('.goal-actions .plain').first();
      expect.soft(await contrastOf(label), `${viewport.name} ${theme}: подпись цели`).toBeGreaterThanOrEqual(4.5);

      const balance = await page
        .locator('.summary .metrics button.metric-link span')
        .first()
        .evaluate((element) => ({
          color: getComputedStyle(element).color,
          backgroundImage: getComputedStyle(element.closest('.summary')).backgroundImage,
        }));
      expect.soft(balance.color, `${viewport.name} ${theme}: подпись баланса`).toBe('rgb(242, 253, 250)');
      expect
        .soft(balance.backgroundImage, `${viewport.name} ${theme}: градиент баланса`)
        .toContain(theme === 'dark' ? 'rgb(0, 60, 54)' : 'rgb(7, 89, 71)');
      expect
        .soft(balance.backgroundImage, `${viewport.name} ${theme}: градиент баланса`)
        .toContain(theme === 'dark' ? 'rgb(31, 80, 65)' : 'rgb(9, 129, 97)');
      expect
        .soft(
          contrastSamples('#f2fdfa', theme === 'dark' ? ['#003c36', '#1f5041'] : ['#075947', '#098161']).map(
            ({ ratio }) => ratio >= 4.5,
          ),
        )
        .toEqual([true, true]);
      await recordMetrics(testInfo, `goals-${viewport.name}-${theme}`, page, {
        theme,
        role: 'OWNER',
        data: 'standardPortfolio+2goals',
      });

      await card.locator('summary').filter({ hasText: 'Действия' }).click();
      const actions = await card.locator('.goal-actions .plain').evaluateAll((items) =>
        items.map((action) => {
          const rect = action.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        }),
      );
      for (const action of actions) {
        expect.soft(action.height, `${viewport.name} ${theme}`).toBeLessThan(60);
      }
      expect.soft(await contrastOf(edit), `${viewport.name} ${theme}: действие цели`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

for (const viewport of [
  { name: '390x844', width: 390, height: 844 },
  { name: '1440x900', width: 1440, height: 900 },
]) {
  test(`dark danger zone reset actions keep text contrast at ${viewport.name}`, async ({
    page,
    portfolio,
  }, testInfo) => {
    expect(portfolio.account('Зарплатный')).toBeTruthy();
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.clock.setFixedTime(fixedNow);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/');
    await openSettingsSection(page, 'Опасная зона');
    await page.getByRole('button', { name: 'Опасная зона', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('heading', { name: 'Опасная зона', exact: true })).toBeVisible();

    const reset = page.locator('.danger-card .danger-button').first();
    await expect(reset).toBeEnabled();
    await expect(reset).toHaveText('Сбросить мои данные');
    expect(await contrastOf(reset), `${viewport.name}: кнопка сброса`).toBeGreaterThanOrEqual(4.5);
    await reset.hover();
    expect(await contrastOf(reset), `${viewport.name}: кнопка сброса при наведении`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);

    // Открываем подтверждение, чтобы проверить и его кнопку, но не подтверждаем сброс.
    await reset.click();
    await expect(page.getByRole('heading', { name: 'Подтвердите сброс данных', exact: true })).toBeVisible();
    const confirm = page.locator('.danger-confirm .danger-button');
    await expect(confirm).toBeEnabled();
    expect(await contrastOf(confirm), `${viewport.name}: подтверждение сброса`).toBeGreaterThanOrEqual(4.5);
    await confirm.hover();
    expect(
      await contrastOf(confirm),
      `${viewport.name}: подтверждение сброса при наведении`,
    ).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
    await page.locator('.danger-confirm .plain').click();
    await expect(page.getByRole('heading', { name: 'Опасная зона', exact: true })).toBeVisible();
    await recordMetrics(testInfo, `danger-${viewport.name}-dark`, page, { theme: 'dark', role: 'OWNER' });
  });
}

test('auth styles stay inside the login container and do not stretch workspace controls', async ({
  page,
  browser,
  portfolio,
}, testInfo) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  const guest = await browser.newContext({
    baseURL: BASE_URL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  const guestPage = await guest.newPage();
  try {
    await guestPage.setViewportSize({ width: 1440, height: 900 });
    await guestPage.clock.setFixedTime(fixedNow);
    await guestPage.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await guestPage.goto('/');
    await expect(guestPage.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    const login = await guestPage.evaluate(() => {
      const header = document.querySelector('main > header');
      const form = document.querySelector('.panel form');
      const primary = form?.querySelector('button:not(.plain):not(.secondary):not(.reveal)');
      const mainStyle = getComputedStyle(document.querySelector('main'));
      const headerStyle = getComputedStyle(header);
      const buttonStyle = getComputedStyle(primary);
      const buttonRect = primary.getBoundingClientRect();
      const formRect = form.getBoundingClientRect();
      return {
        mainDisplay: mainStyle.display,
        headerMinHeight: headerStyle.minHeight,
        headerHeight: header.getBoundingClientRect().height,
        backgroundImage: headerStyle.backgroundImage,
        buttonWidth: buttonRect.width,
        formWidth: formRect.width,
        buttonMarginTop: buttonStyle.marginTop,
        buttonMinHeight: buttonStyle.minHeight,
      };
    });
    expect(login.mainDisplay).toBe('grid');
    expect(login.backgroundImage).not.toBe('none');
    expect(login.headerHeight).toBeGreaterThanOrEqual(490);
    expect(login.buttonWidth).toBeGreaterThan(login.formWidth * 0.9);
    expect(login.buttonMarginTop).toBe('24px');
    expect(login.buttonMinHeight).toBe('46px');
  } finally {
    await guest.close();
  }

  for (const viewport of [
    { name: '390x844', width: 390, height: 844 },
    { name: '1440x900', width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.clock.setFixedTime(fixedNow);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('/');
    await openSettingsSection(page, 'Безопасность');
    await expect(page.getByRole('heading', { name: 'Безопасность', exact: true })).toBeVisible();
    const back = page.locator('.settings-content .security > button').filter({ hasText: 'Назад' });
    await expect(back).toBeVisible();
    const geometry = await back.evaluate((element) => {
      const content = element.closest('.settings-content').getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        width: rect.width,
        contentWidth: content.width,
        marginTop: style.marginTop,
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      };
    });
    expect(geometry.width, `${viewport.name}: кнопка «Назад» не растянута`).toBeLessThan(
      geometry.contentWidth * 0.5,
    );
    expect(geometry.marginTop, `${viewport.name}: отступ кнопки`).not.toBe('24px');
    expect(geometry.overflowX, `${viewport.name}: горизонтальное переполнение`).toBe(0);
    await recordMetrics(testInfo, `settings-security-${viewport.name}-light`, page, {
      theme: 'light',
      role: 'OWNER',
    });
  }
});
