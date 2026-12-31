import { createHash } from 'node:crypto';
import type { NotificationCard } from '@mintyflow/contracts';
import { z } from 'zod';
import type { Prisma } from './generated/prisma/client.js';
import type { DigestChange } from './notification-digest.js';
import { readDigestGroups } from './notification-digest-store.js';

export type CardGroup = { card: NotificationCard; members: NotificationCard[] };
const importStats = z.object({ count: z.int().positive() });

function combine(members: NotificationCard[], highlights: DigestChange[]): NotificationCard {
  const latest = members[members.length - 1]!;
  const critical = highlights.filter((h) => h.importance === 'critical').length;
  const important = highlights.length - critical;
  const parts = [latest.message, 'Действий: ' + members.length];
  if (critical) parts.push('Критические: ' + critical);
  if (important) parts.push('Важные: ' + important);
  // Версия группы зависит и от состава, и от личных изменений каждой записи.
  const version = createHash('sha256')
    .update(JSON.stringify(members.map((m) => [m.id, m.version])))
    .digest()
    .readUIntBE(0, 6);
  return {
    ...latest,
    id: members[0]!.id,
    version,
    message: parts.join(' · '),
    importance: critical ? 'critical' : important ? 'important' : latest.importance,
    readAt: members.every((m) => m.readAt) ? latest.readAt : null,
    saved: members.some((m) => m.saved),
  };
}

export async function groupCards(
  tx: Prisma.TransactionClient,
  userId: string,
  cards: NotificationCard[],
  auditIds: Map<string, bigint>,
): Promise<CardGroup[]> {
  const singles = new Map(cards.map((card) => [card.id, { card, members: [card] }]));
  if (!auditIds.size) return [...singles.values()];
  const audits = await tx.auditEvent.findMany({
    where: { id: { in: [...auditIds.values()] } },
    select: { id: true, actorId: true, action: true, metadata: true },
  });
  const byId = new Map(audits.map((a) => [a.id, a]));
  const changes: DigestChange[] = [];
  for (const [id, auditId] of auditIds) {
    const audit = byId.get(auditId);
    const card = singles.get(id)?.card;
    if (!card?.portfolioId || !audit?.actorId) continue;
    const change = {
      id,
      portfolioId: card.portfolioId,
      actorId: audit.actorId,
      type: card.type + ':' + card.placement.kind,
      importance: card.importance,
      at: new Date(card.updatedAt),
    };
    if (audit.action === 'operations.import') {
      // Обмен записывает весь импорт одним действием, отдельным от ручного ввода.
      const stats = importStats.safeParse(audit.metadata);
      card.message += ' · Импорт' + (stats.success ? ' · Операций: ' + stats.data.count : '');
      changes.push({ ...change, importId: String(auditId) });
    } else changes.push(change);
  }
  const combined: CardGroup[] = [];
  for (const { events, highlights } of await readDigestGroups(tx, userId, changes)) {
    if (events.length < 2) continue;
    const members = events.map(({ id }) => singles.get(id)!.card);
    for (const { id } of events) singles.delete(id);
    combined.push({ card: combine(members, highlights), members });
  }
  return [...singles.values(), ...combined].sort(
    ({ card: a }, { card: b }) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
  );
}
