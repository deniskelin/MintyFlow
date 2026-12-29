import { UnauthorizedException, BadRequestException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { expect, test, vi } from 'vitest';
import { Access, AuthGuard } from '../../src/access.js';
import { ContractsInterceptor } from '../../src/contracts.js';
import { Database } from '../../src/database.js';
import { localDate } from '../../src/timezone.js';
import { notificationQuerySchema } from '@mintyflow/contracts';

vi.mock('../../src/totp.js', () => ({ checkTotp: vi.fn() }));
vi.mock('../../src/database.js', () => ({ Database: class {} }));

test('notification settings check origin and session before malformed input', async () => {
  const req = {
    method: 'PATCH',
    path: '/api/notification-settings',
    headers: { origin: '' },
    body: { changes: [] },
  };
  const context = new ExecutionContextHost([req, { set: vi.fn() }]);
  const guard = new AuthGuard();
  expect(guard.canActivate(context)).toBe(false);
  const next = { handle: vi.fn() };
  const access = new Access(new Database());
  const interceptor = new ContractsInterceptor(access);
  await expect(interceptor.intercept(context, next)).rejects.toBeInstanceOf(UnauthorizedException);
  vi.spyOn(access, 'require').mockResolvedValue({} as Awaited<ReturnType<Access['require']>>);
  await expect(interceptor.intercept(context, next)).rejects.toBeInstanceOf(BadRequestException);
  expect(next.handle).not.toHaveBeenCalled();
});
test('one UTC instant produces different valid local notification dates', () => {
  const now = new Date('2026-12-29T21:00:00Z');
  expect(notificationQuerySchema.parse({ from: localDate(now, 'Europe/Moscow') }).from).toBe('2026-12-30');
  expect(notificationQuerySchema.parse({ from: localDate(now, 'UTC') }).from).toBe('2026-12-29');
});
