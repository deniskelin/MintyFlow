import {
  notificationScheduleSchema,
  type NotificationQuietExit,
  type NotificationSchedule,
  type NotificationSettingsPatch,
  type NotificationSubscriptions,
  type NotificationType,
} from '@mintyflow/contracts';
import { BadRequestException, NotFoundException } from '@nestjs/common';

// В БД пустой объект означает прежние настройки P1. В PATCH он недопустим.
export function readSchedule(value: unknown): NotificationSchedule {
  if (
    value === undefined ||
    (value !== null && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)
  )
    return {};
  return notificationScheduleSchema.parse(value);
}

export function filterSchedulePortfolios(
  schedule: NotificationSchedule,
  keep: (id: string) => boolean,
): NotificationSchedule {
  if (!schedule.digests) return schedule;
  const digests = schedule.digests.flatMap((digest) => {
    if (!digest.portfolioIds.length) return [digest];
    const portfolioIds = digest.portfolioIds.filter(keep);
    // Пустой выбор означает все портфели. При потере последнего удаляем саму сводку.
    return portfolioIds.length ? [{ ...digest, portfolioIds }] : [];
  });
  return { ...schedule, digests };
}

export function patchSchedule(
  current: NotificationSchedule,
  { changes, schedule }: NotificationSettingsPatch,
  allowed: ReadonlySet<string>,
  now: Date,
): NotificationSchedule {
  if (schedule?.vacation && Date.parse(schedule.vacation.until) <= now.getTime()) throw new BadRequestException();
  if (schedule?.digests?.some((digest) => digest.portfolioIds.some((id) => !allowed.has(id))))
    throw new NotFoundException();

  const next = { ...current, ...schedule };
  for (const key of Object.keys(next) as (keyof NotificationSchedule)[]) {
    if (next[key] == null) delete next[key];
  }
  // Отпуск временно ограничивает профиль, не меняя выбранную матрицу.
  if (
    current.profile &&
    schedule?.profile === undefined &&
    (changes.length || Object.keys(schedule ?? {}).some((key) => key !== 'vacation'))
  )
    next.profile = 'custom';
  return next;
}

export function vacationAllows(schedule: NotificationSchedule, type: NotificationType, now: Date) {
  const { vacation } = schedule;
  return !vacation || Date.parse(vacation.until) <= now.getTime() || vacation.allowedTypes.includes(type);
}

export function quietExit(schedule: NotificationSchedule): NotificationQuietExit {
  return schedule.quietExit ?? 'individual';
}

export function subscribed(schedule: NotificationSchedule, topic: keyof NotificationSubscriptions) {
  return schedule.subscriptions?.[topic] === true;
}
