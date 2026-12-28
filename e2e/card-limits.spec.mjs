import { addAccount, addTransfer, apiPost, button, expect, openPortfolioAccounts, test } from './fixtures.mjs';

test('optional limits widget and personal card template keep counters on the original card', async ({
  page,
  user,
  portfolio,
}) => {
  const card = portfolio.account('Кредитка 1');
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/credit/${card.id}`, {
    revision: card.creditRevision,
    planning: 'ONLY',
    mode: 'EACH',
    start: card.opening,
    eligible: ['WITHDRAW'],
    cap: '10000000',
    reset: '2026-12-12',
    used: '5000000',
    interestLimit: 'LINKED',
  });
  await addAccount(user.api, portfolio.id, { name: 'Вторая карта', base: 'CREDIT', limit: '20000' });
  await page.goto('/');
  const widget = page.locator('.home .card-summary');
  await expect(widget).toHaveCount(0);
  await button(page, 'Настроить главную').click();
  await page.getByLabel('Лимиты снятия по картам').check();
  await button(page.locator('dialog'), 'Закрыть').last().click();
  await expect(widget).toContainText('50 000 ₽ · 1 из 2');
  await openPortfolioAccounts(page);
  await page.locator('#tab-credits').click();
  await expect(page.locator('.cards tfoot')).toContainText('50 000 ₽ · 1 из 2');
  const target = page.locator('.cards article').filter({ hasText: 'Вторая карта' });
  await expect(target.locator('.card-allowance')).toHaveCount(0);
  await page.getByText('Мои шаблоны карт', { exact: true }).click();
  await page.getByLabel('Название нового шаблона').fill('Льготная');
  await button(page, 'Сохранить условия').click();
  await target.getByText('Мои шаблоны карт').click();
  await target.getByLabel('Шаблон карты').selectOption({ label: 'Льготная' });
  await button(target, 'Применить условия').click();
  await expect(target).toContainText('Снято без процентов 0 из 100 000 ₽');
  await expect(target).toContainText('Снято без комиссии 0 из 100 000 ₽');
  await expect(page.locator('.cards tfoot')).toContainText('70 000 ₽');
});

test('card separates actual and planned withdrawals, shows both allowances and opens repayment', async ({
  page,
  portfolio,
  user,
}) => {
  const card = portfolio.account('Кредитка 1');
  const today = '2026-12-12';
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/credit/${card.id}`, {
    revision: card.creditRevision,
    planning: 'ONLY',
    mode: 'EACH',
    start: card.opening,
    eligible: ['WITHDRAW', 'PURCHASE'],
    cap: '4000000',
    period: 'MONTH',
    applies: ['WITHDRAW'],
    interestLimit: {
      start: card.opening,
      days: 30,
      cycle: 30,
      period: 'YEAR',
      cap: '10000000',
      applies: ['WITHDRAW'],
      reset: today,
      used: '5000000',
    },
  });
  await addTransfer(user.api, {
    date: today,
    amount: '30000',
    transfer: 'WITHDRAW',
    from: card.id,
    to: portfolio.account('Зарплатный').id,
    done: false,
  });
  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-credits').click();
  const cards = page.locator('.sheet.cards');
  const interest = cards.getByRole('group', { name: 'Без процентов', exact: true });
  await expect(interest).toContainText('Снято без процентов 50 000 из 100 000 ₽');
  await expect(interest).toContainText('Запланировано 30 000 ₽');
  await expect(interest).toContainText('Останется после снятий 20 000 ₽');
  await expect(interest).toContainText('Обновление 01.01.');
  await expect(cards.getByRole('group', { name: 'Без комиссии', exact: true })).toContainText(
    'Останется после снятий 10 000 ₽',
  );
  await expect(cards).toContainText('Обязательный минимум');
  await expect(cards).toContainText('Для сохранения льготы');
  await expect(cards).toContainText('Дефицит');
  await cards.getByRole('button', { name: 'Перейти к погашению' }).click();
  await expect(page.locator('dialog select[name=to]')).toHaveValue(card.id);
});
