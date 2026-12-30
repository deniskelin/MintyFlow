import { removeInvitations } from './membership-notifications.js';
import { ConflictException, ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { tokenHash } from './access.js';
import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
const touched = new WeakMap<object, Set<string>>();
function touch(tx: Tx, id: string) {
  let set = touched.get(tx);
  if (!set) {
    set = new Set();
    touched.set(tx, set);
  }
  set.add(id);
}
export function touchedPortfolios(tx: Tx) {
  return [...(touched.get(tx) ?? [])].sort();
}
export function accessible(userId: string) {
  return {
    purgeAt: null,
    OR: [{ ownerId: userId }, { members: { some: { userId, user: { kind: 'USER' as const } } } }],
  };
}

export async function lock(tx: Tx, id: string) {
  const [portfolio] = await tx.$queryRaw<
    { ownerId: string; name: string; archived: boolean; purgeAt: Date | null }[]
  >`SELECT "ownerId",name,archived,"purgeAt" FROM "Portfolio" WHERE id=${id}::uuid FOR UPDATE`;
  touch(tx, id);
  return portfolio;
}

export async function permission(tx: Tx, portfolioId: string, userId: string) {
  // Изменение данных и смена роли проходят под одной блокировкой портфеля.
  const item = await lock(tx, portfolioId);
  if (!item || item.purgeAt) throw new NotFoundException();
  if (item.archived) throw new ForbiddenException();
  if (item.ownerId === userId) return 'OWNER' as const;
  const actor = await tx.user.findUnique({ where: { id: userId }, select: { kind: true } });
  if (!actor || actor.kind === 'DEMO') throw new NotFoundException();
  const member = await tx.membership.findUnique({ where: { portfolioId_userId: { portfolioId, userId } } });
  if (!member) throw new NotFoundException();
  return member.role;
}

export async function writable(tx: Tx, portfolioId: string, userId: string) {
  if ((await permission(tx, portfolioId, userId)) === 'VIEWER') throw new ForbiddenException();
  await recordActor(tx, userId);
}
export async function recordActor(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT set_config('mintyflow.actor',${userId},true)`;
}
export async function owner(tx: Tx, portfolioId: string, userId: string) {
  if ((await permission(tx, portfolioId, userId)) !== 'OWNER') throw new ForbiddenException();
}

export async function consumeInvitation(tx: Tx, userId: string, key: { token: string } | { invitationId: string }) {
  const invite = await tx.invitation.findFirst({
    where:
      'token' in key
        ? { tokenHash: tokenHash(key.token), OR: [{ recipientId: null }, { recipientId: userId }] }
        : { id: key.invitationId, recipientId: userId },
    select: { id: true, portfolioId: true, role: true },
  });
  if (!invite) throw new GoneException();
  const { portfolioId } = invite;
  const item = await lock(tx, portfolioId);
  const result = await tx.invitation.deleteMany({ where: { id: invite.id, expiresAt: { gt: new Date() } } });
  if (!item || item.purgeAt || item.archived || !result.count) throw new GoneException();
  await tx.notification.deleteMany({ where: { type: 'invitation', reason: invite.id } });
  return { ...invite, ownerId: item.ownerId };
}

export async function join(tx: Tx, userId: string, token: string | { invitationId: string }) {
  const actor = await tx.user.findUnique({ where: { id: userId }, select: { kind: true } });
  if (!actor || actor.kind === 'DEMO') throw new NotFoundException();
  const { portfolioId, role, ownerId } = await consumeInvitation(
    tx,
    userId,
    typeof token === 'string' ? { token } : token,
  );
  if (
    ownerId === userId ||
    (await tx.membership.findUnique({ where: { portfolioId_userId: { portfolioId, userId } } }))
  )
    throw new ConflictException();
  await removeInvitations(tx, { portfolioId, recipientId: userId });
  await tx.membership.create({ data: { portfolioId, userId, role, welcomePending: true } });
  await tx.user.update({ where: { id: userId }, data: { onboarded: true } });
  return { portfolioId };
}
