import { randomUUID } from 'node:crypto';
import {
  createInvitedUser,
  test,
  expect,
  apiGet,
  apiPost,
  createPortfolio,
  addAccount,
  addOperation,
  button,
} from './fixtures.mjs';

test('Системный отчёт виден в личном центре один раз и открывает настройки данных', async ({ page, user }) => {
  const event = { id: randomUUID(), type: 'syncConflict', userId: user.id };
  await apiPost(user.api, '/api/system-notifications', event);
  await apiPost(user.api, '/api/system-notifications', event);
  const feed = () => apiGet(user.api, '/api/notifications?category=system&type=syncConflict');
  expect((await feed()).total).toBe(1);
  await page.goto('/notifications');
  const card = page.getByRole('article', { name: 'Конфликт синхронизации' });
  await expect(card).toBeVisible();
  await card.locator('button[id^="inbox-"]').click();
  await expect(page).toHaveURL(/settings\/data/);
  await apiPost(user.api, '/api/system-notifications', { ...event, type: 'syncRestored' });
  expect((await feed()).total).toBe(0);
});

test('Собственные операции появляются после сохранения личного выбора', async ({ page, user }) => {
  const api = user.api;
  const p = await createPortfolio(api);
  const a = await addAccount(api, p.id, { name: 'Карта', balance: '10000' });
  const create = (name) =>
    addOperation(api, p.id, {
      name,
      accountId: a.id,
      amount: '50',
      kind: 'EXPENSE',
      date: '2027-03-01',
      done: false,
    });
  const feed = () => apiGet(api, '/api/notifications?category=activity&type=operationCreated');
  await create('Первая');
  expect((await feed()).total).toBe(0);
  await page.goto('/settings/notifications');
  const panel = page.locator('.notify');
  await panel.getByText('Действия участников и безопасность', { exact: true }).click();
  await panel.getByLabel('Показывать мои изменения операций и бюджета').check();
  const response = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/notification-settings'),
  );
  await button(panel, 'Сохранить').click();
  expect((await response).ok()).toBe(true);
  await create('Вторая');
  expect((await feed()).total).toBe(1);
  await page.goto('/notifications');
  await expect(page.getByRole('article', { name: 'Операция создана' })).toBeVisible();
});

test('Владелец открывает участников из карточки принятого приглашения', async ({ page, user, portfolio }) => {
  const { token } = await apiPost(user.api, '/api/portfolios/' + portfolio.id + '/invitations', { role: 'VIEWER' });
  const guest = await createInvitedUser('joined');
  try {
    await apiPost(guest.api, '/api/portfolios/accept', { token });
  } finally {
    await guest.api.dispose();
  }
  await page.goto('/notifications');
  const card = page.getByRole('article', { name: 'Приглашение принято' });
  await expect(card).toBeVisible();
  await card.locator('button[id^="inbox-"]').click();
  await expect(page).toHaveURL(new RegExp('/accounts/' + portfolio.id + '$'));
  const member = page.getByRole('dialog').getByText(guest.email, { exact: true });
  await expect(member).toBeVisible();
  const feed = await apiGet(user.api, '/api/notifications?type=invitationAccepted');
  expect(feed.items).toHaveLength(1);
  await page.goto('/notifications#card=' + feed.items[0].id);
  await expect(page).toHaveURL(new RegExp('/accounts/' + portfolio.id + '$'));
  await expect(member).toBeVisible();
});
