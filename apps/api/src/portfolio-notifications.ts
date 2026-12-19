import { randomUUID } from 'node:crypto';
import { authorLabel } from './authors.js';
import { mergeEvents } from './telegram-config.js';
import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
type PortfolioEventKind = 'ownership' | 'portfolioDeleted';

function eventTime(now: Date, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
}

async function enqueuePortfolioEvent(
  tx: Tx,
  input: {
    kind: PortfolioEventKind;
    portfolioId: string;
    portfolioName: string;
    actorId: string;
    recipientId: string;
    at: Date;
  },
) {
  if (input.actorId === input.recipientId) return;
  const [actor, recipient, override] = await Promise.all([
    tx.user.findUnique({
      where: { id: input.actorId },
      select: { email: true, telegramAccount: { select: { username: true } } },
    }),
    tx.user.findUnique({
      where: { id: input.recipientId },
      select: {
        status: true,
        timezone: true,
        telegramAccount: { select: { chatId: true } },
        telegramSettings: { select: { enabled: true, events: true } },
      },
    }),
    tx.telegramPortfolioSettings.findUnique({
      where: { userId_portfolioId: { userId: input.recipientId, portfolioId: input.portfolioId } },
      select: { enabled: true, events: true },
    }),
  ]);
  if (
    !recipient ||
    recipient.status !== 'ACTIVE' ||
    !recipient.telegramAccount ||
    !recipient.telegramSettings?.enabled ||
    (override && !override.enabled)
  )
    return;
  const events = mergeEvents(recipient.telegramSettings.events, override?.events);
  if (!events[input.kind].enabled) return;
  const actorName = authorLabel(actor);
  const when = eventTime(input.at, recipient.timezone);
  const lines =
    input.kind === 'ownership'
      ? [`Портфель передан вам · «${input.portfolioName}»`, `Передал: ${actorName}`, `Когда: ${when}`]
      : [`Портфель удалён · «${input.portfolioName}»`, `Удалил: ${actorName}`, `Когда: ${when}`];
  await tx.telegramDelivery.create({
    data: {
      userId: input.recipientId,
      // Для удалённого портфеля ссылка на него недоступна, поэтому портфель не сохраняется.
      portfolioId: input.kind === 'ownership' ? input.portfolioId : null,
      operationId: null,
      confirmable: false,
      chatId: recipient.telegramAccount.chatId,
      kind: input.kind,
      dedupeKey: `${input.kind}:${input.portfolioId}:${input.recipientId}:${randomUUID()}`,
      text: lines.join('\n'),
    },
  });
}

export async function notifyOwnershipTransfer(
  tx: Tx,
  input: {
    portfolioId: string;
    portfolioName: string;
    actorId: string;
    recipientId: string;
    at?: Date;
  },
) {
  await enqueuePortfolioEvent(tx, {
    ...input,
    kind: 'ownership',
    at: input.at ?? new Date(),
  });
}

export async function notifyPortfolioDeletion(
  tx: Tx,
  input: {
    portfolioId: string;
    portfolioName: string;
    actorId: string;
    at?: Date;
  },
) {
  const members = await tx.membership.findMany({
    where: { portfolioId: input.portfolioId },
    select: { userId: true },
    orderBy: { userId: 'asc' },
  });
  for (const member of members) {
    if (member.userId === input.actorId) continue;
    await enqueuePortfolioEvent(tx, {
      portfolioId: input.portfolioId,
      portfolioName: input.portfolioName,
      actorId: input.actorId,
      recipientId: member.userId,
      at: input.at ?? new Date(),
      kind: 'portfolioDeleted',
    });
  }
}
