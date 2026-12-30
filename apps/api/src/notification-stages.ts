import {
  notificationCardSchema,
  notificationScheduleSchema,
  type NotificationCard,
  type NotificationSchedule,
  type NotificationSettings,
  type NotificationStage,
  type NotificationType,
} from '@mintyflow/contracts';
import { mandatoryCenter } from './activity-rules.js';
export type { NotificationStage } from '@mintyflow/contracts';

type Importance = NotificationCard['importance'];
export const importanceSchema = notificationCardSchema.shape.importance;
type Reason = NotificationSettings['effective'][number]['reasons'][number];
const rank = { info: 0, normal: 1, important: 2, critical: 3 };

export function readSchedule(value: unknown): NotificationSchedule {
  if (!value || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)) return {};
  return notificationScheduleSchema.parse(value);
}

export function centerStageVisible(
  schedule: unknown,
  event: { occurredAt: Date; importance: Importance },
  current: { now: Date; importance: Importance; type: NotificationType },
) {
  if (mandatoryCenter(current.type)) return true;
  const { delivery } = readSchedule(schedule);
  if (delivery?.mode !== 'sequential') return true;
  const stage = planNotificationStages(delivery.stages, event).find((s) => s.channel === 'center');
  if (!stage) return true;
  return (
    decideNotificationStage(stage, {
      ...current,
      active: true,
      hasAccess: true,
      readAt: null,
      reasons: [],
    }).action === 'deliver'
  );
}

export interface PlannedStage extends NotificationStage {
  initialImportance: Importance;
  runAt: Date;
  expiresAt: Date | null;
}

// Начало и важность берутся из исходного события даже при восстановлении очереди.
// Пустой план оставляет параллельную доставку P1 без изменений.
export function planNotificationStages(
  stages: readonly NotificationStage[],
  event: { occurredAt: Date; importance: Importance; expiresAt?: Date | null },
): PlannedStage[] {
  const start = event.occurredAt.getTime();
  const end = event.expiresAt?.getTime() ?? Infinity;
  return stages.map((stage) => ({
    ...stage,
    initialImportance: event.importance,
    runAt: new Date(start + stage.delayMinutes * 60_000),
    // Для внешних каналов действует тот же предельный возраст, что и в authorize.
    expiresAt: stage.channel === 'center' ? (event.expiresAt ?? null) : new Date(Math.min(end, start + 86_400_000)),
  }));
}

export interface StageContext {
  now: Date;
  hasAccess: boolean;
  active: boolean;
  readAt: Date | null;
  importance: Importance;
  // Причины из актуального resolve для этой ступени и ограничения очереди.
  reasons: readonly Reason[];
  allowCriticalDuringQuietHours?: boolean;
  snoozedUntil?: Date | null;
  // Только резерв текущего обработчика можно повторно проверять перед отправкой.
  job?: { state: string; claimed: boolean; runAt: Date; ownsReservation?: boolean };
}

export type StageDecision =
  | { action: 'ignore' }
  | { action: 'cancel'; reason: Reason | 'read' | 'expired' }
  | { action: 'wait'; reason: 'delay' | 'paused' | 'quietHours' | 'snoozed' | 'importanceIncreased'; runAt: Date }
  | { action: 'deliver' };

export function decideNotificationStage(stage: PlannedStage, context: StageContext): StageDecision {
  const { job, now, reasons, importance } = context;
  if (job && (job.claimed || (job.state !== 'pending' && job.state !== 'processing'))) return { action: 'ignore' };

  if (!context.hasAccess) return { action: 'cancel', reason: 'noAccess' };
  if (!context.active) return { action: 'cancel', reason: 'inactive' };
  if (context.readAt) return { action: 'cancel', reason: 'read' };
  const end = stage.expiresAt?.getTime() ?? Infinity;
  if (now.getTime() >= end) return { action: 'cancel', reason: 'expired' };
  const blocked = reasons.find((r) => r !== 'paused' && r !== 'quietHours' && r !== 'snoozed');
  if (blocked) return { action: 'cancel', reason: blocked };
  if (job?.state === 'processing' && !job.ownsReservation) return { action: 'ignore' };

  // У processing runAt означает конец аренды, у pending — срок повтора.
  const due = job?.state === 'pending' && job.runAt > stage.runAt ? job.runAt : stage.runAt;
  if (now < due) return { action: 'wait', reason: 'delay', runAt: new Date(Math.min(due.getTime(), end)) };
  const runAt = new Date(Math.min(now.getTime() + 60_000, end));
  if (reasons.includes('snoozed') || (context.snoozedUntil && now < context.snoozedUntil))
    return { action: 'wait', reason: 'snoozed', runAt };
  if (stage.channel !== 'center') {
    if (reasons.includes('paused')) return { action: 'wait', reason: 'paused', runAt };
    if (reasons.includes('quietHours') && !(importance === 'critical' && context.allowCriticalDuringQuietHours))
      return { action: 'wait', reason: 'quietHours', runAt };
  }
  if (stage.condition === 'importanceIncreased' && rank[importance] <= rank[stage.initialImportance])
    return { action: 'wait', reason: 'importanceIncreased', runAt };
  return { action: 'deliver' };
}
