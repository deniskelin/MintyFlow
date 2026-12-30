import type { Prisma } from './generated/prisma/client.js';
import { notifyChannel } from './system-notifications.js';
import type { Channel } from './email-policy.js';

export async function channelHealth(
  tx: Prisma.TransactionClient,
  userId: string,
  channel: Channel,
  id: string,
  result: string,
  type?: string,
) {
  if (type && ['deliveryFailed', 'reconnectRequired', 'channelRestored'].includes(type)) return;
  const key = { userId, channel };
  if (result === 'accepted') {
    const [issue] = await tx.$queryRaw<
      { episode: string }[]
    >`DELETE FROM "ChannelIssue" WHERE "userId"=${userId}::uuid AND channel=${channel} RETURNING episode`;
    if (issue) await notifyChannel(tx, userId, { channel, type: 'channelRestored', id: issue.episode });
  } else if (['failed', 'permanent', 'expired', 'blocked', 'temporary'].includes(result)) {
    const issue = await tx.channelIssue.upsert({
      where: { userId_channel: key },
      create: { ...key, episode: id },
      update: { channel },
    });
    await notifyChannel(tx, userId, {
      channel,
      type: result === 'expired' || result === 'blocked' ? 'reconnectRequired' : 'deliveryFailed',
      id: issue.episode,
    });
  }
}
