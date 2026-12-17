import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

function derive(password: string, nonce: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce,
        memory: 19456,
        passes: 2,
        parallelism: 1,
        tagLength: 32,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ['argon2id-v1', salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored?: string | null) {
  // Для неизвестного адреса выполняем такое же вычисление.
  const [version, salt, hash] = stored?.split('$') ?? [];
  const nonce = salt ? Buffer.from(salt, 'base64url') : randomBytes(16);
  const key = await derive(password, nonce);
  const expected = hash ? Buffer.from(hash, 'base64url') : Buffer.alloc(32);
  return expected.length === key.length && timingSafeEqual(key, expected) && version === 'argon2id-v1';
}
