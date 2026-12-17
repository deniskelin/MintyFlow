import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Access } from './access.js';
import { Database } from './database.js';
import { extendHorizon } from './series.js';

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
      const { user } = await this.access.require(req.headers.cookie);
      await extendHorizon(this.db, user.id);
    }
    return next.handle();
  }
}
