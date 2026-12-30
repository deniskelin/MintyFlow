import {
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { demoTokenFromCookie } from './shared.js';

export function isDemoAllowed(method: string, path: string) {
  if (path.startsWith('/api/demo/')) return true;
  if (method === 'GET' && (path === '/api/health' || path === '/api/telegram/config')) return true;
  if (path === '/api/auth/preferences') return method === 'GET' || method === 'POST';
  if (path.startsWith('/api/notifications') && !path.startsWith('/api/notification-')) return true;
  if (path.startsWith('/api/portfolios')) {
    if (path === '/api/portfolios/offline' || path.startsWith('/api/portfolios/offline/')) return false;
    if (path === '/api/portfolios/skip') return false;
    if (path === '/api/portfolios/accept' || path === '/api/portfolios/invitations/reply') return false;
    if (/\/(?:invitations|revoke-invitations|members|leave)(?:\/|$)/.test(path)) return false;
    return true;
  }
  return false;
}

@Injectable()
export class DemoAccessInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!demoTokenFromCookie(request.headers.cookie)) return next.handle();
    if (isDemoAllowed(request.method.toUpperCase(), request.path)) return next.handle();
    throw new ForbiddenException({ code: 'demo_forbidden', message: 'Действие недоступно в демо-режиме.' });
  }
}
