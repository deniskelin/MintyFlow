import { expireTrust } from '../../src/activity-trust.js';
import { afterAll, expect, test } from 'vitest';
import { Database } from '../../src/database.js';
import { forgetPortfolio } from '../../src/membership-notifications.js';
import { notifyParticipants } from '../../src/participant-notifications.js';
import { visibleCards } from '../../src/notification-cards.js';
import { join, lock } from '../../src/portfolio-access.js';
import { writePortfolio } from '../../src/portfolio-write.js';
import { auditSecurity, notifySecurity } from '../../src/security-notifications.js';

const db = new Database();
const users: string[] = [];
const portfolios: string[] = [];
async function user(isAdmin = false) {
  const { id } = await db.user.create({ data: { isAdmin } });
  users.push(id);
  return id;
}
afterAll(async () => {
  await db.portfolio.deleteMany({ where: { id: { in: portfolios } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

test('Обязательный вход и смена защиты адресованы владельцу, повтор и откат безопасны', async () => {
  const userId = await user(),
    admin = await user(true);
  await db.notificationSettings.create({
    data: { userId, preferences: [{ scope: { channel: 'center' }, values: { enabled: false } }] },
  });
  const where = { userId: { in: [userId, admin] } };
  await db.$transaction(async (tx) => {
    const input = {
      category: 'auth',
      action: 'auth.login',
      targetUserId: userId,
      actorId: userId,
      metadata: { name: 'private-marker' },
    };
    await auditSecurity(tx, { ...input, result: 'FAILED' });
    const id = await auditSecurity(tx, input);
    expect(await tx.notification.count({ where })).toBe(1);
    await notifySecurity(tx, userId, id, 'newLogin');
    await auditSecurity(tx, { ...input, action: 'admin.user.unlink_telegram', actorId: admin });
    await auditSecurity(tx, { ...input, action: 'auth.logout' });
  });
  await expect(
    db.$transaction(async (tx) => {
      await auditSecurity(tx, { category: 'security', action: 'security.totp.enable', targetUserId: userId });
      throw new Error('rollback');
    }),
  ).rejects.toThrow('rollback');
  const cards = await db.notification.findMany({ where, include: { events: true } });
  expect(cards.map((c) => c.type).sort()).toEqual(['newLogin', 'telegramChanged']);
  for (const card of cards) {
    expect(card).toMatchObject({
      userId,
      portfolioId: null,
      reason: null,
      remaining: null,
      status: 'informational',
    });
    expect(card.events).toHaveLength(1);
    expect(JSON.stringify(card)).not.toContain('private-marker');
  }

  await db.user.delete({ where: { id: userId } });
  expect(await db.notification.count({ where })).toBe(0);
  expect(await db.notificationEvent.count({ where: { notificationId: { in: cards.map((c) => c.id) } } })).toBe(0);
  expect(await db.notificationSettings.count({ where: { userId } })).toBe(0);
});

test('Действия участников учитывают членство, отзыв, блокировку, повторы и собственные действия', async () => {
  const ownerId = await user(),
    actorId = await user(),
    viewer = await user(),
    admin = await user(true),
    blocked = await user();
  await db.user.update({ where: { id: blocked }, data: { status: 'BLOCKED' } });
  const { id: portfolioId } = await db.portfolio.create({
    data: {
      ownerId,
      name: 'private-marker',
      color: '#123456',
      members: {
        create: [
          { userId: viewer, role: 'VIEWER' },
          { userId: blocked, role: 'VIEWER' },
        ],
      },
    },
  });
  portfolios.push(portfolioId);
  const { id: invitationId } = await db.invitation.create({
    data: {
      tokenHash: actorId,
      portfolioId,
      recipientId: actorId,
      role: 'MANAGER',
      expiresAt: new Date(Date.now() + 60000),
    },
  });

  const event = { category: 'sharing', action: 'invitation.accept', metadata: { name: 'private-marker' } };
  await writePortfolio({
    db,
    actorId,
    mutate: async (tx, write) => {
      await join(tx, actorId, { invitationId });
      write.declareAudit(event);
    },
  });
  const where = { portfolioId };
  const cards = await db.notification.findMany({ where, include: { events: true } });
  expect(cards).toHaveLength(2);
  expect(await visibleCards(db, viewer, new Date())).toMatchObject([{ type: 'memberJoined', portfolioId }]);
  expect(await visibleCards(db, admin, new Date())).toEqual([]);
  expect(cards).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ userId: ownerId, type: 'invitationAccepted' }),
      expect.objectContaining({ userId: viewer, type: 'memberJoined' }),
    ]),
  );
  expect(JSON.stringify(cards)).not.toContain('private-marker');
  expect(cards.some((c) => c.userId === admin)).toBe(false);
  await db.$transaction(async (tx) => {
    await lock(tx, portfolioId);
    await tx.membership.delete({ where: { portfolioId_userId: { portfolioId, userId: viewer } } });
    await forgetPortfolio(tx, portfolioId, viewer);
    const operation = { category: 'operations', action: 'operation.confirm' };
    const id = await auditSecurity(tx, { ...operation, actorId, portfolioIds: [portfolioId] });
    for (let i = 0; i < 2; i++) await notifyParticipants(tx, id, actorId, [portfolioId], operation);
  });
  const remaining = await db.notification.findMany({ where, include: { events: true } });
  expect(remaining.map((c) => c.type).sort()).toEqual(['invitationAccepted', 'operationConfirmed']);
  for (const card of remaining) {
    expect(card).toMatchObject({ userId: ownerId, operationId: null, remaining: null, accountId: null });
    expect(card.events).toHaveLength(1);
  }
});

test('События сеансов, доверия и сброса не содержат данных устройства или администратора', async () => {
  const userId = await user(),
    admin = await user(true);
  const changes = [
    ['security.device.trust', 'deviceTrusted'],
    ['security.device.update', 'deviceUpdated'],
    ['security.device.revoke', 'deviceRevoked'],
    ['admin.user.revoke_sessions', 'sessionEnded'],
    ['admin.user.password_reset', 'passwordResetRequested'],
    ['admin.user.role', 'adminAction'],
    ['account.reset', 'dataReset'],
  ] as const;
  await db.$transaction(async (tx) => {
    for (const [action] of changes) {
      await auditSecurity(tx, {
        category: 'security',
        action,
        actorId: action.startsWith('admin.') ? admin : userId,
        targetUserId: userId,
        metadata: { deviceName: 'private-marker' },
      });
    }
    await auditSecurity(
      tx,
      { category: 'security', action: 'security.passkey.remove', targetUserId: userId },
      false,
    );
  });
  const cards = await db.notification.findMany({
    where: { userId: { in: [userId, admin] } },
    include: { events: true },
  });
  expect(cards.map((c) => c.type).sort()).toEqual(changes.map(([, type]) => type).sort());
  expect(cards.every((c) => c.userId === userId && c.portfolioId === null && c.events.length === 1)).toBe(true);
  expect(JSON.stringify(cards)).not.toContain('private-marker');
  expect(JSON.stringify(cards)).not.toContain(admin);
});

test('Архив, восстановление и бюджет относятся только к изменённому портфелю', async () => {
  const ownerId = await user(),
    viewer = await user();
  const { id: portfolioId } = await db.portfolio.create({
    data: {
      ownerId,
      name: 'private-marker',
      color: '#123456',
      members: { create: { userId: viewer, role: 'VIEWER' } },
    },
  });
  portfolios.push(portfolioId);
  for (const action of ['portfolio.archive', 'portfolio.restore', 'envelope.update']) {
    await writePortfolio({
      db,
      actorId: ownerId,
      mutate: async (tx, write) => {
        await lock(tx, portfolioId);
        if (action.startsWith('portfolio.'))
          await tx.portfolio.update({
            where: { id: portfolioId },
            data: { archived: action === 'portfolio.archive' },
          });
        write.declareAudit({ category: 'portfolio', action, entityId: portfolioId });
      },
    });
  }
  const cards = await db.notification.findMany({ where: { portfolioId } });
  expect(cards.map((c) => c.type).sort()).toEqual(['budgetChanged', 'portfolioArchived', 'portfolioRestored']);
  expect(cards.every((c) => c.userId === viewer)).toBe(true);
});
test('Истечение доверия не повторяется при гонке и очистке истории', async () => {
  const userId = await user();
  const now = new Date();
  await db.device.create({ data: { userId, clientHash: userId, trustedUntil: now } });
  await Promise.all([expireTrust(db, now), expireTrust(db, now)]);
  expect(await visibleCards(db, userId, now)).toMatchObject([{ type: 'trustExpired' }]);
  await db.notification.deleteMany({ where: { userId } });
  await expireTrust(db, now);
  expect(await visibleCards(db, userId, now)).toEqual([]);
});

test('Собственные, важные и адресные изменения выбираются раздельно для каждого участника', async () => {
  const ownerId = await user(),
    addressed = await user(),
    important = await user();
  const { id: portfolioId } = await db.portfolio.create({
    data: {
      ownerId,
      name: 'Дом',
      color: '#123456',
      members: { create: [addressed, important].map((userId) => ({ userId, role: 'MANAGER' })) },
    },
  });
  portfolios.push(portfolioId);
  for (const [userId, values] of [
    [ownerId, { includeOwn: true }],
    [addressed, { activityScope: 'affected' }],
    [important, { activityScope: 'important' }],
  ] as const) {
    await db.notificationSettings.create({
      data: { userId, preferences: [{ scope: { category: 'activity' }, values }] },
    });
  }
  for (const event of [
    { action: 'envelope.update' },
    { action: 'operation.payer', metadata: { payerId: addressed } },
    { action: 'operation.payer', metadata: { payerId: ownerId } },
  ]) {
    await writePortfolio({
      db,
      actorId: ownerId,
      mutate: async (tx, write) => {
        await lock(tx, portfolioId);
        write.declareAudit({ ...event, category: 'operations' });
      },
    });
  }
  expect(await visibleCards(db, ownerId, new Date())).toHaveLength(3);
  expect(await visibleCards(db, addressed, new Date())).toMatchObject([{ type: 'assignmentChanged' }]);
  expect(await visibleCards(db, important, new Date())).toHaveLength(2);
  await db.membership.delete({ where: { portfolioId_userId: { portfolioId, userId: addressed } } });
  expect(await visibleCards(db, addressed, new Date())).toEqual([]);
});
