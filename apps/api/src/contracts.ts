import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { findContract, type ApiContract } from '@mintyflow/contracts';
import type { Request } from 'express';
import { map, type Observable } from 'rxjs';

type Schema = {
  safeParse(value: unknown): { success: true } | { success: false; error: { issues: unknown } };
};

@Injectable()
export class ContractsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const route: unknown = (request as { route?: unknown }).route;
    const routePath =
      route && typeof route === 'object' && 'path' in route && typeof route.path === 'string'
        ? route.path
        : request.path;
    const contract = findContract(request.method, routePath);
    if (!contract) return next.handle();
    this.validate(contract.query, request.query);
    if (request.body !== undefined) this.validate(contract.body, request.body);
    return next.handle().pipe(
      map((response: unknown) => {
        if (process.env.CONTRACT_VALIDATION === '1' && contract.response && response !== undefined) {
          const wire: unknown = JSON.parse(JSON.stringify(response));
          this.validate(contract.response, wire);
        }
        return response;
      }),
    );
  }

  private validate(schema: ApiContract['body'], value: unknown) {
    if (!schema) return;
    const result = (schema as Schema).safeParse(value);
    if (!result.success) {
      if (process.env.CONTRACT_VALIDATION === '1') console.error('Contract validation failed', result.error.issues);
      throw new BadRequestException();
    }
  }
}
