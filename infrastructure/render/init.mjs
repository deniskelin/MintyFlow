import { Buffer } from 'node:buffer';
import { hkdfSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Database } from './dist/database.js';
import { hashPassword } from './dist/password.js';

const { DEMO_SECRET: secret, DEMO_ADMIN_PASSWORD: password, APP_ORIGIN: origin } = process.env;
if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error('Expected HTTPS origin');
if (!secret || secret.length < 32) throw Error('Expected a persistent random secret of at least 32 characters');
for (const purpose of ['TOTP', 'PIN']) {
  const key = hkdfSync('sha256', secret, 'MintyFlow Render demo', purpose, 32);
  writeFileSync(process.env[purpose + '_KEY_FILE'], Buffer.from(key), { mode: 0o600, flag: 'wx' });
}

// Закрываем первичную регистрацию до запуска HTTP, в том числе при одновременных деплоях.
const db = new Database();
try {
  await db.$transaction(async (tx) => {
    const [state] = await tx.$queryRaw`SELECT initialized FROM "Installation" WHERE id = 1 FOR UPDATE`;
    if (state.initialized) return;
    if (!password || [...password].length < 15 || [...password].length > 128 || password === secret)
      throw Error('Set a separate DEMO_ADMIN_PASSWORD (15–128 characters) for the first deployment');
    await tx.user.create({
      data: { email: 'admin@example.test', isAdmin: true, passwordHash: await hashPassword(password) },
    });
    await tx.installation.update({ where: { id: 1 }, data: { initialized: true, registrationOpen: false } });
  });
} finally {
  await db.$disconnect();
}
