import { randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { Database } from '../../src/database.js';
import { emailChangeService } from '../../src/email-change.js';
import type { EmailTransport } from '../../src/email-transport.js';

function codeFrom(text: string) {
  const match = /\d{8}/.exec(text);
  if (!match) throw new Error('Код не найден');
  return match[0];
}

test('смена почты отправляет код на новый адрес и подтверждает владение', async () => {
  const db = new Database();
  const now = new Date('2026-12-30T10:00:00.000Z');
  const oldEmail = randomUUID() + '@example.test';
  const newEmail = randomUUID() + '@example.test';
  const send = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const service = emailChangeService(db, send, () => now);
  const { id: userId } = await db.user.create({
    data: {
      email: oldEmail,
      emailBinding: { create: { verifiedId: randomUUID(), verifiedAt: now } },
    },
  });
  try {
    expect(await service.request(userId, '  ' + newEmail.toUpperCase() + ' ')).toEqual({
      status: 'accepted',
      email: newEmail,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toBe(newEmail);
    expect(send.mock.calls[0]![1]).toContain('смены почты MintyFlow');
    const code = codeFrom(send.mock.calls[0]![1]);
    const pending = await db.emailChange.findUniqueOrThrow({ where: { userId } });
    expect(pending).toMatchObject({ email: newEmail, attempts: 0 });
    expect(pending.hash).not.toContain(code);
    expect(await service.request(userId, 'other-' + newEmail)).toBe('rateLimited');
    expect(await service.confirm(userId, '00000000')).toBe('invalid');
    expect((await db.emailChange.findUniqueOrThrow({ where: { userId } })).attempts).toBe(1);
    expect(await service.confirm(userId, code)).toMatchObject({
      user: { id: userId, email: newEmail },
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).email).toBe(newEmail);
    expect(await db.emailBinding.findUnique({ where: { userId } })).toBeNull();
    expect(await db.emailChange.findUnique({ where: { userId } })).toBeNull();
    expect(
      await db.auditEvent.findFirstOrThrow({ where: { actorId: userId, action: 'account.email' } }),
    ).toMatchObject({ category: 'security', targetUserId: userId, result: 'SUCCESS' });
    expect(await db.notification.count({ where: { userId, type: 'emailChanged' } })).toBe(1);
  } finally {
    await db.auditEvent.deleteMany({ where: { actorId: userId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});

test('смена почты отклоняет занятый адрес, истёкший и исчерпанный код', async () => {
  const db = new Database();
  let now = new Date('2026-12-30T10:00:00.000Z');
  const firstEmail = randomUUID() + '@example.test';
  const secondEmail = randomUUID() + '@example.test';
  const newEmail = randomUUID() + '@example.test';
  const send = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const service = emailChangeService(db, send, () => now);
  const { id: userId } = await db.user.create({ data: { email: firstEmail } });
  const { id: otherId } = await db.user.create({ data: { email: secondEmail } });
  const { id: telegramId } = await db.user.create({ data: { email: null } });
  try {
    expect(await emailChangeService(db, null).request(userId, newEmail)).toBe('unavailable');
    expect(await service.request(telegramId, newEmail)).toBe('noEmail');
    expect(await service.request(userId, firstEmail)).toBe('unchanged');
    expect(await service.request(userId, secondEmail)).toBe('taken');
    expect(await service.request(userId, 'not-an-email')).toBe('invalid');
    expect(await service.request(userId, newEmail)).toMatchObject({ status: 'accepted' });
    const expiredCode = codeFrom(send.mock.calls[0]![1]);
    now = new Date(now.getTime() + 600_000);
    expect(await service.confirm(userId, expiredCode)).toBe('invalid');
    expect(await db.emailChange.findUnique({ where: { userId } })).toBeNull();

    now = new Date(now.getTime() + 60_000);
    send.mockClear();
    expect(await service.request(userId, newEmail)).toMatchObject({ status: 'accepted' });
    const exhaustedCode = codeFrom(send.mock.calls[0]![1]);
    for (let i = 0; i < 5; i++) expect(await service.confirm(userId, '00000000')).toBe('invalid');
    expect(await db.emailChange.findUnique({ where: { userId } })).toBeNull();
    expect(await service.confirm(userId, exhaustedCode)).toBe('invalid');

    now = new Date(now.getTime() + 60_000);
    send.mockClear();
    expect(await service.request(userId, newEmail)).toMatchObject({ status: 'accepted' });
    const takenCode = codeFrom(send.mock.calls[0]![1]);
    await db.user.update({ where: { id: otherId }, data: { email: newEmail } });
    expect(await service.confirm(userId, takenCode)).toBe('taken');
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).email).toBe(firstEmail);
    expect(await db.emailChange.findUnique({ where: { userId } })).toBeNull();
  } finally {
    await db.auditEvent.deleteMany({ where: { actorId: userId } });
    await db.user.deleteMany({ where: { id: { in: [userId, otherId, telegramId] } } });
    await db.$disconnect();
  }
});

test('смена почты не оставляет запрос после отказа отправки и принимает код после неопределённого результата', async () => {
  const db = new Database();
  const now = new Date('2026-12-30T10:00:00.000Z');
  const email = randomUUID() + '@example.test';
  const newEmail = randomUUID() + '@example.test';
  const send = vi.fn<EmailTransport>().mockResolvedValueOnce('temporary').mockResolvedValueOnce('unknown');
  const service = emailChangeService(db, send, () => now);
  const { id: userId } = await db.user.create({ data: { email } });
  try {
    expect(await service.request(userId, newEmail)).toEqual({ status: 'failed', email: newEmail });
    expect(await db.emailChange.findUnique({ where: { userId } })).toBeNull();
    expect(await service.request(userId, newEmail)).toEqual({ status: 'unknown', email: newEmail });
    const code = codeFrom(send.mock.calls[1]![1]);
    expect(await service.confirm(userId, code)).toMatchObject({ user: { email: newEmail } });
  } finally {
    await db.auditEvent.deleteMany({ where: { actorId: userId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});

test('одновременное подтверждение кода применяет смену почты один раз', async () => {
  const db = new Database();
  const now = new Date('2026-12-30T10:00:00.000Z');
  const email = randomUUID() + '@example.test';
  const newEmail = randomUUID() + '@example.test';
  const send = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const service = emailChangeService(db, send, () => now);
  const { id: userId } = await db.user.create({ data: { email } });
  try {
    expect(await service.request(userId, newEmail)).toMatchObject({ status: 'accepted' });
    const code = codeFrom(send.mock.calls[0]![1]);
    const results = await Promise.all([service.confirm(userId, code), service.confirm(userId, code)]);
    expect(results.filter((result) => typeof result !== 'string')).toHaveLength(1);
    expect(results.filter((result) => result === 'invalid')).toHaveLength(1);
    expect(await db.auditEvent.count({ where: { actorId: userId, action: 'account.email' } })).toBe(1);
  } finally {
    await db.auditEvent.deleteMany({ where: { actorId: userId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
