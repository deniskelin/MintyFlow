import { describe, expect, test } from 'vitest';
import { deviceRole, hasDevicePresence } from '../../src/device-status.js';

describe('device role model', () => {
  test('prioritizes active connection, then active session, then PIN trust, then offline', () => {
    expect(deviceRole({ connected: true, authorized: true, trusted: false, hasPin: false })).toBe('online');
    expect(deviceRole({ connected: false, authorized: true, trusted: false, hasPin: false })).toBe('authorized');
    expect(deviceRole({ connected: false, authorized: true, trusted: true, hasPin: true })).toBe('authorized');
    expect(deviceRole({ connected: false, authorized: false, trusted: true, hasPin: true })).toBe('locked');
    expect(deviceRole({ connected: false, authorized: false, trusted: true, hasPin: false })).toBe('offline');
    expect(deviceRole({ connected: false, authorized: false, trusted: false, hasPin: false })).toBe('offline');
  });

  test('connection without an authorized session never becomes online', () => {
    expect(deviceRole({ connected: true, authorized: false, trusted: true, hasPin: true })).toBe('locked');
    expect(deviceRole({ connected: true, authorized: false, trusted: false, hasPin: false })).toBe('offline');
  });

  test('presence is valid only inside the TTL window', () => {
    const now = new Date('2026-12-30T12:00:00.000Z');
    expect(hasDevicePresence(null, now, 90_000)).toBe(false);
    expect(hasDevicePresence(undefined, now, 90_000)).toBe(false);
    expect(hasDevicePresence(new Date(now.getTime() - 89_999), now, 90_000)).toBe(true);
    expect(hasDevicePresence(new Date(now.getTime() - 90_000), now, 90_000)).toBe(false);
    expect(hasDevicePresence(new Date(now.getTime() + 1), now, 90_000)).toBe(false);
  });
});
