import { ConflictException, ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { tokenHash } from './access.js';
import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
const touched = new WeakMap<object, Set<string>>();
export function touch(tx: Tx, ...ids: string[]) {
  let set = touched.get(tx);
  if (!set) {
    set = new Set();
    touched.set(tx, set);
  }
  for (const id of ids) set.add(id);
}
export function touchedPortfolios(tx: Tx) {
  return [...(touched.get(tx) ?? [])].sort();
}
export function accessible(userId: string) {
  return { purgeAt: null, OR: [{ ownerId: userId }, { members: { some: { userId } } }] };
}

export async function lock(tx: Tx, id: string) {
  const [portfolio] = await tx.$queryRaw<
    { ownerId: string; name: string; archived: boolean; purgeAt: Date | null }[]
  >`SELECT "ownerId",name,archived,"purgeAt" FROM "Portfolio" WHERE id=${id}::uuid FOR UPDATE`;
  return portfolio;
}

export async function permission(tx: Tx, portfolioId: string, userId: string) {
  // Изменение данных и смена роли проходят под одной блокировкой портфеля.
  const item = await lock(tx, portfolioId);
  if (!item || item.purgeAt) throw new NotFoundException();
  if (item.archived) throw new ForbiddenException();
  if (item?.ownerId === userId) return 'OWNER' as const;
  const member = await tx.membership.findUnique({ where: { portfolioId_userId: { portfolioId, userId } } });
  if (!member) throw new NotFoundException();
  return member.role;
}

export async function writable(tx: Tx, portfolioId: string, userId: string) {
  if ((await permission(tx, portfolioId, userId)) === 'VIEWER') throw new ForbiddenException();
  await recordActor(tx, userId);
  touch(tx, portfolioId);
}
export async function recordActor(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT set_config('mintyflow.actor',${userId},true)`;
}
export async function owner(tx: Tx, portfolioId: string, userId: string) {
  if ((await permission(tx, portfolioId, userId)) !== 'OWNER') throw new ForbiddenException();
}

export async function join(tx: Tx, userId: string, token: string) {
  const hash = tokenHash(token);
  const invite = await tx.invitation.findUnique({ where: { tokenHash: hash } });
  if (!invite) throw new GoneException();
  const { portfolioId, role } = invite;
  const item = await lock(tx, portfolioId);
  const result = await tx.invitation.deleteMany({ where: { tokenHash: hash, expiresAt: { gt: new Date() } } });
  if (!item || item.purgeAt || item.archived || !result.count) throw new GoneException();
  if (
    item.ownerId === userId ||
    (await tx.membership.findUnique({ where: { portfolioId_userId: { portfolioId, userId } } }))
  )
    throw new ConflictException();
  await tx.membership.create({ data: { portfolioId, userId, role } });
  await tx.user.update({ where: { id: userId }, data: { onboarded: true } });
  return { portfolioId };
}
