import type { Request } from 'express';
import type { Database } from './database.js';
import type { AuditResult, Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
type Sink = Database | Tx;
type Metadata = Record<string, unknown>;

export type AuditClient = { ip?: string; userAgent?: string };
export type AuditInput = {
  actorId?: string | null;
  category: string;
  action: string;
  targetUserId?: string | null;
  portfolioIds?: string[];
  entityId?: string | null;
  result?: AuditResult;
  metadata?: Metadata;
  client?: AuditClient;
};

const sensitiveKey = /password|token|secret|hash|amount|comment|^name$/i;

export function clientOf(req: Request): AuditClient {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() || req.ip || '';
  const rawAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  return {
    ...(rawIp ? { ip: rawIp.slice(0, 64) } : {}),
    ...(rawAgent ? { userAgent: rawAgent.slice(0, 200) } : {}),
  };
}

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, 200);
  if (Array.isArray(value)) {
    return value
      .slice(0, 50)
      .map((item) => scrub(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (sensitiveKey.test(key)) continue;
      const clean = scrub(item, depth + 1);
      if (clean !== undefined) result[key] = clean;
    }
    return result;
  }
  return undefined;
}

export async function audit(sink: Sink, input: AuditInput) {
  await sink.auditEvent.create({
    data: {
      actorId: input.actorId ?? null,
      category: input.category,
      action: input.action,
      targetUserId: input.targetUserId ?? null,
      portfolioIds: input.portfolioIds ?? [],
      entityId: input.entityId ?? null,
      result: input.result ?? 'SUCCESS',
      metadata: scrub(input.metadata ?? {}) ?? {},
      ip: input.client?.ip ?? null,
      userAgent: input.client?.userAgent ?? null,
    },
  });
}

export function auditView(event: {
  id: bigint;
  createdAt: Date;
  actorId: string | null;
  category: string;
  action: string;
  targetUserId: string | null;
  portfolioIds: string[];
  entityId: string | null;
  result: AuditResult;
  metadata: Prisma.JsonValue;
  ip: string | null;
  userAgent: string | null;
}) {
  return {
    id: String(event.id),
    createdAt: event.createdAt,
    actorId: event.actorId,
    category: event.category,
    action: event.action,
    targetUserId: event.targetUserId,
    portfolioIds: event.portfolioIds,
    entityId: event.entityId,
    result: event.result,
    metadata: event.metadata,
    ip: event.ip,
    userAgent: event.userAgent,
  };
}
