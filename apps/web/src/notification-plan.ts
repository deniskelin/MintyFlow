import type { NotificationSchedule } from './contracts';

export function scheduleDiff(saved: NotificationSchedule = {}, edits: NotificationSchedule) {
  const patch = { ...edits };
  for (const key of Object.keys(patch) as (keyof NotificationSchedule)[]) {
    if (JSON.stringify(patch[key] ?? null) === JSON.stringify(saved[key] ?? null)) delete patch[key];
  }
  return patch;
}

export function editSchedule(
  saved: NotificationSchedule | undefined,
  draft: NotificationSchedule,
  edits: NotificationSchedule,
  hasRows: boolean,
) {
  const next = scheduleDiff(saved, { ...draft, ...edits });
  if (!edits.profile && !('vacation' in edits && Object.keys(edits).length === 1)) {
    if (hasRows || Object.keys(next).some((key) => key !== 'profile')) next.profile = 'custom';
    else delete next.profile;
  }
  return scheduleDiff(saved, next);
}
