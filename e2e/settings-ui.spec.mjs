import { contrastOf } from './contrast.mjs';
import { button, expect, test } from './fixtures.mjs';

const desktopSections = [
  'Мой аккаунт',
  'Безопасность',
  'Устройства и действия',
  'Уведомления',
  'Telegram-уведомления',
  'Архив данных',
  'Визуализация',
  'Помощь и знакомство',
  'О программе',
];

const sectionKeys = {
  'Мой аккаунт': 'account',
  Аккаунт: 'account',
  Безопасность: 'security',
  'Устройства и действия': 'devices',
  Уведомления: 'notifications',
  'Telegram-уведомления': 'telegram',
  'Архив данных': 'data',
  Визуализация: 'appearance',
  'Помощь и знакомство': 'help',
  'О программе': 'about',
  'Приложение и состояние системы': 'about',
  'Опасная зона': 'account',
};

function sectionHeading(page, name) {
  const content = page.locator('.settings-content');
  if (name === 'Аккаунт' || name === 'Мой аккаунт') {
    return content.getByRole('heading', { name: /^(Аккаунт|Мой аккаунт)$/ }).first();
  }
  if (name === 'Приложение и состояние системы')
    return content.getByRole('heading', { name: 'О программе', exact: true }).first();
  return content.getByRole('heading', { name, exact: true }).first();
}

async function openSettingsSection(page, name) {
  await page.goto('/settings/' + sectionKeys[name]);
  await expect(sectionHeading(page, name)).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(
          '.settings-content button, .settings-content input, .settings-content select, .settings-content summary',
        )
        .evaluateAll((elements) =>
          elements.some(
            (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
          ),
        ),
    )
    .toBe(true);
  await page.waitForLoadState('networkidle');
}

async function showSection(page, name) {
  if (name === 'Опасная зона') {
    await openSettingsSection(page, 'Мой аккаунт');
    await page.getByRole('button', { name: 'Опасная зона', exact: true }).click();
    await expect(page.locator('.settings-content .danger-card button').first()).toBeVisible();
    return;
  }
  await openSettingsSection(page, name);
}

test('settings sections keep controls inside content and align device actions', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await openSettingsSection(page, 'Аккаунт');

  for (const name of desktopSections) {
    await showSection(page, name);
    const metrics = await page.evaluate(() => {
      const content = document.querySelector('.settings-content')?.getBoundingClientRect();
      if (!content) return { missing: true };
      const controls = [
        ...document.querySelectorAll(
          '.settings-content button, .settings-content input, .settings-content select, .settings-content summary, .settings-content a[href]',
        ),
      ].filter(
        (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
      );
      const outside = controls
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            text: (element.textContent || element.getAttribute('name') || element.tagName || '')
              .trim()
              .slice(0, 40),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            contentLeft: Math.round(content.left),
            contentRight: Math.round(content.right),
          };
        })
        .filter((item) => item.left < item.contentLeft - 1 || item.right > item.contentRight + 1);
      return {
        missing: false,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        controls: controls.length,
        outside,
      };
    });
    expect(metrics.missing, name).toBe(false);
    expect(metrics.horizontalOverflow, name).toBe(false);
    expect(metrics.controls, name).toBeGreaterThan(0);
    expect(metrics.outside, name).toEqual([]);
  }

  await showSection(page, 'Устройства и действия');
  await expect(page.getByRole('heading', { name: 'Устройства', exact: true })).toBeVisible();
  const actions = await page
    .locator('.device')
    .first()
    .evaluate((device) => {
      return [...device.querySelectorAll('.device-actions .device-action')].map((button) => {
        const rect = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        return {
          text: (button.textContent || '').trim(),
          top: Math.round(rect.top),
          height: Math.round(rect.height),
          marginTop: style.marginTop,
          right: Math.round(rect.right),
          viewportWidth: innerWidth,
        };
      });
    });
  expect(actions.length).toBeGreaterThanOrEqual(3);
  for (const action of actions) {
    expect(action.marginTop, action.text).toBe('0px');
    expect(action.height, action.text).toBe(actions[0].height);
    expect(action.top, action.text).toBe(actions[0].top);
    expect(action.right, action.text).toBeLessThanOrEqual(action.viewportWidth);
  }
});

test('settings sections separate headings from grouped blocks', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openSettingsSection(page, 'Безопасность');
  const block = page.locator('.settings-content .settings-block').first();
  await expect(block).toBeVisible();
  const geometry = await block.evaluate((element) => {
    const title = document.querySelector('.settings-content .settings-section-title');
    const titleRect = title.getBoundingClientRect();
    const blockRect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      gap: blockRect.top - titleRect.bottom,
      background: style.backgroundColor,
      border: style.borderTopWidth,
      padding: style.paddingTop,
    };
  });
  expect(geometry.gap).toBeGreaterThanOrEqual(12);
  expect(geometry.background).not.toBe('rgba(0, 0, 0, 0)');
  expect(geometry.border).toBe('1px');
  expect(geometry.padding).toBe('16px');
  await expect(page.locator('.settings-content .settings-block')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'Ключи доступа', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Двухфакторная защита', exact: true })).toBeVisible();
});

test('heading focused after a page reload stays without an outline until user input', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.id).toBeTruthy();
  await page.goto('/settings/about');
  const heading = page.locator('.settings-about .settings-section-title');
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS('outline-style', 'none');
  expect(await page.locator('html').getAttribute('data-user-interacted')).toBeNull();
  await page.keyboard.press('Tab');
  await expect(heading).not.toBeFocused();
  expect(await page.locator(':focus').evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe(
    'none',
  );
});

test('settings sections fit mobile viewport without horizontal overflow', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openSettingsSection(page, 'Аккаунт');

  for (const name of ['Аккаунт', 'Устройства и действия', 'Опасная зона']) {
    await showSection(page, name);
    const metrics = await page.evaluate(() => {
      const controls = [
        ...document.querySelectorAll(
          '.settings-content button, .settings-content input, .settings-content select, .settings-content summary, .settings-content a[href]',
        ),
      ].filter(
        (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
      );
      return {
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
        outside: controls
          .map((element) => ({
            text: (element.textContent || element.getAttribute('name') || element.tagName || '')
              .trim()
              .slice(0, 40),
            left: Math.round(element.getBoundingClientRect().left),
            right: Math.round(element.getBoundingClientRect().right),
          }))
          .filter((item) => item.left < -1 || item.right > innerWidth + 1),
      };
    });
    expect(metrics.pageWidth, name).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.outside, name).toEqual([]);
  }
});

test('settings keep one page heading, compact actions without stretching and readable contrast', async ({
  page,
  portfolio,
}) => {
  test.setTimeout(180000);
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await openSettingsSection(page, 'Аккаунт');
      for (const name of desktopSections) {
        await showSection(page, name);
        await expect(page.locator('.settings-page > .settings-top h1')).toHaveCount(1);
        await expect(page.locator('.settings-content h1')).toHaveCount(0);
        const buttons = await page.evaluate(() => {
          const content = document.querySelector('.settings-content');
          if (!content) return { width: 0, list: [] };
          const rect = content.getBoundingClientRect();
          const list = [...content.querySelectorAll('button')]
            .filter(
              (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
            )
            .map((element) => {
              const box = element.getBoundingClientRect();
              const style = getComputedStyle(element);
              return {
                text: (element.textContent || element.getAttribute('aria-label') || '').trim().slice(0, 48),
                width: box.width,
                height: box.height,
                overflowWrap: style.overflowWrap,
              };
            });
          return { width: rect.width, list };
        });
        expect(buttons.width, `${name} ${theme}`).toBeGreaterThan(200);
        for (const item of buttons.list) {
          expect(item.width, `${name} ${theme} ${viewport.width}: ${item.text}`).toBeLessThan(buttons.width - 8);
          expect(item.height, `${name} ${theme} ${viewport.width}: ${item.text}`).toBeGreaterThanOrEqual(32);
          expect(item.overflowWrap, `${name} ${theme}: ${item.text}`).not.toBe('anywhere');
        }
        const visibleButtons = page.locator('.settings-content button:visible');
        const count = await visibleButtons.count();
        for (let index = 0; index < count; index += 1) {
          const item = visibleButtons.nth(index);
          const label = ((await item.innerText()) || (await item.getAttribute('aria-label')) || '').trim();
          if (!label) continue;
          const ratio = await contrastOf(item);
          expect(ratio, `${name} ${theme} ${viewport.width}: ${label}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  }
});

test('dark danger zone reset keeps contrast and cancels safely at 390 and 1440', async ({ page, portfolio }) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/');
    await showSection(page, 'Опасная зона');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const reset = page.locator('.danger-card .danger-button').first();
    await expect(reset).toBeEnabled();
    expect(await contrastOf(reset), `${viewport.width}: сброс`).toBeGreaterThanOrEqual(4.5);
    await reset.hover();
    expect(await contrastOf(reset), `${viewport.width}: сброс при наведении`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
    await reset.click();
    await expect(page.getByRole('heading', { name: 'Подтвердите сброс данных', exact: true })).toBeFocused();
    const confirm = page.locator('.danger-confirm .danger-button');
    await expect(confirm).toBeEnabled();
    expect(await contrastOf(confirm), `${viewport.width}: подтверждение сброса`).toBeGreaterThanOrEqual(4.5);
    await confirm.hover();
    expect(await contrastOf(confirm), `${viewport.width}: подтверждение при наведении`).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Опасная зона', exact: true })).toBeVisible();
    await expect(reset).toBeFocused();
  }
});

test('goal and Telegram checkbox labels toggle only their field and meet target sizes', async ({
  page,
  portfolio,
}) => {
  expect(portfolio.account('Зарплатный')).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openSettingsSection(page, 'Помощь и знакомство');
  await button(page, 'Мастер настройки').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const start = dialog.getByRole('button', { name: /^(Настроить свои финансы|Начать заново)$/ });
  await start.click();
  await expect(dialog.getByRole('heading', { name: 'Что для вас важно?', exact: true })).toBeVisible();

  const goalLabels = dialog.locator('label.toggle');
  const goalInputs = goalLabels.locator('input[type=checkbox]');
  await expect(goalLabels.first()).toBeVisible();
  expect(await goalLabels.count()).toBeGreaterThanOrEqual(2);
  const firstGoal = await goalLabels.nth(0).boundingBox();
  const secondGoal = await goalLabels.nth(1).boundingBox();
  expect(firstGoal, 'подпись цели').not.toBeNull();
  expect(secondGoal, 'вторая подпись цели').not.toBeNull();
  expect(firstGoal.height, 'высота цели на телефоне').toBeGreaterThanOrEqual(44);
  const goalsBefore = await goalInputs.evaluateAll((inputs) => inputs.map((input) => input.checked));
  await goalLabels.nth(0).click({ position: { x: firstGoal.width - 12, y: firstGoal.height / 2 } });
  const goalsAfter = await goalInputs.evaluateAll((inputs) => inputs.map((input) => input.checked));
  expect(goalsAfter[0]).toBe(!goalsBefore[0]);
  expect(goalsAfter.slice(1)).toEqual(goalsBefore.slice(1));
  const gap = secondGoal.y - (firstGoal.y + firstGoal.height);
  expect(gap).toBeGreaterThan(2);
  await page.mouse.click(secondGoal.x + secondGoal.width / 2, firstGoal.y + firstGoal.height + gap / 2);
  expect(await goalInputs.evaluateAll((inputs) => inputs.map((input) => input.checked))).toEqual(goalsAfter);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
  await page.goto('/settings/account');
  await expect(sectionHeading(page, 'Аккаунт')).toBeVisible();
  await showSection(page, 'Telegram-уведомления');
  await expect(page.locator('.telegram-panel .tg-events').first()).toBeVisible();
  const tgChecks = page.locator('.telegram-panel .tg-events label.tg-check');
  const tgInputs = page.locator('.telegram-panel .tg-events input[type=checkbox]');
  await expect(tgChecks.first()).toBeVisible();
  const firstTg = await tgChecks.first().boundingBox();
  expect(firstTg, 'подпись Telegram').not.toBeNull();
  expect(firstTg.height, 'высота Telegram на телефоне').toBeGreaterThanOrEqual(44);
  const tgInputBox = await tgInputs.first().boundingBox();
  expect(tgInputBox).not.toBeNull();
  expect(tgInputBox.width, 'поле Telegram').toBeGreaterThanOrEqual(24);
  expect(tgInputBox.height, 'поле Telegram').toBeGreaterThanOrEqual(24);
  const tgBefore = await tgInputs.evaluateAll((inputs) => inputs.map((input) => input.checked));
  await tgChecks.first().click({ position: { x: firstTg.width - 12, y: firstTg.height / 2 } });
  const tgAfter = await tgInputs.evaluateAll((inputs) => inputs.map((input) => input.checked));
  expect(tgAfter[0]).toBe(!tgBefore[0]);
  expect(tgAfter.slice(1)).toEqual(tgBefore.slice(1));
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktopTg = await tgChecks.first().boundingBox();
  expect(desktopTg, 'подпись Telegram на компьютере').not.toBeNull();
  expect(desktopTg.height, 'высота Telegram на компьютере').toBeGreaterThanOrEqual(40);
});
