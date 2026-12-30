import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { E2E_PROJECT } from './config.mjs';
import { button, expect, fill, openSettingsSection, test } from './fixtures.mjs';

function resetToken(email) {
  let output;
  const custom = process.env.MINTYFLOW_RESET_TOKEN_COMMAND;
  if (custom) {
    if (!/^[A-Za-z0-9@._+-]+$/.test(email)) throw new Error('Unexpected e2e email');
    const result = spawnSync(custom.replaceAll('{email}', email), {
      shell: true,
      encoding: 'utf8',
      env: process.env,
    });
    if (result.error || result.status !== 0) {
      throw new Error('Reset token command failed: ' + (result.error?.message || result.stderr || result.status));
    }
    output = result.stdout;
  } else {
    output = execFileSync(
      'docker',
      [
        'compose',
        '-p',
        E2E_PROJECT,
        '-f',
        'compose.yaml',
        '-f',
        'infrastructure/compose/compose.test.yaml',
        '-f',
        'infrastructure/compose/compose.e2e.yaml',
        'exec',
        '-T',
        'api',
        'node',
        'apps/api/dist/reset-password.js',
        email,
      ],
      { encoding: 'utf8' },
    );
  }
  const token = output.match(/[A-Za-z0-9_-]{43}/)?.[0];
  if (!token) throw new Error('Reset token not found in CLI output');
  return token;
}

function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const normalized = secret.toUpperCase().replace(/=+$/, '');
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const char of normalized) {
    const value = alphabet.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 30000);
  const message = Buffer.alloc(8);
  message.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  message.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', Buffer.from(bytes)).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const code = ((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}

test('password login, validation errors and password reset through the UI', async ({
  browser,
  user,
  monitorCsp,
}) => {
  const context = await browser.newContext();
  await monitorCsp(context);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();
    await page.locator('input[name=email]').fill(user.email);
    await page.locator('input[name=password]').fill('wrong-password');
    await button(page, 'Войти').click();
    await expect(page.getByRole('alert')).toHaveText('Неверная почта или пароль.');

    await page.locator('input[name=password]').fill(user.password);
    await button(page, 'Войти').click();
    await expect(page.getByRole('button', { name: `${user.email} — Настройки` })).toBeVisible();
    await page.getByRole('button', { name: /— Настройки$/ }).click();
    await expect(page).toHaveURL('/settings/account');
    await page.locator('.settings-account').getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Вход в MintyFlow', exact: true })).toBeVisible();

    await button(page, 'Сбросить пароль').click();
    const token = resetToken(user.email);
    const newPassword = 'new-synthetic-password-2026';
    await page.locator('input[name=token]').fill(token);
    await page.locator('input[name=newPassword]').fill(newPassword);
    await page.locator('input[name=repeat]').fill(newPassword + 'x');
    await button(page, 'Сбросить пароль').click();
    await expect(page.getByRole('alert')).toHaveText('Пароли не совпадают.');

    await page.locator('input[name=repeat]').fill(newPassword);
    await button(page, 'Сбросить пароль').click();
    await expect(page.getByRole('status')).toContainText('Пароль изменён');
    await page.locator('input[name=email]').fill(user.email);
    await page.locator('input[name=password]').fill(user.password);
    await button(page, 'Войти').click();
    await expect(page.getByRole('alert')).toHaveText('Неверная почта или пароль.');
    await page.locator('input[name=password]').fill(newPassword);
    await button(page, 'Войти').click();
    await expect(page.getByRole('button', { name: `${user.email} — Настройки` })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('TOTP enrollment, backup code login and disabling two-factor auth through the UI', async ({ page, user }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  await openSettingsSection(page, 'Безопасность');
  await button(page, 'Подключить приложение').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  const secret = await page.locator('.secret').innerText();
  await page.locator('input[name=code]').fill(totp(secret.trim()));
  await button(page, 'Подтвердить код').click();
  await expect(page.locator('.codes li')).toHaveCount(10);
  const codes = await page.locator('.codes li').allInnerTexts();
  expect(codes).toHaveLength(10);
  await button(page, 'Я сохранил коды').click();
  await expect(page.locator('.security')).toContainText('Осталось резервных кодов · 10');
  await button(page, 'Назад').click();
  await expect(page).toHaveURL('/settings');
  await page.getByRole('link', { name: 'Мой аккаунт', exact: true }).click();
  await page.locator('.settings-account').getByRole('button', { name: 'Выйти', exact: true }).click();

  await page.locator('input[name=email]').fill(user.email);
  await page.locator('input[name=password]').fill(user.password);
  await button(page, 'Войти').click();
  await expect(page.locator('input[name=code]')).toBeVisible();
  await page.locator('input[name=code]').fill('000000');
  await page.locator('input[name=code]').press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Код недействителен или уже использован. Попробуйте новый.');
  await page.locator('input[name=code]').fill(codes[0]);
  await button(page, 'Войти').click();
  await expect(page.getByRole('button', { name: `${user.email} — Настройки` })).toBeVisible();

  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  await openSettingsSection(page, 'Безопасность');
  await button(page, 'Отключить второй фактор').click();
  await fill(page, 'password', user.password);
  await page.locator('input[name=code]').fill(codes[1]);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('status')).toContainText('Второй фактор отключён');
});

test('passkey can be added and removed through security settings', async ({ page, context, user }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto('/');
  await page.getByRole('button', { name: /— Настройки$/ }).click();
  await expect(page).toHaveURL('/settings/account');
  await openSettingsSection(page, 'Безопасность');
  await button(page, 'Добавить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('status')).toContainText('Ключ добавлен');
  await expect(page.locator('.key')).toContainText('Создан:');
  await button(page, 'Переименовать').click();
  await fill(page, 'label', 'Ключ iPad');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('status')).toContainText('Название ключа сохранено');
  await expect(page.locator('.key')).toContainText('Ключ iPad');
  await button(page, 'Добавить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('alert')).toContainText('Ключ уже добавлен');
  await button(page, 'Назад').click();
  await button(page, 'Удалить ключ').click();
  await fill(page, 'password', user.password);
  await button(page, 'Подтвердить').click();
  await expect(page.getByRole('status')).toContainText('Ключ удалён');
  await expect(button(page, 'Удалить ключ')).toHaveCount(0);
});
