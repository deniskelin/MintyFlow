import type { DeviceStatus } from '@mintyflow/contracts';

// Роль устройства выводится из двух независимых фактов: активного соединения
// (свежий heartbeat) и активного сеанса. Доверие с PIN только объясняет,
// почему у устройства без сеанса есть роль «Ожидает PIN».
export function deviceRole(input: {
  connected: boolean;
  authorized: boolean;
  trusted: boolean;
  hasPin: boolean;
}): DeviceStatus {
  if (input.authorized && input.connected) return 'online';
  if (input.authorized) return 'authorized';
  if (input.trusted && input.hasPin) return 'locked';
  return 'offline';
}

export function hasDevicePresence(presentAt: Date | null | undefined, now: Date, ttlMs: number) {
  if (!presentAt) return false;
  const age = now.getTime() - presentAt.getTime();
  return age >= 0 && age < ttlMs;
}
