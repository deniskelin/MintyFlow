import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { measure } from '../docs/ux-audit/measure.mjs';
import { apiGet, button, expect, test } from './fixtures.mjs';

const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
for (const width of [390, 1440]) {
  test('Сводки, порядок доставки, профиль и отпуск ' + width, async ({ page, user, portfolio }) => {
    await page.setViewportSize({ width, height: 844 });
    const path = '/api/notification-settings';
    let schedule = {};
    const sent = [];
    let emulateSchedule;
    // В базе этой ветки API ещё не возвращает расписание. Версии, конфликты и правила обрабатывает сервер.
    await page.route('**/api/notification-settings*', async (route) => {
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const json = await response.json();
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON();
        emulateSchedule ??= !json.schedule;
        sent.push(body);
        schedule = { ...schedule, ...body.schedule };
      }
      if (emulateSchedule && !json.schedule && Object.keys(schedule).length) json.schedule = schedule;
      await route.fulfill({ response, json });
    });
    await page.goto('/settings/notifications');
    const panel = page.locator('.notify');
    const open = async (text) => {
      const summary = panel.locator('summary').filter({ hasText: text });
      await summary.click();
      return summary.locator('..');
    };
    const save = button(panel, 'Сохранить');
    const profiles = await open('Профили уведомлений');
    const choice = profiles.getByLabel('Выберите профиль');
    for (const id of ['recommended', 'minimal', 'financialControl', 'family', 'maximum']) {
      await choice.selectOption(id);
      await expect(button(profiles, 'Применить к черновику')).toBeVisible();
      await expect(save).toBeDisabled();
    }
    await choice.selectOption('dailyDigest');
    await expect(profiles.getByText(/Добавится ежедневная/)).toBeVisible();
    await expect(save).toBeDisabled();
    await button(profiles, 'Применить к черновику').click();
    await save.click();
    await expect(panel.getByText('Настройки сохранены')).toBeVisible();
    expect(sent[0].schedule.profile).toBe('dailyDigest');
    expect(sent[0].changes.length).toBeGreaterThan(1);
    expect(
      sent[0].changes.every(
        ({ scope, values }) => !scope.channel || (scope.channel === 'center' && scope.type && values.mode),
      ),
    ).toBeTruthy();
    const digest = await open('Сводки и группировка');
    await digest.getByLabel('Каждый день', { exact: true }).uncheck();
    await digest.getByLabel('Каждую неделю', { exact: true }).check();
    await digest.getByLabel('День недели').selectOption('7');
    await digest.getByLabel('Каждый месяц', { exact: true }).check();
    await digest.getByLabel('Число месяца').selectOption('31');
    const monthly = digest.getByRole('group', { name: 'Каждый месяц', exact: true });
    await monthly.getByLabel('Семья').check();
    await monthly.getByLabel('Цели').check();
    await monthly.getByLabel('Центр').uncheck();
    await expect(save).toBeDisabled();
    await monthly.getByLabel('Центр').check();
    await monthly.getByLabel('Push').check();
    await monthly.getByLabel('Отдельная сводка').check();
    await digest.getByLabel('Объединять похожие').check();
    const delivery = await open('Порядок доставки');
    await delivery.getByLabel('Отправлять по очереди').check();
    const steps = delivery.getByRole('combobox', { name: 'Канал', exact: true });
    await steps.nth(1).selectOption('email');
    await expect(steps.last()).toHaveValue('push');
    await steps.last().selectOption('email');
    const delay = delivery.getByLabel('Минут от события').last();
    await delay.fill('10');
    await expect(save).toBeDisabled();
    await delay.fill('30');
    await delivery.getByLabel('Условие').last().selectOption('importanceIncreased');
    const quiet = await open('Выход из тихих часов');
    await quiet.getByLabel('После тихих часов').selectOption('digest');
    await quiet.getByLabel('Разрешить критические').check();
    await quiet.getByLabel('Режим отпуска').check();
    await open('Оставить во время отпуска');
    await quiet.getByLabel('Скорые платежи', { exact: true }).check();
    const news = await open('Новости и рекомендации');
    await news.getByLabel('Плановые работы').check();
    expect((await page.evaluate(measure)).overflowX).toBe(0);
    await page.evaluate(readFileSync(axe, 'utf8'));
    expect(
      await panel.evaluate(async (node) =>
        (
          await globalThis.axe.run(node, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
          })
        ).violations.map((v) => v.id),
      ),
    ).toEqual([]);
    const { version } = await apiGet(user.api, path);
    expect(
      (
        await user.api.patch(path, { data: { version, changes: [{ scope: {}, values: { historyDays: 365 } }] } })
      ).ok(),
    ).toBeTruthy();
    await save.click();
    await button(panel, 'Обновить с сохранением ввода').click();
    await expect(panel.getByLabel('Хранить историю, дней')).toHaveValue('365');
    await expect(delay).toHaveValue('30');
    await save.click();
    await expect(panel.getByText('Настройки сохранены')).toBeVisible();
    expect(sent[1]).toMatchObject({
      changes: [],
      version: version + 1,
      schedule: {
        profile: 'custom',
        quietExit: 'digest',
        allowCriticalDuringQuiet: true,
        grouping: { enabled: true, windowMinutes: 15 },
        vacation: { allowedTypes: ['upcoming'] },
        subscriptions: { maintenance: true, changes: false, features: false, recommendations: false },
        digests: [
          { frequency: 'weekly', day: 7 },
          {
            frequency: 'monthly',
            day: 31,
            portfolioIds: [portfolio.id],
            channels: ['center', 'push'],
            sections: ['today', 'risks', 'goals'],
            skipEmpty: true,
            splitByPortfolio: true,
          },
        ],
        delivery: {
          mode: 'sequential',
          stages: [
            { channel: 'center', delayMinutes: 0 },
            { channel: 'push', delayMinutes: 10 },
            { channel: 'email', delayMinutes: 30, condition: 'importanceIncreased' },
          ],
        },
      },
    });
    await page.reload();
    const restored = await open('Выход из тихих часов');
    await expect(restored.getByLabel('Режим отпуска')).toBeChecked();
    await restored.getByLabel('Режим отпуска').uncheck();
    await page.context().setOffline(true);
    await expect(panel).toBeHidden();
    await page.context().setOffline(false);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(panel.getByText('Настройки сохранены')).toBeVisible();
    expect(sent[2].schedule).toEqual({ vacation: null });
  });
}
