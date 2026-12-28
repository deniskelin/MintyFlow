import { addOperation, apiPost, confirmOperation, goToSection, expect, test } from './fixtures.mjs';
import { measure } from '../docs/ux-audit/measure.mjs';
for (const width of [390, 1440]) {
  test('insights and filtered journal ' + width, async ({ page, user, portfolio }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    const accountId = portfolio.account('Зарплатный').id;
    const categoryId = portfolio.category('Продукты').id;
    await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/envelopes', {
      categoryId,
      month: '2026-12',
      amount: '300000',
    });
    for (const [name, category, date, amount] of [
      ['Покупка', 'Продукты', '2026-12-10', '2000'],
      ['Саженцы', 'Дача', '2026-12-09', '900'],
      ['Грунт', 'Дача', '2026-11-29', '100'],
    ]) {
      const op = await addOperation(user.api, portfolio.id, {
        name,
        categoryId: portfolio.category(category).id,
        kind: 'EXPENSE',
        date,
        amount,
        accountId,
        done: false,
      });
      await confirmOperation(user.api, portfolio.id, op.id, { date, amount, accountId });
    }
    await page.goto('/');
    await goToSection(page, 'Главная');
    const risk = page.locator('[data-alert="pace"] .notice-text');
    const pace =
      /Продукты.*расходы 2\s000 ₽.*бюджет 3\s000 ₽.*при таком темпе к 31\.12\.2026.*5\s166,67 ₽.*резерв закончится 18\.12\.2026/;
    await expect(risk).toHaveAccessibleName(pace);
    const guide = page.locator('.expense-guide');
    await expect(guide).toHaveAccessibleName(/₽ в день.*₽ за неделю.*до конца расчёта/);
    await guide.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('Делим «Можно потратить»');
    await page.keyboard.press('Escape');
    await expect(guide).toBeFocused();
    await expect(page.locator('.expense-insights button')).toHaveAccessibleName(
      /Дача.*900 ₽.*больше на 800 ₽.*за предыдущие дни/,
    );
    const metrics = await page.evaluate(measure);
    console.log(width, metrics.overflowX, metrics.effectiveSmall24);
    expect(metrics.overflowX).toBe(0);
    await risk.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('row', { name: /Покупка/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Саженцы/ })).toHaveCount(0);
    await goToSection(page, 'Аналитика');
    const report = page.locator('.expense-insights');
    await expect(report).toContainText('в среднем за месяц');
    expect((await page.evaluate(measure)).overflowX).toBe(0);
    await expect(report.getByRole('button', { name: pace })).toBeVisible();
    await report.getByRole('button', { name: /^за предыдущие дни.*Дача/ }).press('Enter');
    await expect(page.getByRole('row', { name: /Грунт/ })).toBeVisible();
    await goToSection(page, 'Главная');
    await page.locator('[data-alert="pace"] .notice-later').click();
    await expect(risk).toHaveCount(0);
    await expect(page.locator('.expense-insights')).toContainText('Дача');
  });
}
