import { describe, expect, test } from 'vitest';
import { financialNotificationSchedulerEnabled } from '../../src/financial-notification-scheduler-flag.js';

describe('financial notification scheduler flag', () => {
  test('keeps the background scheduler enabled by default', () => {
    expect(financialNotificationSchedulerEnabled({})).toBe(true);
    expect(financialNotificationSchedulerEnabled({ FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED: '0' })).toBe(true);
    expect(financialNotificationSchedulerEnabled({ FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED: 'false' })).toBe(
      true,
    );
  });

  test('disables the background scheduler for API integration tests', () => {
    expect(financialNotificationSchedulerEnabled({ FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED: '1' })).toBe(false);
    expect(financialNotificationSchedulerEnabled({ FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED: ' true ' })).toBe(
      false,
    );
  });
});
