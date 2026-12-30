import { expect, test, vi } from 'vitest';
import {
  emailChannel,
  type EmailDecision,
  type EmailJob,
  type EmailStore,
  type EmailTransaction,
} from '../../src/email.js';
import { smtp, type EmailTransport } from '../../src/email-transport.js';

const address = 'a@example.org';
const job: EmailJob = {
  userId: 'user',
  bindingId: 'binding',
  deliveryId: 'delivery',
  portfolioId: 'portfolio',
  type: 'overdue',
};

function setup() {
  const now = new Date('2026-12-29T20:59:00Z');
  const rule: EmailDecision = { authorized: true, current: true, mode: 'immediate', values: {} };
  const receipts = new Map<string, string>();
  const tx: EmailTransaction = {
    active: true,
    address,
    timezone: 'Europe/Moscow',
    state: { verified: { address, id: job.bindingId }, pending: null, requestedAt: null, testedAt: null },
    save(state) {
      tx.state = state;
      return Promise.resolve();
    },
    resolve: () => Promise.resolve(rule),
    reserve({ deliveryId, userId, portfolioId, type }, day) {
      const key = JSON.stringify([userId, portfolioId, type, day]);
      if (receipts.has(deliveryId) || [...receipts.values()].includes(key)) return Promise.resolve(false);
      receipts.set(deliveryId, key);
      return Promise.resolve(true);
    },
  };
  const store: EmailStore = {
    locked(userId, run) {
      expect(userId).toBe(job.userId);
      return run(tx);
    },
    release(id) {
      receipts.delete(id);
      return Promise.resolve();
    },
  };
  const send = vi.fn<EmailTransport>().mockResolvedValue('accepted');
  const channel = emailChannel(store, send, () => new Date(now));
  const code = () => send.mock.calls.at(-1)?.[1].match(/\d{8}/)?.[0] ?? '';
  return {
    tx,
    rule,
    send,
    store,
    channel,
    code,
    advance: (ms = 60000) => {
      now.setTime(now.getTime() + ms);
    },
  };
}

test('binds a single use code to the current address and limits requests and tests', async () => {
  const { channel, code, advance, send, tx } = setup();
  await channel.disable('user');
  expect(await channel.test('user')).toBe('unverified');
  expect(await channel.request('user')).toBe('accepted');
  expect(await channel.request('user')).toBe('rateLimited');
  const challenge = code();
  expect(challenge).toHaveLength(8);
  expect(tx.state.pending?.hash).not.toBe(challenge);
  expect(await channel.confirm('user', challenge)).toBe(true);
  expect(await channel.confirm('user', challenge)).toBe(false);
  expect(await channel.status('user')).toEqual({ available: true, verified: true });
  expect(await channel.deliver(job)).toBe('cancelled');
  expect(await channel.test('user')).toBe('accepted');
  expect(send).toHaveBeenLastCalledWith(address, 'Проверка почтовых уведомлений MintyFlow.');
  expect(await channel.test('user')).toBe('rateLimited');
  advance();
  expect(await channel.test('user')).toBe('accepted');
});

test('rejects expired, exhausted and stale challenges', async () => {
  const { channel, code, advance, tx } = setup();
  await channel.request('user');
  advance(600000);
  expect(await channel.confirm('user', code())).toBe(false);
  await channel.request('user');
  for (let i = 0; i < 5; i++) expect(await channel.confirm('user', '00000000')).toBe(false);
  expect(await channel.confirm('user', code())).toBe(false);
  advance();
  await channel.request('user');
  tx.address = 'new@example.org';
  expect(await channel.confirm('user', code())).toBe(false);
  expect(await channel.test('user')).toBe('unverified');
});

test('allows disconnect without a configured service and clears pending verification', async () => {
  const { store, channel, code, send } = setup();
  await channel.request('user');
  const off = emailChannel(store, null);
  expect(await off.request('user')).toBe('unavailable');
  expect(await off.test('user')).toBe('unavailable');
  expect(await off.deliver(job)).toBe('unavailable');
  await off.disable('user');
  expect(await channel.confirm('user', code())).toBe(false);
  expect(await channel.deliver(job)).toBe('cancelled');
  expect(send).toHaveBeenCalledOnce();
});

test('checks current source, permissions, matrix, active account and address before reserving', async () => {
  const { rule, tx, channel, send } = setup();
  rule.authorized = false;
  expect(await channel.deliver(job)).toBe('cancelled');
  rule.authorized = true;
  rule.current = false;
  expect(await channel.deliver(job)).toBe('cancelled');
  rule.current = true;
  rule.mode = 'off';
  expect(await channel.deliver(job)).toBe('cancelled');
  rule.mode = 'immediate';
  tx.active = false;
  expect(await channel.deliver(job)).toBe('cancelled');
  tx.active = true;
  tx.address = 'new@example.org';
  expect(await channel.deliver(job)).toBe('cancelled');
  expect(send).not.toHaveBeenCalled();
});

test('limits by local day, portfolio and type while deduplicating delivery across days', async () => {
  const { channel, send, advance, rule } = setup();
  const next = { ...job, deliveryId: 'next' };
  expect(await Promise.all([channel.deliver(job), channel.deliver(next)])).toEqual(['accepted', 'duplicate']);
  expect(send).toHaveBeenCalledWith(address, 'В MintyFlow есть важное уведомление');
  expect(await channel.deliver({ ...job, portfolioId: 'other', deliveryId: 'other' })).toBe('accepted');
  expect(await channel.deliver({ ...job, type: 'credit', deliveryId: 'credit' })).toBe('accepted');
  advance();
  rule.values = { privacy: 'detailed', details: ['amount', 'portfolio'] };
  expect(await channel.deliver(job)).toBe('duplicate');
  expect(await channel.deliver(next)).toBe('accepted');
  expect(send).toHaveBeenLastCalledWith(address, 'MintyFlow · Просрочен платёж');
});

test.each(['unknown', 'permanent'] as const)(
  'only releases explicit temporary refusal, retains %s on restart',
  async (outcome) => {
    const { store, send, channel } = setup();
    send.mockResolvedValueOnce('temporary');
    if (outcome === 'unknown') send.mockRejectedValueOnce(new Error('timeout'));
    else send.mockResolvedValueOnce(outcome);
    expect(await channel.deliver(job)).toBe('temporary');
    expect(await channel.deliver(job)).toBe(outcome);
    expect(await emailChannel(store, send).deliver(job)).toBe('duplicate');
    expect(send).toHaveBeenCalledTimes(2);
  },
);

const mailer = vi.hoisted(() => ({ sendMail: vi.fn(), create: vi.fn() }));
vi.mock('nodemailer', () => ({
  createTransport(options: unknown) {
    mailer.create(options);
    return mailer;
  },
}));

test('requires TLS, validates a single mailbox and reports only safe outcomes', async () => {
  const config = { SMTP_HOST: 'mail.example.org', SMTP_FROM: 'alerts@example.org' };
  expect(smtp({})).toBeNull();
  expect(smtp({ ...config, SMTP_USER: 'a' })).toBeNull();
  expect(smtp({ ...config, SMTP_PORT: '65536' })).toBeNull();
  const send = smtp(config);
  if (!send) throw new Error('SMTP');
  expect(mailer.create).toHaveBeenCalledWith(expect.objectContaining({ secure: true, requireTLS: true }));
  expect(await send('a@example.org,b@example.org', 'test')).toBe('permanent');
  expect(await send('a@example.org\r\nBcc: b@example.org', 'test')).toBe('permanent');
  expect(await send(address, 'test')).toBe('accepted');
  expect(mailer.sendMail).toHaveBeenCalledOnce();
  expect(mailer.sendMail).toHaveBeenCalledWith({
    from: config.SMTP_FROM,
    to: { name: '', address },
    subject: 'MintyFlow',
    text: 'test',
  });
  for (const responseCode of [450, 550, undefined])
    mailer.sendMail.mockRejectedValueOnce(Object.assign(new Error(), { responseCode }));
  expect(await send(address, 'test')).toBe('temporary');
  expect(await send(address, 'test')).toBe('permanent');
  expect(await send(address, 'test')).toBe('unknown');
  smtp({ ...config, SMTP_PORT: '587' });
  expect(mailer.create).toHaveBeenLastCalledWith(expect.objectContaining({ secure: false, requireTLS: true }));
});
