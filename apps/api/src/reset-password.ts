import { randomBytes } from 'node:crypto';
import { Database } from './database.js';
import { tokenHash } from './access.js';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || process.argv.length !== 3) throw new Error('Укажите адрес электронной почты.');
  const db = new Database();
  try {
    const user = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw new Error('Аккаунт не найден.');
    const token = randomBytes(32).toString('base64url');
    const data = { tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 900_000) };
    await db.passwordReset.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...data },
      update: data,
    });
    console.log('Код действует 15 минут. Передайте его владельцу аккаунта по защищённому каналу.');
    console.log(token);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
