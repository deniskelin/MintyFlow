import { channels, eventUuid, cancelJobs } from './external-delivery.js';
import { enqueueExternalSignal } from './email-policy.js';
import type { FinancialTransport } from './financial-signals.js';

export const financialTransport: FinancialTransport = {
  channels,
  async reconcile(tx, { portfolioId, userId, channel, events, now, version }) {
    const scope = { portfolioId, userId, channel };
    const pending = await tx.channelDelivery.findMany({
      where: { ...scope, state: { in: ['pending', 'processing'] }, claimed: false },
      select: { id: true, notificationId: true, signal: true, sourceVersion: true },
    });
    const active = new Map(events.filter((e) => !e.informational).map((e) => [eventUuid(e.cardKey), e]));
    const cancelled: string[] = [];
    const refresh: string[] = [];
    for (const row of pending) {
      const source = row.signal;
      if (!source || typeof source !== 'object' || Array.isArray(source) || typeof source.activeKey !== 'string')
        continue;
      const event = active.get(source.activeKey);
      if (!event || (event.notify && eventUuid(userId, portfolioId, event.deliveryKey) !== row.notificationId))
        cancelled.push(row.id);
      else if (channel !== 'telegram' && source.importance !== event.importance) {
        await tx.channelDelivery.updateMany({
          where: { id: row.id, claimed: false, state: { in: ['processing', 'pending'] } },
          data: { sourceVersion: version, signal: { ...source, importance: event.importance } },
        });
      } else if (row.sourceVersion !== version) refresh.push(row.id);
    }
    if (cancelled.length) await cancelJobs(tx, { id: { in: cancelled } });
    if (refresh.length)
      await tx.channelDelivery.updateMany({
        where: { id: { in: refresh }, claimed: false, state: { in: ['processing', 'pending'] } },
        data: { sourceVersion: version },
      });
    for (const event of events) {
      if (!event.notify) continue;
      const { type, operationId, accountId, date, importance } = event;
      await enqueueExternalSignal(tx, {
        ...scope,
        type,
        sourceVersion: version,
        eventId: eventUuid(userId, portfolioId, event.deliveryKey),
        occurredAt: now,
        source: {
          ...(event.informational ? { informational: true } : { activeKey: eventUuid(event.cardKey) }),
          importance,
          operationId,
          accountId,
          date,
          ...('assigned' in event && { assigned: event.assigned, reason: event.reason }),
        },
      });
    }
  },
};
