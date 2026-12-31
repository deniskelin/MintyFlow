import { expect, test } from 'vitest';
import type { NotificationSchedule } from './contracts';
import { editSchedule, scheduleDiff } from './notification-plan';

test('Профиль передаётся вместе с правилами, ручная правка переключает профиль на индивидуальный', () => {
  const selected = editSchedule(undefined, {}, { profile: 'family' }, true);
  expect(selected).toEqual({ profile: 'family' });
  expect(editSchedule(undefined, selected, { quietExit: 'digest' }, true)).toEqual({
    profile: 'custom',
    quietExit: 'digest',
  });
  expect(editSchedule(selected, {}, {}, true)).toEqual({ profile: 'custom' });
  expect(editSchedule(undefined, {}, {}, false)).toEqual({});
});

test('Отмена правки возвращает сохранённый профиль и не оставляет пустого PATCH', () => {
  const saved = { profile: 'minimal', quietExit: 'skip' } as const;
  const edited = editSchedule(saved, {}, { quietExit: 'individual' }, false);
  expect(editSchedule(saved, edited, { quietExit: 'skip' }, false)).toEqual({});
});

test('При сверке после конфликта сохраняется явный сброс, чужие параметры не копируются в черновик', () => {
  const latest: NotificationSchedule = {
    profile: 'custom',
    quietExit: 'digest',
    vacation: { until: '2030-01-01T00:00:00Z', allowedTypes: [] },
  };
  expect(scheduleDiff(latest, { vacation: null, profile: 'custom' })).toEqual({ vacation: null });
  expect(scheduleDiff({}, { vacation: null })).toEqual({});
});

test('Отпуск и его отмена не меняют выбранный профиль', () => {
  const saved = { profile: 'minimal' } as const;
  const vacation = { until: '2030-01-01T00:00:00Z', allowedTypes: [] };
  expect(editSchedule(saved, {}, { vacation }, false)).toEqual({ vacation });
  expect(editSchedule({ ...saved, vacation }, {}, { vacation: null }, false)).toEqual({ vacation: null });
});
