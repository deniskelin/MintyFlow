import { test, expect } from 'vitest';
import { activityPath, activityDestination } from './activity-targets';

test('Личные события ведут к своей настройке, изменения участников — в историю', () => {
  expect(activityPath('newLogin')).toBe('/settings/devices');
  expect(activityPath('passwordChanged')).toBe('/settings/security');
  expect(activityPath('emailChanged')).toBe('/settings/account');
  expect(activityPath('reconnectRequired')).toBe('/settings/notifications');
  expect(activityPath('updateAvailable')).toBe('/settings/about');
  expect(activityDestination('syncConflict')).toBe('queue');
  expect(activityDestination('operationConfirmed')).toBe('history');
});
