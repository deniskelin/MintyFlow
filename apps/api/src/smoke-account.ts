import { readFileSync } from 'node:fs';
import { clearedDeviceTrust } from './access.js';
import { Database } from './database.js';
import { hashPassword } from './password.js';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || process.argv.length !== 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('Укажите один корректный адрес электронной почты для изолированной учётной записи.');
  }
  const password = readFileSync(0, 'utf8').trim();
  if ([...password].length < 15 || [...password].length > 128) {
    throw new Error('Пароль передайте через stdin; длина должна быть от 15 до 128 символов.');
  }
  const passwordHash = await hashPassword(password);
  const db = new Database();
  try {
    await db.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email },
        select: {
          id: true,
          isAdmin: true,
          _count: { select: { owned: true, memberships: true } },
        },
      });
      if (existing) {
        if (existing.isAdmin) {
          throw new Error('Нельзя использовать для smoke-проверки учётную запись администратора.');
        }
        if (existing._count.owned > 0 || existing._count.memberships > 0) {
          throw new Error('Учётная запись уже содержит портфели; укажите отдельный изолированный адрес.');
        }
        await tx.session.deleteMany({ where: { userId: existing.id } });
        await tx.device.updateMany({ where: { userId: existing.id }, data: clearedDeviceTrust() });
        await tx.backupCode.deleteMany({ where: { userId: existing.id } });
        await tx.passkey.deleteMany({ where: { userId: existing.id } });
        await tx.passwordReset.deleteMany({ where: { userId: existing.id } });
        await tx.user.update({
          where: { id: existing.id },
          data: {
            passwordHash,
            totpSecret: null,
            lastTotpStep: null,
            selection: [],
            intro: {},
            onboarded: false,
          },
        });
        console.log(
          'Изолированная учётная запись обновлена: пароль заменён, сессии, Passkeys и второй фактор очищены.',
        );
        return;
      }
      await tx.user.create({
        data: { email, passwordHash, isAdmin: false },
      });
      console.log('Изолированная учётная запись создана без прав администратора и без второго фактора.');
    });
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
