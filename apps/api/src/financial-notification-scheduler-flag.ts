export const FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED = 'FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED';

export function financialNotificationSchedulerEnabled(env: NodeJS.ProcessEnv = process.env) {
  const value = env[FINANCIAL_NOTIFICATION_SCHEDULER_DISABLED]?.trim().toLowerCase();
  return value !== '1' && value !== 'true';
}
