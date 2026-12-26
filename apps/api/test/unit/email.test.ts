import { expect, test, vi } from 'vitest';
import { deliver, smtp } from '../../src/email.js';
import type { Database } from '../../src/database.js';

test('SMTP remains optional and refuses incomplete credentials', () => {
  expect(smtp({})).toBeNull();
  expect(smtp({ SMTP_HOST: 'mail', SMTP_FROM: 'a@example.org', SMTP_USER: 'a' })).toBeNull();
});
test('checks current membership and subscription before sending a minimal message', async () => {
  const send = vi.fn();
  const receipt = { createMany: vi.fn().mockResolvedValue({ count: 1 }), deleteMany: vi.fn() };
  const settings = { address: 'a@example.org', user: { email: 'a@example.org' } };
  const findFirst = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ name: 'Семья' });
  const db = {
    emailReceipt: receipt,
    emailAlerts: { findFirst: () => Promise.resolve(settings) },
    portfolio: { findFirst },
  } as unknown as Database;
  const run = () => deliver(db, send, 'user', 'portfolio', 'overdue', '2026-12-26');
  await run();
  expect(send).not.toHaveBeenCalled();
  expect(findFirst).toHaveBeenCalledWith({
    where: {
      id: 'portfolio',
      purgeAt: null,
      archived: false,
      OR: [{ ownerId: 'user' }, { members: { some: { userId: 'user' } } }],
    },
    select: { name: true },
  });
  expect(receipt.deleteMany).toHaveBeenCalledOnce();
  await run();
  expect(send).toHaveBeenCalledWith('a@example.org', 'Просрочен платёж · «Семья»');
  settings.user.email = 'changed@example.org';
  await run();
  receipt.createMany.mockResolvedValue({ count: 0 });
  await run();
  expect(send).toHaveBeenCalledOnce();
});
vi.mock('../../src/access.js', () => ({ AuthGuard: class {}, Access: class {} }));
vi.mock('../../src/telegram-delivery.js', () => ({}));

const mailer = vi.hoisted(() => ({ sendMail: vi.fn(), create: vi.fn() }));
vi.mock('nodemailer', () => ({
  createTransport: (options: unknown) => {
    mailer.create(options);
    return mailer;
  },
}));
test('requires TLS and only sends to one address', async () => {
  const config = { SMTP_HOST: 'mail.example.org', SMTP_FROM: 'alerts@example.org' };
  const send = smtp(config)!;
  expect(mailer.create).toHaveBeenCalledWith(expect.objectContaining({ secure: true, requireTLS: true }));
  await send('a@example.org', 'Скоро платёж · «Семья»');
  expect(mailer.sendMail).toHaveBeenCalledWith({
    from: config.SMTP_FROM,
    to: { name: '', address: 'a@example.org' },
    subject: 'MintyFlow',
    text: 'Скоро платёж · «Семья»',
  });
  await expect(send('a@example.org,b@example.org', 'test')).rejects.toThrow();
  expect(mailer.sendMail).toHaveBeenCalledOnce();
  smtp({ ...config, SMTP_PORT: '587' });
  expect(mailer.create).toHaveBeenLastCalledWith(expect.objectContaining({ secure: false, requireTLS: true }));
});
