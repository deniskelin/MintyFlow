import { idSchema } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import type { PortfolioAuditEvent } from './portfolio-audit.js';
import { recordInformation, type ActivityContext } from './participant-records.js';

const actions = {
  'invitation.accept': 'memberJoined',
  'member.leave': 'memberLeft',
  'portfolio.archive': 'portfolioArchived',
  'portfolio.restore': 'portfolioRestored',
  'operation.create': 'operationCreated',
  'transfer.create': 'operationCreated',
  'series.create': 'operationCreated',
  'operations.import': 'operationCreated',
  'operation.edit': 'operationChanged',
  'operation.order': 'operationChanged',
  'operation.cancel': 'operationChanged',
  'operation.refund': 'operationChanged',
  'operation.restore': 'operationChanged',
  'calendar.move': 'operationChanged',
  'calendar.move.undo': 'operationChanged',
  'series.change': 'operationChanged',
  'operation.batch': 'operationChanged',
  'operation.trash': 'operationDeleted',
  'operation.confirm': 'operationConfirmed',
  'transfer.confirm': 'operationConfirmed',
  'operation.payer': 'assignmentChanged',
  'envelope.create': 'budgetChanged',
  'envelope.update': 'budgetChanged',
  'envelope.remove': 'budgetChanged',
} as const;
export type ParticipantType = (typeof actions)[keyof typeof actions] | 'invitationAccepted';
const types = new Map<string, ParticipantType>(Object.entries(actions));

function eventType({ action, metadata }: PortfolioAuditEvent): ParticipantType | undefined {
  if (action === 'member.change' && metadata?.action === 'REVOKE') return 'memberLeft';
  if (action === 'operation.batch' && metadata?.action === 'CONFIRM') return 'operationConfirmed';
  if (action === 'operation.payer' && metadata?.changed === false) return;
  if (action === 'portfolio.archive' && metadata?.alreadyArchived === true) return;
  return types.get(action);
}

// Вызывается после мутации под блокировками writePortfolio. Для переводов
// каждая сторона получает только факт изменения в своём портфеле.
export async function notifyParticipants(
  tx: Prisma.TransactionClient,
  auditId: bigint,
  actorId: string,
  portfolioIds: string[],
  event: PortfolioAuditEvent,
) {
  const kind = eventType(event);
  if (!kind || !portfolioIds.length) return;
  const lifecycle = kind === 'portfolioArchived' || kind === 'portfolioRestored';
  if (lifecycle && !event.entityId) return;
  const portfolios = await tx.portfolio.findMany({
    where: {
      id: { in: portfolioIds, ...(lifecycle && event.entityId && { equals: event.entityId }) },
      purgeAt: null,
      archived: kind === 'portfolioArchived',
    },
    select: {
      id: true,
      ownerId: true,
      members: { where: { user: { status: 'ACTIVE' } }, select: { userId: true } },
      owner: { select: { status: true } },
    },
  });
  const operation =
    kind.startsWith('operation') && event.entityId && idSchema.safeParse(event.entityId).success
      ? await tx.operation.findFirst({
          where: { id: event.entityId, portfolioId: { in: portfolioIds } },
          select: { payerId: true, portfolioId: true },
        })
      : null;
  const recipients: ActivityContext[] = [];
  for (const { id: portfolioId, ownerId, owner, members } of portfolios) {
    const ids = members.map((m) => m.userId);
    if (owner.status === 'ACTIVE') ids.push(ownerId);
    for (const userId of ids) {
      // Итог собственного импорта уже поступает от обмена.
      if (event.action === 'operations.import' && userId === actorId) continue;
      const type = kind === 'memberJoined' && userId === ownerId ? 'invitationAccepted' : kind;

      const important =
        lifecycle || type === 'invitationAccepted' || type === 'memberLeft' || type === 'assignmentChanged';
      const context: ActivityContext = {
        userId,
        portfolioId,
        type,
        own: userId === actorId,
        affected:
          lifecycle ||
          type === 'invitationAccepted' ||
          (operation?.portfolioId === portfolioId && operation.payerId === userId) ||
          event.targetUserId === userId ||
          event.metadata?.payerId === userId,
        importance: important ? 'important' : 'normal',
      };
      recipients.push(context);
    }
  }
  await recordInformation(tx, auditId, recipients);
}
