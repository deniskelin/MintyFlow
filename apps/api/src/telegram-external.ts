import { randomUUID } from 'node:crypto';
import type { TelegramResultInput } from '@mintyflow/contracts';
import type { Database } from './database.js';
import type { Prisma } from './generated/prisma/client.js';
import { authorize, claim } from './email-policy.js';
import { finish, history } from './email-queue.js';
import { botToken } from './telegram-config.js';

type Tx = Prisma.TransactionClient;
const channel = 'telegram';

export async function reserveExternal(db: Database, limit: number, now: Date, userId?: string) {
  const jobs = await db.channelDelivery.findMany({
    where: { channel, ...(userId && { userId }), state: { in: ['pending', 'processing'] }, runAt: { lte: now } },
    take: limit,
    orderBy: { runAt: 'asc' },
  });
  const tokens: string[] = [];
  for (const job of jobs) {
    if (job.claimed) {
      await db.$transaction((tx) => finish(tx, job, 'unknown'));
      continue;
    }
    const reservation = randomUUID();
    const row = await db.channelDelivery.updateMany({
      where: { id: job.id, state: job.state, attempt: job.attempt, claimed: false, runAt: { lte: now } },
      data: { reservation, state: 'processing', runAt: new Date(+now + 120000) },
    });
    if (row.count) tokens.push(reservation);
  }
  return tokens;
}

export async function prepareExternal(tx: Tx, reservation: string, now: Date, legacy: boolean) {
  const job = await tx.channelDelivery.findFirst({
    where: { channel, reservation, state: 'processing', claimed: false, runAt: { gt: now } },
  });
  if (!job) return;
  const { userId, id, attempt } = job;
  const locked = await tx.channelDelivery.updateMany({
    where: { id, reservation, state: 'processing', claimed: false },
    data: { runAt: new Date(+now + 120000) },
  });
  if (!locked.count) return;
  const link = await tx.telegramAccount.findFirst({
    where: { id: job.bindingId, userId, botState: 'OK' },
    select: { telegramId: true, chatId: true },
  });
  const decision = link && link.chatId === link.telegramId && botToken() ? await authorize(tx, id, now) : null;
  if (decision === 'later') {
    await tx.channelDelivery.update({
      where: { id },
      data: { state: 'pending', reservation: null, runAt: new Date(+now + 60000) },
    });
    return;
  }
  if (!link || !decision) {
    await finish(tx, job, 'cancelled');
    return;
  }
  if (!(await claim(tx, id, attempt))) return;
  if (legacy) await tx.channelDelivery.update({ where: { id }, data: { reservation: null } });
  await history(tx, job, 'processing');
  return {
    id,
    kind: job.type,
    chatId: link.chatId,
    text: 'В MintyFlow есть важное уведомление',
    confirmable: false,
    portfolioId: null,
    operationId: null,
  };
}

export async function recordExternal(tx: Tx, input: TelegramResultInput) {
  const job = await tx.channelDelivery.findFirst({
    where: { channel, id: input.id, reservation: input.reservation ?? null, state: 'processing', claimed: true },
  });
  if (!job) return;
  const blocked = /blocked|deactivated|chat not found|chat_write_forbidden|forbidden/i.test(input.error ?? '');
  const unknown =
    input.unknown || /timeout|network|ECONNRESET|fetch failed|socket|aborted/i.test(input.error ?? '');
  const result = input.ok
    ? 'accepted'
    : unknown
      ? 'unknown'
      : blocked
        ? 'blocked'
        : input.permanent
          ? 'failed'
          : 'temporary';
  await finish(tx, job, result, input.retryAfter);
  if (result === 'blocked')
    await tx.telegramAccount.updateMany({
      where: { id: job.bindingId, userId: job.userId },
      data: { botState: 'BLOCKED', lastBotCheckAt: new Date(), lastBotError: 'Telegram: bot was blocked' },
    });
}
