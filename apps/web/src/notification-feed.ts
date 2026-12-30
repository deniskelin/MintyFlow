import { activityPath, activityDestination } from './activity-targets';
import {
  notificationPageSchema,
  notificationCardSchema,
  notificationResultSchema,
  type NotificationCard,
  type NotificationCommand,
  type Portfolio,
  type notificationFilterSchema,
} from './contracts';
import type { Jump } from './dashboard';
import { request, localMinute, morning, pauseInstant } from './notification-preferences';

export type FinancialTarget = NonNullable<NonNullable<NotificationCard['signal']>['target']>;
export type FeedProps = {
  portfolios: Portfolio[];
  timezone: string;
  reload: () => Promise<boolean>;
  setJump: (jump: Jump) => void;
  showFinancial: (target: FinancialTarget) => void;
  showActivity: (destination: 'members' | 'history' | 'exchange') => void;
};
export type Filter = ReturnType<typeof notificationFilterSchema.parse>;
export type Page = ReturnType<typeof notificationPageSchema.parse>;
export type Card = NotificationCard;

export function list(filter: Filter, limit = 30, cursor?: string) {
  const params = new URLSearchParams({ limit: String(limit) });
  for (const [key, value] of Object.entries(filter)) if (value) params.set(key, value);
  if (cursor) params.set('cursor', cursor);
  return request('notifications?' + params.toString(), notificationPageSchema);
}
export function detail(id: string) {
  return request('notifications/' + id, notificationCardSchema);
}
export function signal() {
  window.dispatchEvent(new Event('notification-change'));
  if (typeof BroadcastChannel !== 'undefined') {
    const bus = new BroadcastChannel('mintyflow-notifications');
    bus.postMessage(null);
    bus.close();
  }
}
export async function execute(command: NotificationCommand) {
  const result = await request('notifications/actions', notificationResultSchema, 'POST', command);
  signal();
  return result;
}
export function targets(cards: Card[]) {
  return { items: cards.map(({ id, version }) => ({ id, version })) };
}
export function snoozeOptions(now: Date, zone: string, due?: string) {
  const today = localMinute(now, zone).slice(0, 10);
  const tomorrow = morning(now, zone, false);
  const later = (minutes: number) => new Date(now.getTime() + minutes * 60000).toISOString();
  const evening = pauseInstant(today + 'T18:00', zone);
  const options = {
    half: later(30),
    hour: later(60),
    three: later(180),
    evening: Date.parse(evening) > now.getTime() ? evening : pauseInstant(tomorrow.slice(0, 10) + 'T18:00', zone),
    tomorrow: pauseInstant(tomorrow, zone),
    onDate: due ? pauseInstant(due + 'T09:00', zone) : '',
  };
  return (Object.keys(options) as (keyof typeof options)[]).flatMap((key) =>
    Date.parse(options[key]) > now.getTime() ? [{ key, until: options[key] }] : [],
  );
}
export function sourcePath(card: Card, portfolios: Portfolio[]) {
  if (!card.actions.includes('open')) return;
  const path = activityPath(card.type);
  if (path) return path;
  const portfolio = portfolios.find((p) => p.id === card.portfolioId && !p.archived);
  if (!portfolio) return;
  const id = portfolio.id;
  if (card.signal?.target) return '/accounts/' + id;
  if (activityDestination(card.type) === 'history') return '/operations?portfolio=' + id;
  if (card.operationId)
    return portfolio.rows.some((r) => r.id === card.operationId && r.kind !== 'TRANSFER_IN')
      ? '/operations?operation=' + card.operationId + '&portfolio=' + id
      : undefined;
  if (card.accountId)
    return portfolio.accounts.some((a) => a.id === card.accountId)
      ? '/accounts/' + id + '/' + card.accountId
      : undefined;
  return ['cashGap', 'cashGapRecovered', 'lowFree'].includes(card.type)
    ? '/calendar?portfolio=' + id
    : '/accounts/' + id;
}
