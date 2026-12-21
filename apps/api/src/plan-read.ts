import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Access, rememberSession, rememberedSession } from './access.js';
import { clientOf } from './audit.js';
import { Database } from './database.js';
import { SeriesPlan } from './series/index.js';

const READS_PLAN = 'mintyflow:reads-plan';
export const ReadsPlan = () => SetMetadata(READS_PLAN, true);

@Injectable()
export class PlanReadInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: Access,
    private readonly db: Database,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const readsPlan = this.reflector.getAllAndOverride<boolean>(READS_PLAN, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (readsPlan) {
      const req = context.switchToHttp().getRequest<Request>();
      const session = rememberedSession(req) ?? (await this.access.require(req.headers.cookie, clientOf(req)));
      rememberSession(req, session);
      await SeriesPlan.extendHorizon(this.db, session.user.id);
    }
    return next.handle();
  }
}
