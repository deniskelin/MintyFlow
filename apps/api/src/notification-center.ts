import { reschedule } from './telegram-snooze.js';
import { createHash } from 'node:crypto';
import {
  idSchema,
  notificationCategories,
  type notificationFilterSchema,
  notificationQuerySchema,
  notificationResultSchema,
  type NotificationCard,
  type NotificationCommand,
} from '@mintyflow/contracts';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from './generated/prisma/client.js';
import { cancelNotificationStages } from './notification-stage-queue.js';
import { cardGroups, dayMs, visibleCards } from './notification-cards.js';
import { localDate } from './timezone.js';

type Tx = Prisma.TransactionClient;
type Filter = z.infer<typeof notificationFilterSchema>;
const targetsSchema = z.array(z.object({ id: idSchema, version: z.int(), members: z.array(idSchema).optional() }));
type Target = z.infer<typeof targetsSchema>[number];

// Новые действия не должны попасть в уже показанную группу при переходе по курсору или массовой команде.
function snapshotScope(items: Target[] | undefined) {
  return items ? { id: { in: items.flatMap((item) => item.members ?? [item.id]) } } : {};
}
const inbox = (card: NotificationCard) => card.placement.kind === 'inbox';

const clearable = (card: NotificationCard) => !!card.readAt && card.status !== 'active';
function matches(card: NotificationCard, filter: Filter, timezone: string) {
  const { section = 'inbox', portfolioId, type, category, importance, read, requiresAction, from, to } = filter;
  if (
    (filter.accountId && card.accountId !== filter.accountId) ||
    (filter.payerId && card.payerId !== filter.payerId) ||
    (filter.clearable && !clearable(card)) ||
    (filter.search &&
      ![card.title, card.message, card.subscriptionReason, card.date].some((value) =>
        value?.toLowerCase().includes(filter.search!.toLowerCase()),
      )) ||
    (portfolioId && portfolioId !== card.portfolioId) ||
    (type && type !== card.type) ||
    (category && category !== notificationCategories[card.type]) ||
    (importance && importance !== card.importance) ||
    (read && read !== String(!!card.readAt)) ||
    (requiresAction && requiresAction !== String(card.requiresAction))
  )
    return false;
  if (from || to) {
    const date = localDate(new Date(card.updatedAt), timezone);
    if ((from && date < from) || (to && date > to)) return false;
  }
  switch (section) {
    case 'all':
      return true;
    case 'saved':
      return card.saved;
    case 'attention':
      return inbox(card) && card.requiresAction;
    case 'unread':
      return inbox(card) && !card.readAt;
    case 'archive':
    case 'snoozed':
    case 'inbox':
      return card.placement.kind === section;
  }
}

export function summary(cards: NotificationCard[]) {
  const unread = cards.filter((c) => inbox(c) && !c.readAt);
  return {
    unread: unread.length,
    important: unread.filter((c) => c.importance === 'important' || c.importance === 'critical').length,
    critical: unread.filter((c) => c.importance === 'critical').length,
    attention: cards.filter((c) => inbox(c) && c.requiresAction).length,
    version: createHash('sha256')
      .update(
        JSON.stringify(cards.map((c) => [c.id, c.version, c.actions, c.type === 'digest' ? c.message : null])),
      )
      .digest()
      .readUIntBE(0, 6),
  };
}

function filterKey(filter: Filter) {
  return filter.search ? createHash('sha256').update(JSON.stringify(filter)).digest('hex') : JSON.stringify(filter);
}
async function loadSnapshot(tx: Tx, userId: string, id: string, filter: Filter, now: Date) {
  if (!idSchema.safeParse(id).success) throw new BadRequestException();
  const snapshot = await tx.notificationSnapshot.findFirst({
    where: { id, userId, createdAt: { gt: new Date(now.getTime() - dayMs) } },
  });
  if (!snapshot) throw new NotFoundException();
  if (snapshot.filter !== filterKey(filter)) throw new BadRequestException();
  return targetsSchema.parse(snapshot.items);
}

export async function page(tx: Tx, userId: string, timezone: string, query: unknown, now: Date) {
  const { cursor, limit, ...filter } = notificationQuerySchema.parse(query);
  let snapshot = '';
  let offset = 0;
  let items: Target[] | undefined;
  if (cursor) {
    const [key, index, ...rest] = cursor.split('.');
    if (!key || !index || rest.length || !/^\d+$/.test(index)) throw new BadRequestException();
    snapshot = key;
    offset = Number(index);
    items = await loadSnapshot(tx, userId, key, filter, now);
    if (offset >= items.length) throw new BadRequestException();
  }
  const cards = (await cardGroups(tx, userId, now, snapshotScope(items))).filter(({ card }) =>
    matches(card, filter, timezone),
  );
  if (!items) {
    items = cards.map(({ card: { id, version }, members }) => ({
      id,
      version,
      ...(members.length > 1 && { members: members.map((m) => m.id) }),
    }));
    snapshot = (
      await tx.notificationSnapshot.create({
        data: { userId, filter: filterKey(filter), items },
        select: { id: true },
      })
    ).id;
  }
  const current = new Map(cards.map(({ card }) => [card.id, card]));
  const result: NotificationCard[] = [];
  while (offset < items.length && result.length < limit) {
    const target = items[offset++]!;
    const card = current.get(target.id);
    if (card && card.version === target.version) result.push(card);
  }
  return {
    snapshot,
    items: result,
    total: items.filter((target) => current.get(target.id)?.version === target.version).length,
    nextCursor: offset < items.length ? snapshot + '.' + offset : null,
  };
}

function changeFor(body: NotificationCommand, now: Date) {
  switch (body.command) {
    case 'clear':
      return { eligible: clearable, set: Prisma.empty };
    case 'read':
      return { eligible: (c: NotificationCard) => !c.readAt, set: Prisma.sql`"readAt"=${now}` };
    case 'unread':
      return { eligible: (c: NotificationCard) => !!c.readAt, set: Prisma.sql`"readAt"=NULL` };
    case 'save':
    case 'unsave': {
      const saved = body.command === 'save';
      return { eligible: (c: NotificationCard) => c.saved !== saved, set: Prisma.sql`saved=${saved}` };
    }
    case 'snooze': {
      const until = new Date(body.until);
      if (until <= now) throw new BadRequestException();
      return {
        eligible: (c: NotificationCard) =>
          c.actions.includes('snooze') &&
          (c.placement.kind !== 'snoozed' || Date.parse(c.placement.until) !== until.getTime()),
        set: Prisma.sql`placement='snoozed',"snoozedUntil"=${until}`,
      };
    }
    case 'restore':
      return {
        eligible: (c: NotificationCard) => !inbox(c) && (c.status === 'active' || c.status === 'informational'),
        set: Prisma.sql`placement='inbox',"snoozedUntil"=NULL`,
      };
    case 'archive':
      return {
        eligible: (c: NotificationCard) => c.placement.kind !== 'archive',
        set: Prisma.sql`placement='archive',"snoozedUntil"=NULL`,
      };
  }
}

export async function command(tx: Tx, userId: string, timezone: string, body: NotificationCommand, now: Date) {
  const { requestId, targets } = body;
  const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  // Сериализуем повторы из разных сеансов до проверки ключа запроса.
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR NO KEY UPDATE`;
  const previous = await tx.notificationCommand.findUnique({ where: { userId_requestId: { userId, requestId } } });
  if (previous) {
    if (previous.digest !== digest) throw new ConflictException();
    return notificationResultSchema.parse(previous.result);
  }
  const { eligible, set } = changeFor(body, now);
  const explicit = 'items' in targets;
  const items = explicit ? targets.items : await loadSnapshot(tx, userId, targets.snapshot, targets.filter, now);
  const single = explicit && items.length === 1;
  const cards = await cardGroups(tx, userId, now, explicit ? {} : snapshotScope(items));
  const current = new Map(cards.map((group) => [group.card.id, group]));
  const updates: { id: string; version: number }[] = [];
  const groups = new Map<string, string>();
  for (const { id, version } of items) {
    const group = current.get(id);
    if (!group && explicit) throw new NotFoundException();
    if (single && group?.card.version !== version) throw new ConflictException();
    if (
      !group ||
      group.card.version !== version ||
      !eligible(group.card) ||
      (!explicit && !matches(group.card, targets.filter, timezone))
    )
      continue;
    for (const member of group.members) {
      if (!eligible(member)) continue;
      updates.push({ id: member.id, version: member.version });
      groups.set(member.id, id);
    }
  }
  // Личные действия не меняют порядок событий и не продлевают срок хранения.
  const changedRows = updates.length
    ? body.command === 'clear'
      ? await tx.$queryRaw<{ id: string }[]>`
 DELETE FROM "Notification" n USING jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS t(id uuid,version int)
 WHERE n.id=t.id AND n."userId"=${userId}::uuid AND n.version=t.version AND n.status<>'active' AND n."readAt" IS NOT NULL RETURNING n.id`
      : await tx.$queryRaw<{ id: string }[]>`
 UPDATE "Notification" n SET ${set}, version=n.version+1
 FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS t(id uuid,version int)
 WHERE n.id=t.id AND n."userId"=${userId}::uuid AND n.version=t.version RETURNING n.id
 `
    : [];
  const changed = new Set(changedRows.map((row) => groups.get(row.id))).size;
  if (changed && (body.command === 'read' || body.command === 'archive'))
    await cancelNotificationStages(
      tx,
      userId,
      changedRows.map((r) => r.id),
    );
  if (changed && (body.command === 'snooze' || body.command === 'restore' || body.command === 'archive'))
    await reschedule(
      tx,
      userId,
      changedRows.map((r) => r.id),
      body.command === 'snooze',
    );
  if (single && changedRows.length !== updates.length) throw new ConflictException();
  const result = {
    changed,
    skipped: items.length - changed,
    summary: summary(await visibleCards(tx, userId, now)),
  };
  await tx.notificationCommand.create({ data: { userId, requestId, digest, result } });
  return result;
}
