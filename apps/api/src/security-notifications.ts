import { audit, type AuditInput } from './audit.js';
import type { Prisma } from './generated/prisma/client.js';
import { centerEnabled, recordInformation } from './participant-records.js';

const securityActions = {
  'auth.login': 'newLogin',
  'security.device.unlock': 'newLogin',
  'auth.logout': 'sessionEnded',
  'security.device.lock': 'sessionEnded',
  'security.device.revoke': 'deviceRevoked',
  'security.device.trust': 'deviceTrusted',
  'security.device.update': 'deviceUpdated',
  'security.totp.enable': 'protectionChanged',
  'security.totp.disable': 'protectionChanged',
  'security.recovery_codes': 'protectionChanged',
  'security.passkey.add': 'passkeyChanged',
  'security.passkey.remove': 'passkeyChanged',
  'auth.password_reset': 'passwordChanged',
  'account.credentials': 'credentialsChanged',
  'telegram.link': 'telegramChanged',
  'telegram.unlink': 'telegramChanged',
  'admin.user.unlink_telegram': 'telegramChanged',
  'admin.user.revoke_sessions': 'sessionEnded',
  'admin.user.password_reset': 'passwordResetRequested',
  'admin.user.block': 'adminAction',
  'admin.user.unblock': 'adminAction',
  'admin.user.role': 'adminAction',
  'admin.user.test_telegram': 'adminAction',
  'account.reset': 'dataReset',
} as const;
export type SecurityType = (typeof securityActions)[keyof typeof securityActions] | 'emailChanged';
export const mandatorySecurityTypes: ReadonlySet<SecurityType> = new Set<SecurityType>([
  'newLogin',
  'passwordChanged',
  'credentialsChanged',
  'emailChanged',
  'telegramChanged',
  'passkeyChanged',
  'protectionChanged',
]);

export async function notifySecurity(
  tx: Prisma.TransactionClient,
  userId: string,
  auditId: bigint,
  type: SecurityType,
) {
  const context = { userId, type, portfolioId: null, importance: 'important' } as const;
  if (mandatorySecurityTypes.has(type) || (await centerEnabled(tx, context)))
    await recordInformation(tx, auditId, [context]);
}

const actions = new Map<string, SecurityType>(Object.entries(securityActions));
export async function auditSecurity(tx: Prisma.TransactionClient, input: AuditInput, changed = true) {
  const id = await audit(tx, input);
  const type = actions.get(input.action);
  if (changed && type && input.targetUserId && (!input.result || input.result === 'SUCCESS'))
    await notifySecurity(tx, input.targetUserId, id, type);
  return id;
}
