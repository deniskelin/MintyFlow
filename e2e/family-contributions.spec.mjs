import { BASE_URL, money, uniqueEmail, uniquePassword } from './config.mjs';
import {
  addAccount,
  addTransfer,
  apiPost,
  button,
  confirmTransfer,
  createPortfolio,
  expect,
  openPortfolioAccounts,
  selectPortfolio,
  test,
} from './fixtures.mjs';

test('family contributions show monthly agreement, planned transfer and confirmation', async ({
  page,
  user,
  portfolio,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  const personal = await createPortfolio(user.api, { name: 'Личные взносы' });
  const personalAccount = await addAccount(user.api, personal.id, {
    name: 'Личный счёт',
    base: 'DEBIT',
    opening: '2026-12-01',
    balance: '100000',
  });
  const familyAccount = portfolio.account('Зарплатный');
  const transfer = await addTransfer(user.api, {
    date: '2026-12-10',
    amount: '30000',
    transfer: 'TRANSFER',
    from: personalAccount.id,
    to: familyAccount.id,
    done: false,
  });

  await page.goto('/');
  await openPortfolioAccounts(page);
  await page.locator('#tab-budget').click();
  await expect(page.locator('#portfolio-family-heading')).toBeVisible();
  const toc = page.locator('.portfolio-toc');
  await toc.getByRole('link', { name: 'Семейные взносы', exact: true }).click();
  await expect(page.locator('#portfolio-family-heading')).toBeFocused();
  const family = page.locator('.family');
  await expect(family.locator('.family-toolbar .month-field .period-trigger')).toContainText('Декабрь 2026');
  await family.getByRole('button', { name: 'Добавить договорённость', exact: true }).click();
  const pledgeForm = family.locator('.family-pledge-form');
  await expect(pledgeForm).toBeVisible();
  await pledgeForm.getByLabel('Участник').selectOption(user.id);
  await pledgeForm.getByLabel('Обещано, ₽').fill('30000');
  await pledgeForm.getByLabel('Согласованный срок').fill('2026-12-25');
  await pledgeForm.getByRole('button', { name: 'Сохранить договорённость', exact: true }).click();
  await expect(family).toContainText('Договорённость сохранена.');
  await expect(pledgeForm).toHaveCount(0);
  const row = family.locator('.family-table tbody tr').filter({ hasText: user.email });
  await expect(row.locator('td').nth(0)).toHaveText('30 000 ₽');
  await expect(row.locator('td').nth(1)).toHaveText('0 ₽');
  await expect(row.locator('td').nth(2)).toHaveText('30 000 ₽');
  await expect(row.locator('td').nth(5)).toHaveText('30 000 ₽');
  await expect(family.locator('.family-totals')).toContainText('Обещано без плана перевода');

  const linkCard = family.locator('.family-link-card').filter({ hasText: user.email });
  await linkCard.getByRole('button', { name: /Привязать зачисление/ }).click();
  const linkForm = linkCard.locator('.family-link-form');
  await expect(linkForm).toBeVisible();
  await linkForm.getByLabel('Зачисление').selectOption({ index: 1 });
  await linkForm.getByRole('button', { name: 'Привязать', exact: true }).click();
  await expect(family).toContainText('Зачисление привязано.');
  await expect(linkForm).toHaveCount(0);
  await expect(row.locator('td').nth(1)).toHaveText('0 ₽');
  await expect(row.locator('td').nth(4)).toHaveText('30 000 ₽');
  await expect(row.locator('td').nth(5)).toHaveText('—');

  await confirmTransfer(user.api, transfer.group, {
    date: '2026-12-10',
    amount: '10000',
    remainder: 'KEEP',
  });
  await page.reload();
  await openPortfolioAccounts(page);
  await page.locator('#tab-budget').click();
  const loaded = page.locator('.family');
  await expect(
    loaded.locator('.family-table tbody tr').filter({ hasText: user.email }).locator('td').nth(1),
  ).toHaveText('10 000 ₽');
  const updatedRow = loaded.locator('.family-table tbody tr').filter({ hasText: user.email });
  await expect(updatedRow.locator('td').nth(2)).toHaveText('20 000 ₽');
  await expect(updatedRow.locator('td').nth(4)).toHaveText('20 000 ₽');

  const links = loaded.locator('.family-link-list li');
  await expect(links).toHaveCount(1);
  await expect(links).toContainText('10 000 ₽');
  await links.getByRole('button', { name: /Отвязать/ }).click();
  await expect(loaded).toContainText('Зачисление отвязано.');
  await expect(updatedRow.locator('td').nth(1)).toHaveText('0 ₽');
  await expect(updatedRow.locator('td').nth(5)).toHaveText('30 000 ₽');

  await page.setViewportSize({ width: 320, height: 568 });
  await loaded.getByRole('button', { name: 'Добавить договорённость', exact: true }).click();
  await expect(loaded.locator('.family-pledge-form')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await button(page, 'Отмена').click();
});

test('viewer sees family contributions without edit actions', async ({ page, browser, user, portfolio }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await apiPost(user.api, `/api/portfolios/${portfolio.id}/family-contributions/pledges`, {
    month: '2026-12',
    participantId: user.id,
    promisedAmount: money('30000'),
    dueDate: '2026-12-25',
  });
  const invite = await apiPost(user.api, `/api/portfolios/${portfolio.id}/invitations`, { role: 'VIEWER' });
  const viewer = await browser.newPage();
  try {
    await viewer.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
    await viewer.goto(BASE_URL + '/#invite=' + invite.token);
    await viewer.getByRole('button', { name: 'Регистрация по приглашению' }).click();
    await viewer.locator('input[name=email]').fill(uniqueEmail('viewer-family'));
    await viewer.locator('input[name=password]').fill(uniquePassword());
    await viewer.getByRole('button', { name: 'Создать аккаунт и принять приглашение' }).click();
    await selectPortfolio(viewer, 'Семья');
    await openPortfolioAccounts(viewer);
    await viewer.locator('#tab-budget').click();
    const family = viewer.locator('.family');
    await expect(family.locator('#portfolio-family-heading')).toBeVisible();
    await expect(family.locator('.family-table')).toContainText('30 000 ₽');
    await expect(family.getByRole('button', { name: 'Добавить договорённость', exact: true })).toHaveCount(0);
    await expect(
      family.getByRole('button', {
        name: /Изменить договорённость|Удалить договорённость|Привязать зачисление|Отвязать/,
      }),
    ).toHaveCount(0);
    await expect(family.locator('.family-pledge-form')).toHaveCount(0);
  } finally {
    await viewer.close();
  }
});
